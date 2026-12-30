"""Realtime rides: access, validation, check-ins, storage, and the tie to plans.

Uses SQLite. To run on Postgres instead, set REALTIME_TEST_DATABASE_URL to a
scratch database; each test makes its own schema there and drops it.
"""
import json
import os
import re
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from jose import jwt
from sqlalchemy import create_engine, event, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from sqlalchemy.schema import CreateTable

import pacing.api.models  # noqa: F401  (registers the tables)
from pacing.api.config import settings
from pacing.api.database import Base, get_db
from pacing.api.models import RealtimeCheckin, RealtimeRide, UserFlags
from pacing.api.models.realtime_ride import as_utc
from pacing.api.routes.cycling import realtime_rides as rr
from pacing.api.routes.cycling.ride_snapshot import place_of
from pacing.api.routes.cycling.race_plan import router as rp

RIDES = rr.router.prefix
PLANS = rp.router.prefix
MIGRATION = (
    Path(__file__).resolve().parents[2]
    / "supabase/migrations/20261225_realtime_rides.sql"
)
T1 = "2026-06-20T12:04:00+00:00"
T2 = "2026-06-20T12:20:00+00:00"
# Edit times, oldest first. In the past, so the server doesn't cap them.
E1 = "2026-06-20T12:05:00+00:00"
E2 = "2026-06-20T12:21:00+00:00"
E3 = "2026-06-20T12:40:00+00:00"
ABSENT = object()
POSTGRES_URL = os.environ.get("REALTIME_TEST_DATABASE_URL")


# ── Setup ─────────────────────────────────────────────────────────────────────

def build_app(engine) -> tuple[FastAPI, sessionmaker]:
    """An app using the real auth dependencies, with u1 and u2 flagged on."""
    Base.metadata.create_all(bind=engine)
    factory = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    with factory() as s:
        s.add_all(
            [
                UserFlags(user_id="u1", enable_realtime_view=True),
                UserFlags(user_id="u2", enable_realtime_view=True),
                UserFlags(user_id="flag-off", enable_realtime_view=False),
            ]
        )
        s.commit()

    def db():
        s = factory()
        try:
            yield s
        finally:
            s.close()

    app = FastAPI()
    app.include_router(rr.router)
    app.include_router(rp.router)
    app.dependency_overrides[get_db] = db
    return app, factory


@pytest.fixture(autouse=True)
def local_tokens(monkeypatch):
    # No Supabase URL, so tokens are checked with the secret and no network.
    monkeypatch.setattr(settings, "supabase_url", None)
    monkeypatch.setattr(settings, "supabase_jwt_secret", "test-secret")


@pytest.fixture
def postgres_engine():
    """Postgres in a schema of its own, or None when testing on SQLite."""
    if not POSTGRES_URL:
        yield None
        return
    schema = f"test_{uuid.uuid4().hex}"
    admin = create_engine(POSTGRES_URL)
    with admin.begin() as conn:
        conn.execute(text(f"create schema {schema}"))
    # A session zone other than UTC, to check that responses are still in UTC.
    options = f"-csearch_path={schema} -ctimezone=America/Chicago"
    engine = create_engine(POSTGRES_URL, connect_args={"options": options})
    yield engine
    engine.dispose()
    with admin.begin() as conn:
        conn.execute(text(f"drop schema {schema} cascade"))
    admin.dispose()


@pytest.fixture
def engine(postgres_engine):
    return postgres_engine or create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )


@pytest.fixture
def backend(engine):
    return build_app(engine)


@pytest.fixture
def session_factory(backend):
    return backend[1]


def as_user(app: FastAPI, user_id: str) -> TestClient:
    token = jwt.encode({"sub": user_id, "email": "r@example.com"}, "test-secret")
    return TestClient(app, headers={"Authorization": f"Bearer {token}"})


@pytest.fixture
def client(backend):
    return as_user(backend[0], "u1")


@pytest.fixture
def other(backend):
    return as_user(backend[0], "u2")


@pytest.fixture
def statements(engine):
    """SQL sent to the database, for checking what a route loads."""
    seen: list[str] = []
    event.listen(
        engine, "before_cursor_execute", lambda c, cur, sql, *rest: seen.append(sql)
    )
    return seen


def snapshot(count: int = 4, **extra) -> dict:
    return {
        "schemaVersion": 1,
        "unitSystem": "imperial",
        "courseTimezone": "America/Chicago",
        "checkpoints": [
            {
                "kind": "ride" if i else "start",
                "name": f"CP {i}",
                "courseDistance": i * 10,
                "plannedDeparture": T1,
            }
            for i in range(count)
        ],
        **extra,
    }


def make_plan(client, name="Mishigami") -> str:
    r = client.post(PLANS, json={"name": name, "payload": {"v": 1}})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def start(client, name="Mishigami", plan_id=None, snap=None) -> dict:
    """The ride of a new plan, or of the one given."""
    body = {"plan_id": plan_id or make_plan(client, name), "snapshot": snap or snapshot()}
    r = client.post(RIDES, json=body)
    assert r.status_code == 201, r.text
    return r.json()


def place(idx: int) -> dict:
    """Checkpoint idx of snapshot(), as a device names it."""
    return {"kind": "ride" if idx else "start", "km": idx * 10 * 1.609344}


