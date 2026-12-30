"""The frontend route serves files from the static folder and nothing outside it."""
from urllib.parse import quote

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from pacing.api.spa import add_spa_fallback


@pytest.fixture
def site(tmp_path):
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("INDEX")
    (static / "guide.md").write_text("GUIDE")
    (static / "assets" / "app.js").write_text("APP")
    (tmp_path / "secret.txt").write_text("SECRET")
    # Shares the static folder's name as a prefix.
    (tmp_path / "static-private").mkdir()
    (tmp_path / "static-private" / "secret.txt").write_text("SECRET")
    return static


@pytest.fixture
def client(site):
    app = FastAPI()
    add_spa_fallback(app, str(site))
    return TestClient(app)


def test_hashed_assets_are_cached_for_good(client):
    response = client.get("/assets/app.js")
    assert response.text == "APP"
    assert "immutable" in response.headers["cache-control"]


@pytest.mark.parametrize("path", ["/guide.md", "/assets/%2e%2e/guide.md"])
def test_other_files_are_not_cached_for_good(client, path):
    response = client.get(path)
    assert response.text == "GUIDE"
    assert "immutable" not in response.headers.get("cache-control", "")


@pytest.mark.parametrize("path", ["/", "/some/app/route", "/assets", "/some/sw.js"])
def test_other_paths_get_the_app(client, path):
    response = client.get(path)
    assert response.text == "INDEX"
    assert "no-store" in response.headers["cache-control"]


def assert_not_found(response):
    assert response.status_code == 404
    assert response.text == "Not found"
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["content-type"].startswith("text/plain")


@pytest.mark.parametrize(
    "path",
    [
        "/assets/missing.js",
        "/assets/missing.css?v=1",
        "/assets/nested/missing.js",
        "/assets/",
        "/assets/a%00b",
    ],
)
def test_missing_assets_are_not_found(client, path):
    assert_not_found(client.get(path))


def test_service_worker_is_always_checked_for_a_new_version(client, site):
    (site / "sw.js").write_text("WORKER")
    response = client.get("/sw.js")
    assert response.text == "WORKER"
    assert response.headers["cache-control"] == "no-cache"


def test_missing_service_worker_is_not_found(client):
    assert_not_found(client.get("/sw.js"))


@pytest.mark.parametrize(
    "path",
    [
        "/%2e%2e/secret.txt",
        "/..%2fsecret.txt",
        "/%2e%2e/static-private/secret.txt",
        "/a%00b",
    ],
)
def test_paths_outside_the_static_folder_get_the_app(client, path):
    assert client.get(path).text == "INDEX"


@pytest.mark.parametrize(
    "path",
    [
        "/assets/%2e%2e/%2e%2e/secret.txt",
        "/assets/..%2f..%2fsecret.txt",
        "/assets/%2e%2e/%2e%2e/static-private/secret.txt",
    ],
)
def test_paths_that_leave_the_static_folder_through_assets_are_not_found(client, path):
    assert_not_found(client.get(path))


def test_absolute_paths_get_the_app(client, site):
    secret = site.parent / "secret.txt"
    assert client.get("/" + quote(str(secret), safe="")).text == "INDEX"
