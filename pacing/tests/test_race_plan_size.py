"""Race plan saves are refused past the payload size limit."""
import json

import pytest
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import pacing.api.models  # noqa: F401  (registers the tables)
from pacing.api.auth.deps import CurrentUser, get_current_user, get_optional_user
from pacing.api.config import settings
from pacing.api.database import Base, get_db
from pacing.api.routes.cycling.race_plan import router as rp

ORIGIN = "http://localhost:5173"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(settings, "race_plan_max_payload_bytes", 10_000)
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)

    def db():
        s = Session()
        try:
            yield s
        finally:
            s.close()

    app = FastAPI()
    app.add_middleware(rp.RacePlanBodyLimit)
    app.add_middleware(CORSMiddleware, allow_origins=[ORIGIN], allow_methods=["*"])
    app.include_router(rp.router)
    app.dependency_overrides[get_db] = db
    rider = CurrentUser(id="u1", email="rider@example.com", name="Rider")
    app.dependency_overrides[get_current_user] = lambda: rider
    app.dependency_overrides[get_optional_user] = lambda: rider
    return TestClient(app)


def plan(payload_bytes: int) -> dict:
    return {"name": "Plan", "payload": {"notes": "x" * payload_bytes}}


def test_payload_size_counts_compact_utf8():
    assert rp.payload_size({"a": "é"}) == len('{"a":"é"}'.encode("utf-8"))


def test_plan_under_the_limit_saves(client):
    r = client.post(rp.router.prefix, json=plan(5_000))
    assert r.status_code == 201
    pid = r.json()["id"]
    r = client.put(f"{rp.router.prefix}/{pid}", json={"payload": {"notes": "y" * 9_000}})
    assert r.status_code == 200


def test_oversized_create_is_refused_after_parsing(client):
    # Body is within the 10% allowance, so only the parsed check catches it.
    r = client.post(rp.router.prefix, json=plan(10_500))
    assert r.status_code == 413
    assert "too large" in r.json()["detail"]


def test_oversized_body_is_refused_before_reading_with_cors_headers(client):
    r = client.post(
        rp.router.prefix,
        content=json.dumps(plan(20_000)),
        headers={"Content-Type": "application/json", "Origin": ORIGIN},
    )
    assert r.status_code == 413
    assert r.headers.get("access-control-allow-origin") == ORIGIN


def test_oversized_update_is_refused_and_plan_unchanged(client):
    pid = client.post(rp.router.prefix, json=plan(100)).json()["id"]
    r = client.put(f"{rp.router.prefix}/{pid}", json={"payload": {"notes": "z" * 10_500}})
    assert r.status_code == 413
    assert client.get(f"{rp.router.prefix}/{pid}").json()["payload"] == {"notes": "x" * 100}


def test_update_without_payload_is_not_measured(client):
    pid = client.post(rp.router.prefix, json=plan(100)).json()["id"]
    r = client.put(f"{rp.router.prefix}/{pid}", json={"name": "Renamed"})
    assert r.status_code == 200