def log(client, ride_id, idx, arrived_at=ABSENT, departed_at=ABSENT, at=None, **extra):
    """Send an edit made at `at` (default: now) with only the times given."""
    body = {
        "at": at or datetime.now(timezone.utc).isoformat(),
        "revision": 1,
        **extra,
    }
    if "place" not in body:
        body["place"] = place(idx)
    if arrived_at is not ABSENT:
        body["arrived_at"] = arrived_at
    if departed_at is not ABSENT:
        body["departed_at"] = departed_at
    return client.put(f"{RIDES}/{ride_id}/checkins/{idx}", json=body)


def times(client, ride_id, idx=1) -> tuple | None:
    """Logged (arrival, departure) at a checkpoint, or None when not listed."""
    for c in client.get(f"{RIDES}/{ride_id}").json()["checkins"]:
        if c["checkpoint_idx"] == idx:
            return c["arrived_at"], c["departed_at"]
    return None


def tick() -> None:
    """Outlast the coarsest system clock step, so the next time is later."""
    time.sleep(0.03)


def assert_utc(value: str) -> None:
    assert datetime.fromisoformat(value).utcoffset() == timedelta(0), value


# ── Access ────────────────────────────────────────────────────────────────────

ROUTES = [
    ("GET", "", None),
    ("POST", "", {"plan_id": "nope", "snapshot": snapshot()}),
    ("GET", "/{id}", None),
    ("PATCH", "/{id}", {"finished": True}),
    ("DELETE", "/{id}", None),
    (
        "PUT",
        "/{id}/checkins/1",
        {"at": E1, "arrived_at": T2, "revision": 1, "place": place(1)},
    ),
]


def test_every_route_is_covered_by_the_access_tests():
    declared = {(m, r.path) for r in rr.router.routes for m in r.methods}
    tested = {
        (m, RIDES + p.replace("{id}", "{ride_id}").replace("/1", "/{idx}"))
        for m, p, _ in ROUTES
    }
    assert declared == tested


@pytest.mark.parametrize("method,path,body", ROUTES)
def test_access_is_refused(backend, client, method, path, body):
    app, _ = backend
    ride_id = start(client)["id"]
    log(client, ride_id, 1, T1)
    before = client.get(f"{RIDES}/{ride_id}").json()
    url = RIDES + path.replace("{id}", ride_id)

    assert TestClient(app).request(method, url, json=body).status_code == 401
    for user in ("flag-off", "no-flags-row"):
        r = as_user(app, user).request(method, url, json=body)
        assert r.status_code == 403
        assert "Realtime" in r.json()["detail"]
    if "{id}" in path:
        assert as_user(app, "u2").request(method, url, json=body).status_code == 404
        missing = RIDES + path.replace("{id}", "nope")
        assert client.request(method, missing, json=body).status_code == 404

    assert client.get(f"{RIDES}/{ride_id}").json() == before


def test_turning_the_flag_off_cuts_access(client, session_factory):
    start(client)
    with session_factory() as s:
        s.get(UserFlags, "u1").enable_realtime_view = False
        s.commit()
    assert client.get(RIDES).status_code == 403


# ── Create and read ───────────────────────────────────────────────────────────

def test_create_and_get(client):
    snap = snapshot(3, courseTimezone="América")
    plan_id = make_plan(client)
    ride = start(client, plan_id=plan_id, snap=snap)
    assert ride["name"] == "Mishigami"
    assert ride["plan_id"] == plan_id
    assert ride["checkpoint_count"] == 3
    assert ride["logged_count"] == 0
    assert ride["revision"] == 1
    assert ride["finished_at"] is None
    assert ride["snapshot"] == snap
    assert ride["checkins"] == []
    assert_utc(ride["created_at"])
    assert_utc(ride["updated_at"])
    assert client.get(f"{RIDES}/{ride['id']}").json() == ride


def test_a_plan_has_one_ride_at_most(client):
    plan_id = make_plan(client)
    ride = start(client, plan_id=plan_id)
    r = client.post(RIDES, json={"plan_id": plan_id, "snapshot": snapshot(3)})
    assert r.status_code == 409
    assert r.json()["detail"] == {"code": "ride_exists"}
    assert client.get(f"{RIDES}/{ride['id']}").json() == ride
    # Once it is gone there can be another.
    client.delete(f"{RIDES}/{ride['id']}")
    assert start(client, plan_id=plan_id)["id"] != ride["id"]


def test_a_ride_needs_a_plan_of_your_own(client, other):
    theirs = make_plan(other)
    other.put(f"{PLANS}/{theirs}", json={"is_public": True})
    for plan_id in (theirs, "nope"):
        r = client.post(RIDES, json={"plan_id": plan_id, "snapshot": snapshot()})
        assert r.status_code == 404
    assert client.post(RIDES, json={"snapshot": snapshot()}).status_code == 422
    assert client.get(RIDES).json()["items"] == []


def test_list_order_counts_and_owner(client, other):
    first, second, third = (
        (tick(), start(client, n)["id"])[1] for n in ("one", "two", "three")
    )
    start(other, "theirs")
    log(client, first, 0, None, T1)
    log(client, first, 1, T2)
    client.patch(f"{RIDES}/{third}", json={"finished": True})

    items = client.get(RIDES).json()["items"]
    assert [i["name"] for i in items] == ["two", "one", "three"]
    assert [i["logged_count"] for i in items] == [0, 2, 0]
    assert second == items[0]["id"]
    for item in items:
        assert set(item) == {
            "id", "name", "plan_id", "checkpoint_count", "revision",
            "logged_count", "created_at", "updated_at", "finished_at",
        }
        assert_utc(item["created_at"])
        assert_utc(item["updated_at"])


