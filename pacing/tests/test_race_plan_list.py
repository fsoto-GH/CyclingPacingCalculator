"""The list of race plans carries summaries, not payloads; and what saving a
plan does to its summary, name and last-updated time."""
import json
import time
from datetime import datetime

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, null, text, update
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import pacing.api.models  # noqa: F401  (registers the tables)
from pacing.api.auth.deps import CurrentUser, get_current_user, get_optional_user
from pacing.api.database import Base, get_db
from pacing.api.models import RacePlan, RealtimeRide
from pacing.api.routes.cycling.race_plan import router as rp
from pacing.api.routes.cycling.race_plan import summary

PLANS = rp.router.prefix
PAYLOAD = {
    "name": "Mishigami",
    "description": "In the payload",
    "start_time": "2026-06-20T07:00",
    "timezone": "America/Chicago",
    "unitSystem": "metric",
    "mode": "distance",
    "gpxFileName": "mishigami",
    "rwgpsRouteId": 123,
    "segments": [
        {"splits": [{"distance": "50.25"}, {"distance": "40"}]},
        {"splits": [{"distance": "10.1"}]},
    ],
}
SUMMARY = {
    "start_time": "2026-06-20T07:00",
    "timezone": "America/Chicago",
    "unit_system": "metric",
    "distance": 100.4,
    "split_count": 3,
    "gpx_file_name": "mishigami",
    "rwgps_route_id": 123,
}
EMPTY = {
    "start_time": None,
    "timezone": None,
    "unit_system": "imperial",
    "distance": 0,
    "split_count": 0,
    "gpx_file_name": None,
    "rwgps_route_id": None,
}
PLAN_FIELDS = {
    "id", "user_id", "name", "description", "is_public", "created_at", "updated_at",
    "summary", "is_pinned",
}


# ── Setup ─────────────────────────────────────────────────────────────────────

@pytest.fixture
def engine():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(bind=engine)
    return engine


@pytest.fixture
def session_factory(engine):
    return sessionmaker(autocommit=False, autoflush=False, bind=engine)


@pytest.fixture
def as_user(session_factory):
    def db():
        s = session_factory()
        try:
            yield s
        finally:
            s.close()

    def make(user_id: str) -> TestClient:
        app = FastAPI()
        app.include_router(rp.router)
        app.dependency_overrides[get_db] = db
        rider = CurrentUser(
            id=user_id, email="r@example.com", name="Rider", enable_realtime_view=True
        )
        app.dependency_overrides[get_current_user] = lambda: rider
        app.dependency_overrides[get_optional_user] = lambda: rider
        return TestClient(app)

    return make


@pytest.fixture
def client(as_user):
    return as_user("u1")


@pytest.fixture
def statements(engine):
    """SQL sent to the database, for checking what a route loads."""
    seen: list[str] = []
    event.listen(
        engine, "before_cursor_execute", lambda c, cur, sql, *rest: seen.append(sql)
    )
    return seen


def make_plan(client, payload=PAYLOAD, **body) -> dict:
    r = client.post(PLANS, json={"name": "Mishigami", "payload": payload, **body})
    assert r.status_code == 201, r.text
    return r.json()


def listed(client, **params) -> list[dict]:
    r = client.get(PLANS, params=params)
    assert r.status_code == 200, r.text
    return r.json()["items"]


def full(client, plan) -> dict:
    return client.get(f"{PLANS}/{plan['id']}").json()


