"""Stop types, labelling, the Overpass query and merging the two sources."""
import asyncio

import pytest

from pacing.api.routes.cycling import nearby_stops as ns
from pacing.api.routes.cycling import stop_categories as sc


def cats(*keys: str) -> list[sc.StopCategory]:
    return [sc.CATEGORY_BY_KEY[k] for k in keys]


def amenity(key: str, dist: float, source: str) -> ns.NearbyAmenity:
    return ns.NearbyAmenity(
        id=int(dist), name=key, amenity=key, distance_m=dist, lat=0, lon=0,
        address="", street_line="", has_locality=False, source=source,
    )


# ── The table ────────────────────────────────────────────────────────────────

def test_defaults_are_the_original_nine_stop_types():
    assert sorted(sc.DEFAULT_STOP_KEYS) == sorted([
        "cafe", "convenience", "fast_food", "food_court", "fuel",
        "supermarket", "ice_cream", "pharmacy", "restaurant",
    ])
    assert all(k in sc.CATEGORY_BY_KEY for k in sc.DEFAULT_STOP_KEYS)


def test_every_stop_type_can_be_found_somewhere():
    for c in sc.STOP_CATEGORIES:
        assert c.osm, c.key
        assert c.source in ("google", "osm"), c.key
        assert c.group in ("food", "rest", "bike", "overnight"), c.key


def test_stop_types_google_lacks_come_from_osm():
    for key in ("drinking_water", "repair_station"):
        assert not sc.CATEGORY_BY_KEY[key].uses_google


def test_resolve_keeps_table_order_and_ignores_unknown_keys():
    picked = sc.resolve_categories(["restaurant", "nope", "fuel"])
    assert [c.key for c in picked] == ["fuel", "restaurant"]


def test_resolve_falls_back_to_defaults():
    assert {c.key for c in sc.resolve_categories([])} == set(sc.DEFAULT_STOP_KEYS)
    assert {c.key for c in sc.resolve_categories(["nope"])} == set(sc.DEFAULT_STOP_KEYS)


# ── Labelling ────────────────────────────────────────────────────────────────

def test_main_type_wins_when_its_stop_type_was_picked():
    label = sc.label_google_place(
        "fast_food_restaurant", ["fast_food_restaurant", "restaurant"],
        cats("fast_food", "restaurant"),
    )
    assert label == "fast_food"


def test_other_types_label_a_place_when_its_main_type_was_not_picked():
    label = sc.label_google_place(
        "fast_food_restaurant", ["fast_food_restaurant", "restaurant"],
        cats("restaurant"),
    )
    assert label == "restaurant"


def test_gas_station_with_a_store_files_under_fuel():
    label = sc.label_google_place(
        "convenience_store", ["convenience_store", "gas_station"],
        cats("fuel"),
    )
    assert label == "fuel"


def test_unmatched_google_place_has_no_label():
    assert sc.label_google_place("bank", ["bank"], cats("fuel")) == ""


def test_osm_labels_follow_the_tags():
    assert sc.label_osm_element({"shop": "supermarket"}, cats("supermarket")) == "supermarket"
    assert sc.label_osm_element({"shop": "chemist"}, cats("pharmacy")) == "pharmacy"
    assert sc.label_osm_element({"amenity": "toilets"}, cats("fuel")) == ""


# ── Overpass ─────────────────────────────────────────────────────────────────

def test_overpass_query_uses_shop_tags_and_areas():
    query = sc.build_overpass_query(1.5, 2.5, 800.0, cats("fuel", "supermarket", "convenience"))
    assert 'nwr(around:800.0,1.5,2.5)["amenity"~"^(fuel)$"]["name"];' in query
    assert '["shop"~"^(supermarket|convenience)$"]["name"];' in query
    assert "out center tags;" in query


def test_overpass_query_does_not_require_names_for_water():
    query = sc.build_overpass_query(1.0, 2.0, 500.0, cats("drinking_water"))
    assert '["amenity"~"^(drinking_water)$"];' in query
    assert '"name"' not in query