def test_list_is_one_query_without_snapshots(client, statements):
    for i in range(3):
        log(client, start(client, f"r{i}")["id"], 1, T1)
    statements.clear()
    assert len(client.get(RIDES).json()["items"]) == 3
    about_rides = [s for s in statements if "realtime_rides" in s or "race_plans" in s]
    assert len(about_rides) == 1
    assert "snapshot" not in about_rides[0]


def test_finishing_and_checkins_do_not_load_the_snapshot(client, statements):
    ride_id = start(client)["id"]
    statements.clear()
    client.patch(f"{RIDES}/{ride_id}", json={"finished": True})
    log(client, ride_id, 1, T1)
    assert statements
    assert not [s for s in statements if "snapshot" in s]


# ── Create: validation ────────────────────────────────────────────────────────

@pytest.mark.parametrize(
    "bad",
    [
        None,
        [],
        "text",
        {},
        {**snapshot(), "schemaVersion": 2},
        {**snapshot(), "schemaVersion": "1"},
        {**snapshot(), "schemaVersion": True},
        {"schemaVersion": 1},
        {**snapshot(), "checkpoints": None},
        {**snapshot(), "checkpoints": {"0": {}, "1": {}}},
        snapshot(0),
        snapshot(1),
        {**snapshot(), "checkpoints": [1, 2]},
        {**snapshot(), "checkpoints": [{"kind": "start"}, {"kind": "ride"}]},
        {**snapshot(), "checkpoints": [{"courseDistance": 0}, {"courseDistance": 9}]},
        {**snapshot(), "checkpoints": [{"kind": "ride", "courseDistance": "9"}] * 2},
        snapshot(unitSystem=None),
    ],
)
def test_bad_snapshot_is_refused(client, bad):
    ride = start(client)
    body = {"plan_id": make_plan(client), "snapshot": bad}
    assert client.post(RIDES, json=body).status_code == 422
    r = save(client, ride, {"id": ride["id"], "action": "update", "snapshot": bad})
    assert r.status_code == 422
    client.delete(f"{RIDES}/{ride['id']}")
    assert client.get(RIDES).json()["items"] == []


def test_missing_snapshot_is_refused(client):
    assert client.post(RIDES, json={"plan_id": make_plan(client)}).status_code == 422


@pytest.mark.parametrize("value", ["NaN", "Infinity", '"\\ud800"'])
def test_snapshot_values_that_cannot_be_stored_are_refused(client, value):
    body = json.dumps({"plan_id": make_plan(client), "snapshot": snapshot(x="?")})
    body = body.replace('"?"', value)
    r = client.post(RIDES, content=body, headers={"Content-Type": "application/json"})
    assert r.status_code == 422


def test_snapshot_size_limit(client, monkeypatch):
    snap = snapshot(note="é" * 500)
    size = rp.payload_size(snap)
    monkeypatch.setattr(settings, "realtime_ride_max_snapshot_bytes", size)
    start(client, snap=snap)
    monkeypatch.setattr(settings, "realtime_ride_max_snapshot_bytes", size - 1)
    r = client.post(RIDES, json={"plan_id": make_plan(client), "snapshot": snap})
    assert r.status_code == 413
    assert "too large" in r.json()["detail"]


@pytest.mark.parametrize("plan_id", ["x" * 37, "a\x00b", None, 5])
def test_bad_plan_id_is_refused(client, plan_id):
    body = {"plan_id": plan_id, "snapshot": snapshot()}
    assert client.post(RIDES, json=body).status_code == 422


# ── Finish, reopen, delete ────────────────────────────────────────────────────

def test_finish_and_reopen(client):
    ride = start(client)
    url = f"{RIDES}/{ride['id']}"
    log(client, ride["id"], 1, T1)
    log(client, ride["id"], 2, None)  # a clear, so not counted
    tick()

    finished = client.patch(url, json={"finished": True}).json()
    assert_utc(finished["finished_at"])
    assert finished["logged_count"] == 1
    assert finished["updated_at"] > ride["updated_at"]
    assert "snapshot" not in finished and "checkins" not in finished
    again = client.patch(url, json={"finished": True}).json()
    assert again["finished_at"] == finished["finished_at"]

    # Check-ins stay editable after finishing.
    assert log(client, ride["id"], 2, T2).status_code == 200
    assert client.get(url).json()["finished_at"] == finished["finished_at"]

    assert client.patch(url, json={"finished": False}).json()["finished_at"] is None


def test_empty_patch_changes_nothing(client):
    ride = start(client)
    r = client.patch(f"{RIDES}/{ride['id']}", json={})
    assert r.status_code == 200
    assert client.get(f"{RIDES}/{ride['id']}").json() == ride


def test_only_saving_the_plan_changes_the_snapshot(client):
    ride = start(client)
    url = f"{RIDES}/{ride['id']}"
    client.patch(url, json={"snapshot": snapshot(9), "checkpoint_count": 9})
    after = client.get(url).json()
    assert after["snapshot"] == ride["snapshot"]
    assert after["checkpoint_count"] == ride["checkpoint_count"]
    assert client.put(url, json={"snapshot": snapshot(9)}).status_code == 405