def put(client, plan, **body) -> dict:
    time.sleep(0.03)  # outlast the coarsest system clock step
    r = client.put(f"{PLANS}/{plan['id']}", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def store(session_factory, value) -> None:
    """Put this in every plan's summary column, as if an earlier version had."""
    with session_factory() as s:
        s.execute(update(RacePlan).values(summary=value, updated_at=RacePlan.updated_at))
        s.commit()


def stored(session_factory) -> list:
    with session_factory() as s:
        return [value for (value,) in s.query(RacePlan.summary)]


def add_ride(session_factory, plan) -> None:
    with session_factory() as s:
        s.add(
            RealtimeRide(
                user_id="u1",
                plan_id=plan["id"],
                snapshot={"checkpoints": []},
                checkpoint_count=0,
            )
        )
        s.commit()


def with_payload(statements) -> list[str]:
    return [s for s in statements if "payload" in s]


# ── The summary ───────────────────────────────────────────────────────────────

def test_summary_of_a_plan():
    assert summary.summarize(PAYLOAD) == SUMMARY


@pytest.mark.parametrize("payload", [None, [], [PAYLOAD], "plan", 3, True])
def test_a_payload_that_is_not_a_plan_has_no_summary(payload):
    assert summary.summarize(payload) is None


@pytest.mark.parametrize(
    "mode, distances, expected",
    [
        ("distance", ["10", "20.5"], 30.5),
        ("distance", ["10", "-5", "", "x"], 10),
        # Each split says where it ends; one that is blank or behind adds nothing.
        ("target_distance", ["10", "20.5"], 20.5),
        ("target_distance", ["10", "", "30"], 30),
        ("target_distance", ["30", "20", "25"], 35),
        ("target_distance", ["10", "-5", "10"], 25),
        # Halves round up, as in JavaScript.
        ("distance", ["0.25"], 0.3),
        ("distance", ["0.05"], 0.1),
        # parseFloat reads the number a string starts with.
        ("distance", [" 12.5 mi", "1,000", "5.", ".5", "1e1x", "+2"], 31),
        ("distance", ["NaN", "Infinity", "1e999", "١"], 0),
        ("distance", [12.5, 3, None, True, {}, ["4"]], 15.5),
        ("distance", [float("nan"), float("inf"), 10**400], 0),
        ("distance", ["1e308", "1e308"], 0),
        ("unknown", ["10", "20"], 30),
    ],
)
def test_distance(mode, distances, expected):
    # Spread over segments, which the running total carries across.
    segments = [{"splits": [{"distance": d}]} for d in distances]
    result = summary.summarize({"mode": mode, "segments": segments})
    assert result["distance"] == expected
    assert result["split_count"] == len(distances)


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"segments": None},
        {"segments": "abc"},
        {"segments": {"splits": []}},
        {"segments": [None, 1, {}, {"splits": None}, {"splits": ["x", None]}]},
        {
            "start_time": 5,
            "timezone": "",
            "unitSystem": ["metric"],
            "mode": {},
            "gpxFileName": False,
            "rwgpsRouteId": True,
        },
        {"rwgpsRouteId": "123"},
        {"rwgpsRouteId": float("nan")},
    ],
)
def test_malformed_payloads_fall_back(payload):
    assert summary.summarize(payload) == EMPTY


def test_split_without_a_distance_counts():
    result = summary.summarize({"segments": [{"splits": [{}, {"distance": "5"}]}]})
    assert (result["split_count"], result["distance"]) == (2, 5)


# ── The list ──────────────────────────────────────────────────────────────────

def test_list_items_have_a_summary_and_no_payload(client, session_factory):
    plan = make_plan(client, description="Notes", is_public=True)
    add_ride(session_factory, plan)
    (item,) = listed(client)
    assert set(item) == PLAN_FIELDS | {"ride"}
    assert item["ride"]["plan_id"] == plan["id"]
    assert {k: v for k, v in item.items() if k != "ride"} == plan
    assert (item["user_id"], item["description"]) == ("u1", "Notes")
    assert item["summary"] == SUMMARY


def test_list_does_not_load_payloads(client, statements):
    for _ in range(3):
        make_plan(client)
    statements.clear()
    assert len(listed(client)) == 3
    assert statements
    assert not with_payload(statements)
    assert not [s for s in statements if s.startswith("UPDATE")]