def test_unnamed_water_gets_a_readable_name_and_way_centres_are_used():
    el = {"type": "way", "id": 7, "center": {"lat": 1.0, "lon": 2.0},
          "tags": {"amenity": "drinking_water"}}
    result = ns._osm_element_to_amenity(el, 1.0, 2.0, cats("drinking_water"))
    assert result is not None
    assert result.name == "Drinking water"
    assert result.source == "osm"
    assert result.id == sc.osm_result_id("way", 7) != 7


@pytest.mark.parametrize("lat, lon", [(0.0, 2.0), (1.0, 0.0), (0.0, 0.0)])
def test_nodes_on_the_equator_or_prime_meridian_are_kept(lat, lon):
    el = {"type": "node", "id": 3, "lat": lat, "lon": lon,
          "tags": {"amenity": "drinking_water"}}
    result = ns._osm_element_to_amenity(el, lat, lon, cats("drinking_water"))
    assert result is not None
    assert (result.lat, result.lon) == (lat, lon)


def test_named_stop_types_still_need_a_name():
    el = {"type": "node", "id": 1, "lat": 1.0, "lon": 2.0, "tags": {"amenity": "fuel"}}
    assert ns._osm_element_to_amenity(el, 1.0, 2.0, cats("fuel")) is None


# ── Merging Google and OSM ───────────────────────────────────────────────────

@pytest.fixture
def sources(monkeypatch):
    """Fake both sources; record which stop types each was asked for."""
    calls: dict[str, list[list[str]]] = {"google": [], "osm": []}
    behaviour = {"google": "ok", "osm": "ok"}

    async def fake_google(lat, lon, radius, categories):
        calls["google"].append([c.key for c in categories])
        if behaviour["google"] == "fail":
            raise RuntimeError("google down")
        return [amenity(c.key, 300, "google") for c in categories]

    async def fake_osm(lat, lon, radius, categories):
        calls["osm"].append([c.key for c in categories])
        if behaviour["osm"] == "fail":
            raise RuntimeError("overpass busy")
        return [amenity(c.key, 100, "osm") for c in categories]

    monkeypatch.setattr(ns, "_query_google_places", fake_google)
    monkeypatch.setattr(ns, "_query_overpass_bounded", fake_osm)
    return calls, behaviour


def search(categories, use_google=True):
    return asyncio.run(ns._search_stops(1.0, 2.0, 800.0, categories, use_google))


def test_each_stop_type_goes_to_its_preferred_source(sources):
    calls, _ = sources
    results, unavailable = search(cats("fuel", "drinking_water"))
    assert calls == {"google": [["fuel"]], "osm": [["drinking_water"]]}
    assert [r.amenity for r in results] == ["drinking_water", "fuel"]  # nearest first
    assert unavailable == []


def test_without_google_everything_comes_from_osm(sources):
    calls, _ = sources
    search(cats("fuel", "drinking_water"), use_google=False)
    assert calls == {"google": [], "osm": [["fuel", "drinking_water"]]}


def test_google_failure_falls_back_to_osm_for_its_stop_types(sources):
    calls, behaviour = sources
    behaviour["google"] = "fail"
    results, unavailable = search(cats("fuel", "drinking_water"))
    assert calls["osm"] == [["drinking_water"], ["fuel"]]
    assert {r.amenity for r in results} == {"fuel", "drinking_water"}
    assert unavailable == []


def test_osm_failure_reports_its_stop_types_and_keeps_google_results(sources):
    _, behaviour = sources
    behaviour["osm"] = "fail"
    results, unavailable = search(cats("fuel", "drinking_water"))
    assert [r.amenity for r in results] == ["fuel"]
    assert unavailable == ["drinking_water"]


def test_everything_failing_is_an_error(sources):
    _, behaviour = sources
    behaviour["google"] = behaviour["osm"] = "fail"
    with pytest.raises(RuntimeError):
        search(cats("fuel", "drinking_water"))