def test_delete_removes_only_that_rides_checkins(client, session_factory):
    gone, kept = start(client)["id"], start(client)["id"]
    for ride_id in (gone, kept):
        log(client, ride_id, 1, T1)
        log(client, ride_id, 2, T2)
    assert client.delete(f"{RIDES}/{gone}").status_code == 204
    assert client.get(f"{RIDES}/{gone}").status_code == 404
    assert client.delete(f"{RIDES}/{gone}").status_code == 404
    with session_factory() as s:
        assert [r.id for r in s.query(RealtimeRide)] == [kept]
        assert {c.ride_id for c in s.query(RealtimeCheckin)} == {kept}


# ── Check-ins ─────────────────────────────────────────────────────────────────

def test_put_sets_only_the_fields_present(client):
    ride_id = start(client)["id"]
    r = log(client, ride_id, 1, T1)
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"checkpoint_idx", "arrived_at", "departed_at", "updated_at"}
    assert body["checkpoint_idx"] == 1
    assert (body["arrived_at"], body["departed_at"]) == (T1, None)
    assert_utc(body["updated_at"])
    assert client.get(f"{RIDES}/{ride_id}").json()["checkins"] == [body]

    body = log(client, ride_id, 1, departed_at=T2).json()
    assert (body["arrived_at"], body["departed_at"]) == (T1, T2)
    body = log(client, ride_id, 1, arrived_at=None).json()
    assert (body["arrived_at"], body["departed_at"]) == (None, T2)
    assert client.get(f"{RIDES}/{ride_id}").json()["checkins"] == [body]


def test_checkins_are_in_checkpoint_order(client):
    ride_id = start(client)["id"]
    log(client, ride_id, 3, T2)
    log(client, ride_id, 0, departed_at=T1)
    log(client, ride_id, 2, T2)
    checkins = client.get(f"{RIDES}/{ride_id}").json()["checkins"]
    assert [c["checkpoint_idx"] for c in checkins] == [0, 2, 3]


def test_other_offsets_are_stored_as_utc(client):
    ride_id = start(client)["id"]
    r = log(client, ride_id, 1, "2026-06-19T23:30:00-05:00", "2026-06-20T04:45:00Z")
    expected = ("2026-06-20T04:30:00+00:00", "2026-06-20T04:45:00+00:00")
    assert (r.json()["arrived_at"], r.json()["departed_at"]) == expected
    assert times(client, ride_id) == expected


@pytest.mark.parametrize(
    "bad",
    [
        "2026-06-20T12:04:00",
        "2026-06-20",
        "12:04",
        "soon",
        "0001-01-01T00:00:00+14:00",  # before year 1 in UTC
    ],
)
def test_naive_or_bad_times_are_refused(client, bad):
    ride_id = start(client)["id"]
    assert log(client, ride_id, 1, bad).status_code == 422
    assert log(client, ride_id, 1, T1, bad).status_code == 422
    assert log(client, ride_id, 1, T1, at=bad).status_code == 422
    assert times(client, ride_id) is None


@pytest.mark.parametrize(
    "body",
    [
        {"arrived_at": T1},
        {"at": None, "arrived_at": T1},
        {"at": E1},
        {"at": E1, "other": T1},
        {},
    ],
)
def test_edit_time_and_a_field_are_required(client, body):
    ride_id = start(client)["id"]
    r = client.put(f"{RIDES}/{ride_id}/checkins/1", json=body)
    assert r.status_code == 422
    assert times(client, ride_id) is None


@pytest.mark.parametrize("idx", [-1, 4, 99, 10**12, "x"])
def test_index_out_of_range_is_refused(client, idx):
    ride = start(client)
    assert ride["checkpoint_count"] == 4
    assert log(client, ride["id"], idx, T1, place=place(1)).status_code == 422


@pytest.mark.parametrize(
    "idx,arrived_at,departed_at,status",
    [
        (0, ABSENT, T1, 200),
        (0, None, T1, 200),
        (0, T1, ABSENT, 422),
        (0, T1, T2, 422),
        (3, T1, ABSENT, 200),
        (3, T1, None, 200),
        (3, ABSENT, T1, 422),
        (3, T1, T2, 422),
        # Out of order is the rider's call; the app only warns.
        (1, T2, T1, 200),
    ],
)
def test_which_times_a_checkpoint_takes(client, idx, arrived_at, departed_at, status):
    ride_id = start(client)["id"]
    assert log(client, ride_id, idx, arrived_at, departed_at).status_code == status
    count = client.get(f"{RIDES}/{ride_id}").json()["logged_count"]
    assert count == (1 if status == 200 else 0)


@pytest.mark.parametrize("idx", [0, 1, 3])
def test_any_checkpoint_can_be_cleared(client, idx):
    ride_id = start(client)["id"]
    r = log(client, ride_id, idx, None, None)  # nothing logged yet
    assert r.status_code == 200
    log(client, ride_id, idx, *((ABSENT, T1) if idx == 0 else (T1, ABSENT)))
    assert times(client, ride_id, idx) is not None
    body = log(client, ride_id, idx, None, None).json()
    assert (body["arrived_at"], body["departed_at"]) == (None, None)
    assert times(client, ride_id, idx) is None