def test_paging_search_and_order(client, as_user):
    plans = [make_plan(client, name=f"Ride {i}") for i in range(3)]
    make_plan(client, name="Other")
    make_plan(as_user("u2"), name="Ride of another rider")
    put(client, plans[0], payload={})  # now the latest
    body = client.get(PLANS, params={"q": "RIDE", "per_page": 2}).json()
    assert (body["total"], body["page"], body["per_page"]) == (3, 1, 2)
    assert body["items"][0]["name"] == "Ride 0"
    rest = listed(client, q="ride", per_page=2, page=2)
    names = {p["name"] for p in body["items"] + rest}
    assert names == {"Ride 0", "Ride 1", "Ride 2"}


def test_pages_hold_every_plan_once_when_times_are_equal(client, session_factory):
    ids = {make_plan(client)["id"] for _ in range(7)}
    with session_factory() as s:
        s.execute(update(RacePlan).values(updated_at=datetime(2026, 6, 1)))
        s.commit()
    pages = [listed(client, per_page=3, page=n) for n in (1, 2, 3)]
    assert [len(page) for page in pages] == [3, 3, 1]
    got = [p["id"] for page in pages for p in page]
    assert got == sorted(ids)


@pytest.mark.parametrize(
    "old", [null(), {"version": 0, "data": {"old": "shape"}}, {"old": "shape"}, [1]]
)
def test_missing_and_old_summaries_are_made_once(client, session_factory, statements, old):
    make_plan(client)
    make_plan(client)
    before = listed(client)
    store(session_factory, old)
    newest = make_plan(client, {})

    statements.clear()
    after = listed(client)
    assert [p["id"] for p in after] == [newest["id"], *(p["id"] for p in before)]
    # Including when each was last updated.
    assert after[1:] == before
    # Only those of the plans that need it.
    assert len(with_payload(statements)) == 2
    assert all(summary.is_current(value) for value in stored(session_factory))

    statements.clear()
    assert listed(client) == after
    assert not with_payload(statements)


@pytest.mark.parametrize("payload", [None, [1], "x"])
def test_a_payload_without_a_summary_is_looked_at_once(
    client, session_factory, statements, payload
):
    assert make_plan(client, payload)["summary"] is None
    store(session_factory, null())
    assert listed(client)[0]["summary"] is None
    statements.clear()
    assert listed(client)[0]["summary"] is None
    assert not with_payload(statements)


def test_no_summary_is_sql_null(engine, session_factory):
    with session_factory() as s:
        s.add(RacePlan(user_id="u1", name="Old", payload={}, summary=None))
        s.commit()
    with engine.connect() as conn:
        assert conn.execute(text("select summary is null from race_plans")).scalar() == 1


def test_a_list_does_not_overwrite_the_summary_of_a_newer_save(
    client, session_factory, monkeypatch
):
    plan = make_plan(client)
    store(session_factory, null())
    to_store = summary.to_store

    def save_meanwhile(payload):
        monkeypatch.setattr(summary, "to_store", to_store)
        put(client, plan, payload={"start_time": "newer"})
        return to_store(payload)

    # The list has read the payload by the time it makes the summary.
    monkeypatch.setattr(summary, "to_store", save_meanwhile)
    assert listed(client)[0]["summary"] == SUMMARY
    assert stored(session_factory)[0]["data"]["start_time"] == "newer"
    assert listed(client)[0]["summary"]["start_time"] == "newer"


# ── Saving ────────────────────────────────────────────────────────────────────

def test_saves_answer_with_the_summary_and_no_payload(client, statements):
    created = make_plan(client)
    assert set(created) == PLAN_FIELDS
    assert created["summary"] == SUMMARY
    assert not [s for s in with_payload(statements) if s.startswith("SELECT")]

    updated = put(client, created, payload={**PAYLOAD, "unitSystem": "imperial"})
    assert set(updated) == PLAN_FIELDS | {"ride"}
    assert updated["summary"] == {**SUMMARY, "unit_system": "imperial"}
    assert listed(client)[0]["summary"] == updated["summary"]


def test_get_still_has_the_payload(client):
    got = full(client, make_plan(client))
    assert set(got) == (PLAN_FIELDS - {"summary", "is_pinned"}) | {"payload"}
    assert got["payload"] == PAYLOAD