def test_google_request_ranks_by_distance(monkeypatch):
    sent = {}

    async def fake_post(url, body, label, timeout=10):
        sent.update(body)
        return {"places": [{
            "id": "abc", "displayName": {"text": "McD"},
            "primaryType": "fast_food_restaurant",
            "types": ["fast_food_restaurant", "restaurant"],
            "location": {"latitude": 1.0, "longitude": 2.0},
        }]}

    monkeypatch.setattr(ns, "_google_post", fake_post)
    results = asyncio.run(ns._query_google_places(1.0, 2.0, 800.0, cats("fast_food", "restaurant")))
    assert sent["rankPreference"] == "DISTANCE"
    assert sent["includedTypes"] == ["fast_food_restaurant", "restaurant"]
    assert results[0].amenity == "fast_food"
    assert results[0].source == "google"


# ── The endpoint ─────────────────────────────────────────────────────────────

def test_endpoint_names_unavailable_stop_types_in_a_header(sources, monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from pacing.api.auth.deps import CurrentUser, get_current_user

    _, behaviour = sources
    behaviour["osm"] = "fail"
    monkeypatch.setattr(ns.settings, "google_api_key", "test-key")

    app = FastAPI()
    app.include_router(ns.router)
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id="u1", email="rider@example.com", name="Rider"
    )
    resp = TestClient(app).get(
        "/v1/cycling/nearby_stops",
        params={"lat": 1, "lon": 2, "radius_m": 800, "amenity_filter": "fuel,drinking_water"},
    )
    assert resp.status_code == 200
    assert [r["amenity"] for r in resp.json()] == ["fuel"]
    assert resp.headers[ns.UNAVAILABLE_HEADER] == "drinking_water"


# ── Place details ────────────────────────────────────────────────────────────

class _FakeResp:
    def __init__(self, status_code: int, body: dict | None = None):
        self.status_code = status_code
        self._body = body or {}
        self.text = "err"

    def json(self):
        return self._body

    def raise_for_status(self):
        if self.status_code >= 400:
            import httpx
            raise httpx.HTTPStatusError("bad", request=None, response=self)


@pytest.fixture
def google_get(monkeypatch):
    """Fake httpx GET to Google; set reply[0] to the response to give."""
    sent: dict = {}
    reply: list = [_FakeResp(200, {})]

    class FakeClient:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def get(self, url, headers=None):
            sent["url"] = url
            sent["headers"] = headers
            return reply[0]

    monkeypatch.setattr(ns.httpx, "AsyncClient", FakeClient)
    monkeypatch.setattr(ns.settings, "google_api_key", "test-key")
    return sent, reply


def _details_client(places: bool = True):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from pacing.api.auth.deps import CurrentUser, get_current_user

    app = FastAPI()
    app.include_router(ns.router)
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id="u1", email="rider@example.com", name="Rider", enable_google_places=places
    )
    return TestClient(app)


def test_place_details_returns_current_name_hours_and_status(google_get):
    sent, reply = google_get
    reply[0] = _FakeResp(200, {
        "id": "ChIJnew_id_123",
        "displayName": {"text": "Shell Express"},
        "formattedAddress": "1 Main St, St Ignace, MI",
        "location": {"latitude": 45.87, "longitude": -84.73},
        "businessStatus": "CLOSED_TEMPORARILY",
        "regularOpeningHours": {
            "periods": [{"open": {"day": 0, "hour": 0, "minute": 0}}],
            "weekdayDescriptions": ["Monday: Open 24 hours"],
        },
    })
    resp = _details_client().get("/v1/cycling/place_details", params={"place_id": "ChIJold_id_123"})
    assert resp.status_code == 200
    body = resp.json()
    assert sent["url"].endswith("/places/ChIJold_id_123")
    assert "businessStatus" in sent["headers"]["X-Goog-FieldMask"]
    assert body["status"] == "found"
    assert body["place_id"] == "ChIJnew_id_123"
    assert body["name"] == "Shell Express"
    assert body["business_status"] == "CLOSED_TEMPORARILY"
    assert body["hours"][0]["mode"] == "24h" and len(body["hours"]) == 7


def test_place_details_without_hours(google_get):
    _, reply = google_get
    reply[0] = _FakeResp(200, {"id": "ChIJabc_12345", "displayName": {"text": "Park"}})
    body = _details_client().get("/v1/cycling/place_details", params={"place_id": "ChIJabc_12345"}).json()
    assert body["status"] == "found" and body["hours"] is None and body["raw_hours"] is None


