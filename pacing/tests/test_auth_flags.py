"""The auth sync endpoint reports the per-user feature flags."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import pacing.api.models  # noqa: F401  (registers the tables)
from pacing.api.auth.deps import CurrentUser, _build_user, get_current_user
from pacing.api.database import Base, get_db
from pacing.api.models.user_flags import UserFlags
from pacing.api.routes.auth import router

SYNC = f"{router.prefix}/sync"


@pytest.fixture
def session_factory():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(bind=engine)
    return sessionmaker(bind=engine)


@pytest.fixture
def client(session_factory):
    def db():
        s = session_factory()
        try:
            yield s
        finally:
            s.close()

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_db] = db
    rider = CurrentUser(id="u1", email="rider@example.com", name="Rider")
    app.dependency_overrides[get_current_user] = lambda: rider
    return TestClient(app)


def test_new_user_has_ai_assistant_off(client):
    r = client.post(SYNC)
    assert r.status_code == 200
    body = r.json()
    assert body["is_new_user"] is True
    assert body["flags"]["enable_ai_assistant"] is False


def test_ai_assistant_on_after_setting_the_row(client, session_factory):
    client.post(SYNC)
    with session_factory() as s:
        row = s.query(UserFlags).filter(UserFlags.user_id == "u1").one()
        row.enable_ai_assistant = True
        s.commit()

    r = client.post(SYNC)
    assert r.status_code == 200
    assert r.json()["flags"]["enable_ai_assistant"] is True


PAYLOAD = {"sub": "u1", "email": "rider@example.com"}


def test_build_user_without_flags_row_has_ai_assistant_off():
    assert _build_user(PAYLOAD, None).enable_ai_assistant is False


def test_build_user_reads_ai_assistant_from_flags_row():
    # Column defaults apply only on insert, so a transient row spells them out.
    flags = UserFlags(
        user_id="u1",
        enable_google_places=True,
        enable_google_maps=True,
        enable_google_geocoding=True,
        enable_realtime_view=False,
        enable_ai_assistant=True,
    )
    assert _build_user(PAYLOAD, flags).enable_ai_assistant is True