def test_clears_are_not_counted_or_listed(client, session_factory):
    ride_id = start(client)["id"]
    log(client, ride_id, 1, T1)
    log(client, ride_id, 2, T1)
    log(client, ride_id, 1, None, None)
    ride = client.get(f"{RIDES}/{ride_id}").json()
    assert [c["checkpoint_idx"] for c in ride["checkins"]] == [2]
    assert ride["logged_count"] == 1
    assert client.get(RIDES).json()["items"][0]["logged_count"] == 1
    with session_factory() as s:
        assert s.query(RealtimeCheckin).count() == 2


def test_delete_route_is_gone(client):
    ride_id = start(client)["id"]
    log(client, ride_id, 1, T1)
    assert client.delete(f"{RIDES}/{ride_id}/checkins/1").status_code == 405
    assert times(client, ride_id) == (T1, None)


# ── Check-ins: the last edit wins ─────────────────────────────────────────────

def test_late_older_put_loses(client):
    ride_id = start(client)["id"]
    log(client, ride_id, 1, T2, at=E2)
    before = client.get(f"{RIDES}/{ride_id}").json()
    r = log(client, ride_id, 1, T1, at=E1)
    assert r.status_code == 200
    assert r.json() == before["checkins"][0]
    assert r.json()["arrived_at"] == T2
    assert client.get(f"{RIDES}/{ride_id}").json() == before
    assert log(client, ride_id, 1, T1, at=E3).json()["arrived_at"] == T1


def test_equal_edit_time_applies_and_is_safe_to_repeat(client):
    ride_id = start(client)["id"]
    first = log(client, ride_id, 1, T1, at=E1).json()
    before = client.get(f"{RIDES}/{ride_id}").json()
    assert log(client, ride_id, 1, T1, at=E1).json() == first
    assert client.get(f"{RIDES}/{ride_id}").json() == before
    assert log(client, ride_id, 1, T2, at=E1).json()["arrived_at"] == T2


@pytest.mark.parametrize("arrival_first", [True, False])
@pytest.mark.parametrize("arrival_at,departure_at", [(E1, E2), (E2, E1)])
def test_two_devices_each_log_one_half(client, arrival_first, arrival_at, departure_at):
    ride_id = start(client)["id"]
    edits = [
        {"arrived_at": T1, "at": arrival_at},
        {"departed_at": T2, "at": departure_at},
    ]
    for edit in edits if arrival_first else reversed(edits):
        log(client, ride_id, 1, **edit)
    assert times(client, ride_id) == (T1, T2)


def test_one_put_can_win_one_field_and_lose_the_other(client):
    ride_id = start(client)["id"]
    log(client, ride_id, 1, T1, at=E3)
    body = log(client, ride_id, 1, T2, T2, at=E2).json()
    assert (body["arrived_at"], body["departed_at"]) == (T1, T2)


def test_late_set_after_a_clear_stays_cleared(client):
    ride_id = start(client)["id"]
    log(client, ride_id, 1, T1, at=E1)
    log(client, ride_id, 1, None, None, at=E3)
    body = log(client, ride_id, 1, T2, T2, at=E2).json()
    assert (body["arrived_at"], body["departed_at"]) == (None, None)
    assert times(client, ride_id) is None


def test_clear_that_arrives_before_the_set_it_follows(client):
    ride_id = start(client)["id"]
    log(client, ride_id, 1, None, at=E2)
    log(client, ride_id, 1, T1, at=E1)
    assert times(client, ride_id) is None


def test_same_value_edited_later_still_moves_the_edit_time(client):
    ride_id = start(client)["id"]
    log(client, ride_id, 1, T1, at=E1)
    log(client, ride_id, 1, T1, at=E3)
    log(client, ride_id, 1, T2, at=E2)
    assert times(client, ride_id) == (T1, None)


@pytest.mark.parametrize(
    "older,newer",
    [
        # Whole seconds against microseconds, which differ in length as text.
        ("2026-06-20T12:05:00Z", "2026-06-20T12:05:00.000001Z"),
        ("2026-06-20T12:05:00.000009Z", "2026-06-20T12:05:00.00001Z"),
        ("2026-06-20T12:05:00.999999Z", "2026-06-20T12:05:01Z"),
        # The order of the clock readings is the reverse of the instants.
        ("2026-06-20T23:30:00+09:00", "2026-06-20T12:05:00-05:00"),
        ("2026-06-20T01:00:00+02:00", "2026-06-19T23:30:00Z"),
    ],
)
def test_edit_times_compare_as_instants(client, older, newer):
    for first, second in ((older, newer), (newer, older)):
        ride_id = start(client)["id"]
        log(client, ride_id, 1, T1 if first == older else T2, at=first)
        log(client, ride_id, 1, T1 if second == older else T2, at=second)
        assert times(client, ride_id) == (T2, None)


def test_future_edit_time_is_capped(client, session_factory):
    ride_id = start(client)["id"]
    ahead = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
    log(client, ride_id, 1, T1, at=ahead)
    with session_factory() as s:
        edited_at = as_utc(s.query(RealtimeCheckin).one().arrived_edited_at)
    assert edited_at <= datetime.now(timezone.utc)
    # The fast device can still correct itself, and so can one with a right clock.
    assert log(client, ride_id, 1, T2, at=ahead).json()["arrived_at"] == T2
    assert log(client, ride_id, 1, T1).json()["arrived_at"] == T1