@pytest.mark.parametrize("code", [400, 404])
def test_place_details_reports_a_place_google_no_longer_knows(google_get, code):
    _, reply = google_get
    reply[0] = _FakeResp(code)
    body = _details_client().get("/v1/cycling/place_details", params={"place_id": "ChIJgone_1234"}).json()
    assert body == {**body, "status": "not_found", "name": None}


def test_place_details_other_google_errors_are_502(google_get):
    _, reply = google_get
    reply[0] = _FakeResp(500)
    resp = _details_client().get("/v1/cycling/place_details", params={"place_id": "ChIJabc_12345"})
    assert resp.status_code == 502


def test_place_details_rejects_odd_ids_and_users_without_places(google_get):
    assert _details_client().get("/v1/cycling/place_details", params={"place_id": "../../x/yyyyyyyy"}).status_code == 422
    assert _details_client(places=False).get("/v1/cycling/place_details", params={"place_id": "ChIJabc_12345"}).status_code == 403


# ── Text search pages ────────────────────────────────────────────────────────

def _place(pid: str, lat: float = 1.0) -> dict:
    return {
        "id": pid, "displayName": {"text": pid}, "types": [],
        "location": {"latitude": lat, "longitude": 2.0},
    }


def test_text_search_returns_the_next_page_token_in_a_header(monkeypatch):
    sent: list[dict] = []

    async def fake_post(url, body, label, timeout=10, field_mask=""):
        sent.append({"body": body, "mask": field_mask})
        if body.get("pageToken") == "tok1":
            return {"places": [_place("b")]}
        return {"places": [_place("a")], "nextPageToken": "tok1"}

    monkeypatch.setattr(ns, "_google_post", fake_post)
    # The endpoint checks for a key before searching (503 without one).
    monkeypatch.setattr(ns.settings, "google_api_key", "test-key")
    client = _details_client()
    params = {"query": "cafe", "lat": 1, "lon": 2, "radius_m": 800}

    first = client.get("/v1/cycling/places_text_search", params=params)
    assert first.status_code == 200
    assert [r["name"] for r in first.json()] == ["a"]
    assert first.headers[ns.NEXT_PAGE_HEADER] == "tok1"
    assert "nextPageToken" in sent[0]["mask"]
    assert "pageToken" not in sent[0]["body"]

    second = client.get(
        "/v1/cycling/places_text_search", params={**params, "page_token": "tok1"}
    )
    assert [r["name"] for r in second.json()] == ["b"]
    assert ns.NEXT_PAGE_HEADER not in second.headers
    # The follow-up repeats the search and adds only the token.
    assert {k: v for k, v in sent[1]["body"].items() if k != "pageToken"} == sent[0]["body"]
    assert sent[1]["body"]["pageToken"] == "tok1"


def test_along_route_passes_the_page_token_and_returns_the_next(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from pacing.api.auth.deps import CurrentUser, get_current_user
    from pacing.api.routes.cycling import search_along_route as sar

    sent: dict = {}

    class FakeClient:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, json=None, headers=None):
            sent["body"], sent["headers"] = json, headers
            return _FakeResp(200, {"places": [_place("c")], "nextPageToken": "tok2"})

    monkeypatch.setattr(sar.httpx, "AsyncClient", FakeClient)
    monkeypatch.setattr(sar.settings, "google_api_key", "test-key")
    app = FastAPI()
    app.include_router(sar.router)
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id="u1", email="rider@example.com", name="Rider", enable_google_places=True
    )
    resp = TestClient(app).post(
        "/v1/cycling/places_search_along_route",
        json={"query": "cafe", "encoded_polyline": "abc", "page_token": "tok1"},
    )
    assert resp.status_code == 200
    assert resp.headers[ns.NEXT_PAGE_HEADER] == "tok2"
    assert sent["body"]["pageToken"] == "tok1"
    assert "nextPageToken" in sent["headers"]["X-Goog-FieldMask"]