@pytest.mark.parametrize("old", [None, null()])
def test_public_or_private_is_not_an_edit(client, session_factory, statements, old):
    plan = make_plan(client)
    if old is not None:
        store(session_factory, old)
    statements.clear()
    updated = put(client, plan, is_public=True)
    assert updated == {**plan, "is_public": True, "ride": None}
    # It loads the payload only to make a missing summary.
    assert bool(with_payload(statements)) == (old is not None)
    assert listed(client)[0]["updated_at"] == plan["updated_at"]
    assert full(client, plan)["is_public"] is True


def test_a_pin_is_not_an_edit_and_only_the_owner_sees_it(client, as_user):
    plan = make_plan(client, is_public=True)
    assert plan["is_pinned"] is False
    assert put(client, plan, is_pinned=True) == {**plan, "is_pinned": True, "ride": None}
    (item,) = listed(client)
    assert (item["is_pinned"], item["updated_at"]) == (True, plan["updated_at"])
    other = as_user("u2")
    assert "is_pinned" not in full(other, plan)
    r = other.put(f"{PLANS}/{plan['id']}", json={"is_pinned": False})
    assert r.status_code == 403
    # Saving the plan keeps it pinned.
    assert put(client, plan, payload={})["is_pinned"] is True
    assert put(client, plan, is_pinned=False)["is_pinned"] is False


@pytest.mark.parametrize(
    "edit",
    [
        {"name": "New"},
        {"description": "New"},
        {"payload": {**PAYLOAD, "timezone": "UTC"}},
        {"name": "New", "is_public": True},
    ],
)
def test_edits_move_the_last_updated_time(client, edit):
    plan = make_plan(client)
    updated = put(client, plan, **edit)
    assert updated["updated_at"] > plan["updated_at"]
    assert listed(client)[0]["updated_at"] == updated["updated_at"]


def test_a_rename_reaches_the_payload(client, session_factory):
    plan = make_plan(client)
    add_ride(session_factory, plan)  # which needn't be mentioned
    assert put(client, plan, name="New")["name"] == "New"
    got = full(client, plan)
    assert got["name"] == "New"
    assert got["payload"] == {**PAYLOAD, "name": "New"}
    (item,) = listed(client)
    assert (item["name"], item["summary"]) == ("New", SUMMARY)
    assert item["ride"]["name"] == "New"


@pytest.mark.parametrize("payload", [None, [1]])
def test_a_rename_leaves_other_payloads_alone(client, payload):
    plan = make_plan(client, payload)
    assert put(client, plan, name="New")["name"] == "New"
    assert full(client, plan)["payload"] == payload


def test_a_payload_saved_with_a_name_is_kept_as_sent(client):
    plan = make_plan(client)
    put(client, plan, name="New", payload={"name": "As sent"})
    assert full(client, plan)["payload"] == {"name": "As sent"}


def test_only_a_null_description_clears_it(client):
    plan = make_plan(client, description="Notes")
    assert put(client, plan, name="New")["description"] == "Notes"
    cleared = put(client, plan, description=None)
    assert cleared["description"] is None
    assert cleared["updated_at"] > plan["updated_at"]
    got = full(client, plan)
    assert got["description"] is None
    assert got["payload"]["description"] == PAYLOAD["description"]


def test_only_the_owner_lists_or_saves_a_plan(client, as_user):
    plan = make_plan(client, is_public=True)
    other = as_user("u2")
    assert listed(other) == []
    r = other.put(f"{PLANS}/{plan['id']}", json={"name": "Mine", "description": None})
    assert r.status_code == 403
    assert full(other, plan)["name"] == "Mishigami"
    put(client, plan, is_public=False)
    assert other.get(f"{PLANS}/{plan['id']}").status_code == 403


def test_what_is_stored_has_a_version_the_api_does_not_show(client, session_factory):
    make_plan(client)
    assert stored(session_factory) == [
        {"version": summary.SUMMARY_VERSION, "data": SUMMARY}
    ]
    assert "version" not in json.dumps(listed(client))