def test_only_real_changes_bump_the_ride(client):
    ride = start(client)
    ride_id = ride["id"]

    def bumped(*args, **kwargs) -> bool:
        before = client.get(f"{RIDES}/{ride_id}").json()["updated_at"]
        tick()
        assert log(client, ride_id, 1, *args, **kwargs).status_code == 200
        return client.get(f"{RIDES}/{ride_id}").json()["updated_at"] > before

    assert not bumped(None, None, at=E1)  # clearing what was never logged
    assert bumped(T1, at=E2)
    assert not bumped(T1, at=E2)  # repeated
    assert not bumped(T2, at=E1)  # too old
    assert not bumped(T1, at=E3)  # same time, edited later
    assert bumped(None, at=E3)
    assert not bumped(None, at=E3)


@pytest.mark.parametrize("row_exists", [False, True])
@pytest.mark.parametrize(
    "edits,expected",
    [
        ([{"arrived_at": T1, "at": E1}] * 2, (T1, None)),
        ([{"arrived_at": T1, "at": E1}, {"departed_at": T2, "at": E2}], (T1, T2)),
        ([{"arrived_at": T1, "at": E1}, {"arrived_at": T2, "at": E2}], (T2, None)),
        ([{"arrived_at": T1, "at": E1}, {"arrived_at": None, "at": E2}], None),
    ],
)
def test_puts_at_once(postgres_engine, tmp_path, edits, expected, row_exists):
    """Two requests on separate connections, held until both reach the point
    where only the database keeps them apart: the ride's row lock on Postgres,
    the first write on SQLite."""
    engine = postgres_engine or create_engine(
        f"sqlite:///{tmp_path / 'rides.db'}", connect_args={"check_same_thread": False}
    )
    app, _ = build_app(engine)
    client = as_user(app, "u1")
    held = "FOR UPDATE" if postgres_engine else "INSERT INTO realtime_checkins"
    barrier = threading.Barrier(2, timeout=10)

    def hold(conn, cursor, sql, *rest):
        if held in sql:
            barrier.wait()

    for _ in range(8):
        ride_id = start(client)["id"]
        if row_exists:
            log(client, ride_id, 1, None, None, at=T1)
        codes: list[int] = []

        def send(edit):
            codes.append(log(as_user(app, "u1"), ride_id, 1, **edit).status_code)

        event.listen(engine, "before_cursor_execute", hold)
        threads = [threading.Thread(target=send, args=(e,)) for e in edits]
        for t in threads:
            t.start()
        for t in threads:
            t.join(30)
        event.remove(engine, "before_cursor_execute", hold)
        assert codes == [200, 200]
        assert times(client, ride_id) == expected
    engine.dispose()


# ── The plan and its ride ─────────────────────────────────────────────────────

CASES = json.loads(
    (
        Path(__file__).resolve().parents[2]
        / "frontend/src/realtime/ridePlan.cases.json"
    ).read_text(encoding="utf-8")
)


def expand(compact: dict) -> dict:
    """The snapshot that a case in ridePlan.cases.json stands for."""
    checkpoints = [
        {
            "kind": kind,
            "courseDistance": distance,
            "plannedArrival": arrival,
            "plannedDeparture": departure,
            "stop": {"name": stop[0], "address": ""} if stop else None,
        }
        for kind, distance, arrival, departure, *stop in compact["cps"]
    ]
    return {**snapshot(), "unitSystem": compact["unit"], "checkpoints": checkpoints}


def save(client, ride, change=None, **body):
    """Save the ride's plan with a new payload."""
    body = {"payload": {"v": 2}, "ride": change, **body}
    return client.put(f"{PLANS}/{ride['plan_id']}", json=body)


def update(client, ride, snap):
    return save(client, ride, {"id": ride["id"], "action": "update", "snapshot": snap})


def payload(client, ride) -> dict:
    return client.get(f"{PLANS}/{ride['plan_id']}").json()["payload"]


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_which_plan_changes_fit_the_ride(client, case):
    old, new = expand(case["old"]), expand(case["new"])
    ride = start(client, snap=old)
    url = f"{RIDES}/{ride['id']}"
    last = case["lastLogged"]
    if last is not None:
        km = place_of(old, last)[1]
        spot = {"kind": old["checkpoints"][last]["kind"], "km": km}
        field = "departed_at" if last == 0 else "arrived_at"
        log(client, ride["id"], last, place=spot, **{field: T1})
    if case["finished"]:
        client.patch(url, json={"finished": True})
    before = client.get(url).json()

    r = update(client, ride, new)
    after = client.get(url).json()
    if case["reason"]:
        assert r.status_code == 409
        assert r.json()["detail"] == {"code": "ride_conflict", "reason": case["reason"]}
        # Neither is saved.
        assert after == before
        assert payload(client, ride) == {"v": 1}
    else:
        assert r.status_code == 200, r.text
        assert r.json()["ride"] == after
        assert after["snapshot"] == new
        assert after["checkpoint_count"] == len(new["checkpoints"])
        assert after["revision"] == (1 if new == old else 2)
        assert after["checkins"] == before["checkins"]
        assert payload(client, ride) == {"v": 2}


@pytest.mark.parametrize("change", [None, {"id": "another", "action": "erase"}])
def test_a_new_payload_must_say_what_happens_to_the_ride(client, change):
    ride = start(client)
    r = save(client, ride, change)
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "ride_exists"
    assert payload(client, ride) == {"v": 1}
    assert client.get(f"{RIDES}/{ride['id']}").json() == ride


def test_other_plan_changes_leave_the_ride_alone(client):
    ride = start(client)
    url = f"{PLANS}/{ride['plan_id']}"
    r = client.put(url, json={"name": "Renamed", "is_public": True})
    assert r.status_code == 200
    # The ride goes by its plan's name.
    assert client.get(f"{RIDES}/{ride['id']}").json() == {**ride, "name": "Renamed"}


def test_keep_saves_only_the_plan(client):
    ride = start(client)
    r = save(client, ride, {"id": ride["id"], "action": "keep"})
    assert r.status_code == 200
    assert r.json()["ride"] == ride
    assert payload(client, ride) == {"v": 2}


def test_erase_deletes_the_ride_and_saves_the_plan(client, session_factory):
    ride = start(client)
    log(client, ride["id"], 1, T1)
    r = save(client, ride, {"id": ride["id"], "action": "erase"})
    assert r.status_code == 200
    assert r.json()["ride"] is None
    assert payload(client, ride) == {"v": 2}
    assert client.get(RIDES).json()["items"] == []
    with session_factory() as s:
        assert s.query(RealtimeCheckin).count() == 0


def test_a_plan_without_a_ride_saves_as_before(client):
    plan_id = make_plan(client)
    # A ride that was erased on another device meanwhile is no obstacle.
    for change in (None, {"id": "gone", "action": "update", "snapshot": snapshot()}):
        r = client.put(f"{PLANS}/{plan_id}", json={"payload": {"v": 3}, "ride": change})
        assert r.status_code == 200
        assert r.json()["ride"] is None


def test_without_the_flag_a_plan_saves_and_its_ride_stays(client, session_factory):
    ride = start(client)
    with session_factory() as s:
        s.get(UserFlags, "u1").enable_realtime_view = False
        s.commit()
    r = save(client, ride)
    assert r.status_code == 200
    assert r.json()["ride"] is None
    with session_factory() as s:
        assert s.query(RealtimeRide).one().revision == 1


def test_deleting_a_plan_deletes_its_ride_only(client, session_factory):
    gone, kept = start(client), start(client)
    for ride in (gone, kept):
        log(client, ride["id"], 1, T1)
    assert client.delete(f"{PLANS}/{gone['plan_id']}").status_code == 204
    assert client.get(f"{RIDES}/{gone['id']}").status_code == 404
    with session_factory() as s:
        assert [c.ride_id for c in s.query(RealtimeCheckin)] == [kept["id"]]


def test_only_the_owner_can_change_a_plan_or_its_ride(client, other):
    ride = start(client)
    client.put(f"{PLANS}/{ride['plan_id']}", json={"is_public": True})
    erase = {"id": ride["id"], "action": "erase"}
    assert save(other, ride, erase).status_code == 403
    assert other.delete(f"{PLANS}/{ride['plan_id']}").status_code == 403
    assert "ride" not in other.get(f"{PLANS}/{ride['plan_id']}").json()
    assert client.get(f"{RIDES}/{ride['id']}").status_code == 200


def test_plan_list_shows_each_ride(client, statements):
    ride = start(client, "with")
    make_plan(client, "without")
    log(client, ride["id"], 1, T1)
    log(client, ride["id"], 2, None)
    statements.clear()
    plans = {p["name"]: p["ride"] for p in client.get(PLANS).json()["items"]}
    assert not [s for s in statements if "snapshot" in s]
    assert plans["without"] is None
    assert plans["with"]["id"] == ride["id"]
    assert plans["with"]["logged_count"] == 1
    assert plans["with"]["finished_at"] is None


# ── Times logged before the plan changed ──────────────────────────────────────

def test_a_time_from_before_the_change_goes_to_the_same_place_only(client):
    ride = start(client)
    log(client, ride["id"], 0, None, T1)
    changed = snapshot()
    del changed["checkpoints"][2]  # now 0, 10 and 30 miles
    assert update(client, ride, changed).status_code == 200

    # A phone that hasn't seen the change. Checkpoint 1 is where it was.
    assert log(client, ride["id"], 1, T1).status_code == 200
    # 2 is another place now, and there is no 3.
    for idx in (2, 3):
        r = log(client, ride["id"], idx, T2)
        assert r.status_code == 409
        assert r.json()["detail"] == {"code": "ride_changed", "revision": 2}


def test_a_departure_from_what_is_now_the_finish_is_sent_back(client):
    ride = start(client)
    changed = snapshot()
    del changed["checkpoints"][3]  # 2 is the finish now
    assert update(client, ride, changed).status_code == 200
    # Not a 422: the phone would take that as final for the arrival too.
    r = log(client, ride["id"], 2, T1, T2)
    assert r.status_code == 409
    assert r.json()["detail"] == {"code": "ride_changed", "revision": 2}
    assert log(client, ride["id"], 2, T1).status_code == 200


def test_a_clear_outlives_a_change_while_its_number_is_the_same_place(client):
    ride = start(client)
    first, later = T1, T2
    for idx in (1, 2):
        log(client, ride["id"], idx, None, at=later)
    changed = snapshot()
    del changed["checkpoints"][2]
    assert update(client, ride, changed).status_code == 200
    # Older times that come in late: 1 stays cleared, and 2 starts afresh.
    log(client, ride["id"], 1, T1, at=first, revision=2)
    assert times(client, ride["id"], 1) is None
    log(client, ride["id"], 2, T1, at=first, revision=2, place={"kind": "ride", "km": 30 * 1.609344})
    assert times(client, ride["id"], 2) is not None
    # It asks for the ride, and finds the finish at 2.
    assert log(client, ride["id"], 2, T2, revision=2, place=place(3)).status_code == 200
    assert times(client, ride["id"], 2) == (T2, None)


def test_a_clear_is_forgotten_when_its_number_may_be_another_place(client):
    ride = start(client)
    log(client, ride["id"], 1, T1)
    log(client, ride["id"], 2, T1, at=E1)
    log(client, ride["id"], 2, None, at=E3)
    changed = snapshot()
    changed["checkpoints"][2]["courseDistance"] = 15
    assert update(client, ride, changed).status_code == 200
    spot = {"kind": "ride", "km": 15 * 1.609344}
    log(client, ride["id"], 2, T2, at=E2, revision=2, place=spot)
    assert times(client, ride["id"], 2) == (T2, None)


@pytest.mark.parametrize("bad", [{"revision": None}, {"place": None}, {"place": {"kind": "ride"}}])
def test_a_time_needs_its_revision_and_place(client, bad):
    assert log(client, start(client)["id"], 1, T1, **bad).status_code == 422


# ── At the same time ──────────────────────────────────────────────────────────

def at_once(engine, held: str, *requests) -> list[int]:
    """Send requests on separate connections, held until each reaches a
    statement containing all of `held`. Returns their status codes."""
    barrier = threading.Barrier(len(requests), timeout=10)
    codes: list[int] = [0] * len(requests)

    def hold(conn, cursor, sql, *rest):
        if all(part in sql for part in held.split("|")):
            barrier.wait()

    def send(i, request):
        codes[i] = request().status_code

    event.listen(engine, "before_cursor_execute", hold)
    threads = [threading.Thread(target=send, args=r) for r in enumerate(requests)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    event.remove(engine, "before_cursor_execute", hold)
    return codes


def test_two_starts_at_once_make_one_ride(postgres_engine, tmp_path):
    engine = postgres_engine or create_engine(
        f"sqlite:///{tmp_path / 'rides.db'}", connect_args={"check_same_thread": False}
    )
    app, _ = build_app(engine)
    held = "race_plans|FOR UPDATE" if postgres_engine else "INSERT INTO realtime_rides"
    for _ in range(5):
        body = {"plan_id": make_plan(as_user(app, "u1")), "snapshot": snapshot()}
        starts = [lambda: as_user(app, "u1").post(RIDES, json=body)] * 2
        assert sorted(at_once(engine, held, *starts)) == [201, 409]
    assert len(as_user(app, "u1").get(RIDES).json()["items"]) == 5
    engine.dispose()


def test_a_time_logged_during_a_plan_change(postgres_engine):
    """Either the time is in first and the change is refused, or the change is
    in first and the time is: never a time at a place that is gone."""
    if not postgres_engine:
        pytest.skip("SQLite has no row locks")
    app, _ = build_app(postgres_engine)
    client = as_user(app, "u1")
    changed = snapshot()
    del changed["checkpoints"][1]
    for _ in range(12):
        ride = start(client)
        codes = at_once(
            postgres_engine,
            "realtime_rides|FOR UPDATE",
            lambda: update(as_user(app, "u1"), ride, changed),
            lambda: log(as_user(app, "u1"), ride["id"], 1, T1),
        )
        after = client.get(f"{RIDES}/{ride['id']}").json()
        assert (tuple(codes), after["revision"], after["logged_count"]) in (
            ((200, 409), 2, 0),
            ((409, 200), 1, 1),
        )


# ── App and migration ─────────────────────────────────────────────────────────

def test_the_app_serves_the_routes():
    from pacing.api.main import app

    assert TestClient(app).get(RIDES).status_code == 401


def _columns(create_table_sql: str) -> dict[str, tuple[str, bool]]:
    """Column name to (type, required) from a CREATE TABLE statement."""
    aliases = {"timestamptz": "timestamp with time zone"}
    columns = {}
    for line in create_table_sql.lower().splitlines():
        m = re.match(
            r"\s*(\w+)\s+(varchar\(\d+\)|json|integer|timestamptz|"
            r"timestamp with time zone)(.*)",
            line,
        )
        if m:
            name, kind, rest = m.groups()
            required = "not null" in rest or "primary key" in rest
            columns[name] = (aliases.get(kind, kind), required)
    return columns


@pytest.mark.parametrize("model", [RealtimeRide, RealtimeCheckin])
def test_migration_matches_the_model_and_enables_rls(model):
    sql = MIGRATION.read_text(encoding="utf-8").lower()
    table = model.__tablename__
    created = re.search(rf"create table if not exists public\.{table} \(.*?\n\);", sql, re.S)
    ddl = str(CreateTable(model.__table__).compile(dialect=postgresql.dialect()))
    assert _columns(created.group()) == _columns(ddl)
    assert len(_columns(ddl)) == len(model.__table__.columns)
    assert re.search(rf"alter table public\.{table}\s+enable row level security;", sql)
    assert "create policy" not in sql
