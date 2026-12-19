"""
GET /v1/cycling/nearby_stops

Proxy for nearby-stop lookups. The requested stop types (stop_categories.json)
are split between two sources:
  - Google Places Nearby Search, for the stop types Google answers best, when
    the server has GOOGLE_API_KEY and the caller has enable_google_places;
  - Overpass (OpenStreetMap) for the rest, such as drinking water and bike
    repair stations, which Google doesn't list, and for everything otherwise.

When both are needed they run at the same time and the results are merged by
distance. Each result says which source it came from. Stop types whose source
failed are named in the X-Stop-Search-Unavailable response header.
"""
import asyncio
from typing import Optional

import httpx
import logging
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel

from pacing.api.auth.deps import CurrentUser, get_current_user, get_google_places_user
from pacing.api.config import settings
from pacing.api.routes.cycling.stop_categories import (
    STOP_CATEGORIES,
    UNNAMED_LABELS,
    StopCategory,
    build_overpass_query,
    google_types_for,
    label_google_place,
    label_osm_element,
    osm_result_id,
    resolve_categories,
)

router = APIRouter(prefix="/v1/cycling", tags=["cycling"])
logger = logging.getLogger(__name__)

OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]

# How long one source may take, mirrors included, before its stop types are
# reported as unavailable.
OVERPASS_TOTAL_TIMEOUT_S = 25

UNAVAILABLE_HEADER = "X-Stop-Search-Unavailable"

# overpass-api.de answers 406 to the default python-httpx user agent.
OVERPASS_HEADERS = {"User-Agent": "CyclingPacingCalculator/1.0 (nearby-stop search)"}

GOOGLE_PLACE_FIELDS = (
    "places.id,places.displayName,places.primaryType,places.primaryTypeDisplayName,"
    "places.location,places.formattedAddress,"
    "places.regularOpeningHours,places.currentOpeningHours,places.types"
)

# Text searches page: Google returns up to 20 a page and 60 in all. The token
# for the next page goes back in this header (the body stays a plain list);
# the follow-up must repeat the search exactly, adding only the token.
NEXT_PAGE_HEADER = "X-Next-Page-Token"
GOOGLE_PAGED_FIELDS = GOOGLE_PLACE_FIELDS + ",nextPageToken"

# Stop types Google can label, for searches not limited to stop types
# (text search, search along route).
GOOGLE_LABEL_CANDIDATES = [c for c in STOP_CATEGORIES if c.google]


class NearbyAmenity(BaseModel):
    id: int
    name: str
    amenity: str
    distance_m: float
    lat: float
    lon: float
    address: str
    street_line: str
    has_locality: bool
    hours: Optional[list] = None
    raw_hours: Optional[str] = None
    place_id: Optional[str] = None
    # "google" or "osm", for attribution.
    source: Optional[str] = None


def _parse_google_hours(opening_hours: dict) -> list[dict] | None:
    """
    Convert a Google Places regularOpeningHours object into the 7-element
    WeekHours list expected by the frontend (Mon=0 … Sun=6).
    Returns None when the data is absent or unparseable.
    """
    if not opening_hours:
        return None
    periods = opening_hours.get("periods")
    if not periods:
        return None
    # Google's sentinel for "always open 24/7": a single period whose open is
    # {day:0, hour:0, minute:0} with no close entry.  Expand it to all 7 days.
    if (
        len(periods) == 1
        and not periods[0].get("close")
        and periods[0].get("open", {}).get("day") == 0
        and periods[0].get("open", {}).get("hour") == 0
        and periods[0].get("open", {}).get("minute", 0) == 0
    ):
        return [
            {"mode": "24h", "opens": "00:00", "closes": "00:00"}
            for _ in range(7)
        ]
    # Google day: 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
    # Frontend:   Mon=0, Tue=1, Wed=2, Thu=3, Fri=4, Sat=5, Sun=6
    days: list[dict] = [
        {"mode": "closed", "opens": "00:00", "closes": "00:00"}
        for _ in range(7)
    ]
    for period in periods:
        open_info = period.get("open") or {}
        close_info = period.get("close")
        g_day = open_info.get("day")
        if g_day is None:
            continue
        our_idx = (g_day - 1) % 7  # 0(Sun)→6, 1(Mon)→0, …6(Sat)→5
        open_h = open_info.get("hour", 0)
        open_m = open_info.get("minute", 0)
        if not close_info:
            # No close period → open 24 h
            days[our_idx] = {"mode": "24h", "opens": "00:00", "closes": "00:00"}
        else:
            close_h = close_info.get("hour", 0)
            close_m = close_info.get("minute", 0)
            days[our_idx] = {
                "mode": "hours",
                "opens": f"{open_h:02d}:{open_m:02d}",
                "closes": f"{close_h:02d}:{close_m:02d}",
            }
    return days


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    import math
    R = 6_371_000
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (math.sin(d_lat / 2) ** 2
         + math.cos(math.radians(lat1))
         * math.cos(math.radians(lat2))
         * math.sin(d_lon / 2) ** 2)
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _osm_element_to_amenity(
    el: dict,
    lat: float,
    lon: float,
    candidates: list[StopCategory],
) -> Optional[NearbyAmenity]:
    tags = el.get("tags") or {}
    category = label_osm_element(tags, candidates)
    if not category:
        return None
    name = tags.get("name") or UNNAMED_LABELS.get(category, "")
    if not name:
        return None
    center = el.get("center") or {}
    # Centre only for a missing coordinate: 0 (equator, prime meridian) is a real one.
    el_lat = el.get("lat") if el.get("lat") is not None else center.get("lat")
    el_lon = el.get("lon") if el.get("lon") is not None else center.get("lon")
    if el_lat is None or el_lon is None:
        return None
    dist = _haversine_m(lat, lon, el_lat, el_lon)

    house = tags.get("addr:housenumber", "")
    street = tags.get("addr:street", "")
    street_line = f"{house} {street}".strip() if house and street else street
    has_locality = bool(tags.get("addr:city") or tags.get("addr:state"))

    addr_parts = []
    if street_line:
        addr_parts.append(street_line)
    if tags.get("addr:city"):
        addr_parts.append(tags["addr:city"])
    if tags.get("addr:state"):
        addr_parts.append(tags["addr:state"])

    return NearbyAmenity(
        id=osm_result_id(el.get("type", "node"), el["id"]),
        name=name,
        amenity=category,
        distance_m=round(dist),
        lat=el_lat,
        lon=el_lon,
        address=", ".join(addr_parts),
        street_line=street_line,
        has_locality=has_locality,
        raw_hours=tags.get("opening_hours"),
        source="osm",
    )


async def _query_overpass(
    lat: float,
    lon: float,
    radius_m: float,
    categories: list[StopCategory],
) -> list[NearbyAmenity]:
    query = build_overpass_query(lat, lon, radius_m, categories)

    last_err: Exception = Exception("All Overpass endpoints failed")
    async with httpx.AsyncClient(timeout=12, headers=OVERPASS_HEADERS) as client:
        for endpoint in OVERPASS_ENDPOINTS:
            try:
                resp = await client.post(endpoint, data={"data": query})
                resp.raise_for_status()
                data = resp.json()
                if isinstance(data.get("remark"), str) and "runtime error" in data["remark"]:
                    raise RuntimeError(f"Overpass OOM: {data['remark']}")
                results = [
                    r
                    for el in data.get("elements", [])
                    if (r := _osm_element_to_amenity(el, lat, lon, categories))
                ]
                results.sort(key=lambda x: x.distance_m)
                return results
            except Exception as exc:
                last_err = exc
    raise last_err


async def _query_overpass_bounded(
    lat: float,
    lon: float,
    radius_m: float,
    categories: list[StopCategory],
) -> list[NearbyAmenity]:
    """Overpass with an overall time limit across every mirror."""
    return await asyncio.wait_for(
        _query_overpass(lat, lon, radius_m, categories),
        timeout=OVERPASS_TOTAL_TIMEOUT_S,
    )


def _google_place_to_amenity(
    place: dict,
    lat: float,
    lon: float,
    candidates: list[StopCategory],
) -> NearbyAmenity:
    loc = place.get("location", {})
    p_lat = loc.get("latitude", lat)
    p_lon = loc.get("longitude", lon)
    dist = _haversine_m(lat, lon, p_lat, p_lon)
    name = (place.get("displayName") or {}).get("text", "")
    address = place.get("formattedAddress", "")
    amenity = label_google_place(
        place.get("primaryType"), place.get("types", []), candidates
    )
    place_id_str: str = place.get("id", "")
    fake_id = abs(hash(place_id_str)) % (10 ** 9)
    oh = place.get("regularOpeningHours") or place.get("currentOpeningHours")
    hours = _parse_google_hours(oh) if oh else None
    raw_descriptions: list[str] = (oh or {}).get("weekdayDescriptions", [])
    raw_hours = "; ".join(raw_descriptions) if raw_descriptions else None

    return NearbyAmenity(
        id=fake_id,
        name=name,
        amenity=amenity,
        distance_m=round(dist),
        lat=p_lat,
        lon=p_lon,
        address=address,
        street_line="",
        has_locality=bool(address),
        hours=hours,
        raw_hours=raw_hours,
        place_id=place_id_str or None,
        source="google",
    )


async def _google_post(
    url: str,
    body: dict,
    label: str,
    timeout: float = 10,
    field_mask: str = GOOGLE_PLACE_FIELDS,
) -> dict:
    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": settings.google_api_key or "",
        "X-Goog-FieldMask": field_mask,
    }
    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.post(url, json=body, headers=headers)
        try:
            resp.raise_for_status()
        except httpx.HTTPStatusError as exc:
            # Bubble up the provider response body so callers can diagnose
            # invalid type names / field masks / project config issues.
            raise RuntimeError(
                f"{label} HTTP {exc.response.status_code}: {exc.response.text}"
            )
        return resp.json()


async def _query_google_places(
    lat: float,
    lon: float,
    radius_m: float,
    categories: list[StopCategory],
) -> list[NearbyAmenity]:
    """
    Google Places Nearby Search (New) for the stop types, nearest first.

    A place matches when any of its types is asked for, so a McDonald's is
    found by "restaurant" as well as "fast food"; label_google_place then
    files it under the stop type the rider picked.
    """
    body = {
        "includedTypes": google_types_for(categories),
        "maxResultCount": 20,
        # Google's default is popularity, which drops close stops in favour of
        # busy ones further out.
        "rankPreference": "DISTANCE",
        "locationRestriction": {
            "circle": {
                "center": {"latitude": lat, "longitude": lon},
                "radius": float(radius_m),
            }
        },
    }
    data = await _google_post(
        "https://places.googleapis.com/v1/places:searchNearby", body, "Google Places"
    )
    results = [
        _google_place_to_amenity(place, lat, lon, categories)
        for place in data.get("places", [])
    ]
    results.sort(key=lambda x: x.distance_m)
    return results


async def _search_stops(
    lat: float,
    lon: float,
    radius_m: float,
    categories: list[StopCategory],
    use_google: bool,
) -> tuple[list[NearbyAmenity], list[str]]:
    """
    Search each stop type in its preferred source and merge the results.

    Returns the results, nearest first, and the keys of the stop types that
    couldn't be searched. Google failing falls back to OpenStreetMap for its
    stop types.
    """
    google_cats = [c for c in categories if use_google and c.uses_google]
    osm_cats = [c for c in categories if c not in google_cats]

    async def nothing() -> list[NearbyAmenity]:
        return []

    google_res, osm_res = await asyncio.gather(
        _query_google_places(lat, lon, radius_m, google_cats) if google_cats else nothing(),
        _query_overpass_bounded(lat, lon, radius_m, osm_cats) if osm_cats else nothing(),
        return_exceptions=True,
    )

    results: list[NearbyAmenity] = []
    unavailable: list[str] = []
    errors: list[str] = []

    if isinstance(google_res, BaseException):
        logger.error("Google Places lookup failed; falling back to Overpass: %s", google_res)
        errors.append(f"Google error: {google_res}")
        try:
            results.extend(
                await _query_overpass_bounded(lat, lon, radius_m, google_cats)
            )
        except Exception as exc:
            errors.append(f"Overpass error: {exc}")
            unavailable.extend(c.key for c in google_cats)
    else:
        results.extend(google_res)

    if isinstance(osm_res, BaseException):
        logger.error("Overpass lookup failed: %s", osm_res)
        errors.append(f"Overpass error: {osm_res}")
        unavailable.extend(c.key for c in osm_cats)
    else:
        results.extend(osm_res)

    if len(unavailable) == len(categories):
        raise RuntimeError("; ".join(errors) or "Nearby-stops lookup failed")

    results.sort(key=lambda x: x.distance_m)
    return results, unavailable


@router.get("/nearby_stops", response_model=list[NearbyAmenity])
async def nearby_stops(
    response: Response,
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    radius_m: float = Query(1610, ge=50, le=50_000),
    amenity_filter: Optional[str] = Query(
        None,
        description="Comma-separated stop-type keys (stop_categories.json)",
    ),
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    Return nearby stops for the given coordinates.
    Uses Google Places for the stop types it serves best when GOOGLE_API_KEY
    is configured and the caller has enable_google_places = True, and
    OpenStreetMap for the rest.
    """
    keys = [k.strip() for k in amenity_filter.split(",")] if amenity_filter else None
    categories = resolve_categories(keys)
    use_google = bool(settings.google_api_key) and current_user.enable_google_places

    try:
        results, unavailable = await _search_stops(
            lat, lon, radius_m, categories, use_google
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Nearby-stops lookup failed: {exc}",
        )
    if unavailable:
        response.headers[UNAVAILABLE_HEADER] = ",".join(unavailable)
    return results


async def _query_google_places_text(
    query: str,
    lat: float,
    lon: float,
    radius_m: float,
    page_token: Optional[str] = None,
) -> tuple[list[NearbyAmenity], Optional[str]]:
    """
    Call Google Places Text Search (New) API — POST places:searchText.
    Returns one page of results and the token for the next page, if any.

    The radius is only a bias: Google can return strong matches outside it,
    and the frontend marks those. (Text search can only restrict to a
    rectangle, not a circle.)
    """
    body = {
        "textQuery": query,
        "locationBias": {
            "circle": {
                "center": {"latitude": lat, "longitude": lon},
                "radius": float(radius_m),
            }
        },
        "pageSize": 20,
    }
    if page_token:
        body["pageToken"] = page_token
    data = await _google_post(
        "https://places.googleapis.com/v1/places:searchText",
        body,
        "Google Places Text Search",
        field_mask=GOOGLE_PAGED_FIELDS,
    )
    results = [
        _google_place_to_amenity(place, lat, lon, GOOGLE_LABEL_CANDIDATES)
        for place in data.get("places", [])
    ]
    results.sort(key=lambda x: x.distance_m)
    return results, data.get("nextPageToken") or None


@router.get("/places_text_search", response_model=list[NearbyAmenity])
async def places_text_search(
    response: Response,
    query: str = Query(..., min_length=1, max_length=200),
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    radius_m: float = Query(1610, ge=50, le=50_000),
    page_token: Optional[str] = Query(None, min_length=1, max_length=2000),
    current_user: CurrentUser = Depends(get_google_places_user),
):
    """
    Full-text place search via Google Places (New) API — places:searchText.
    Requires enable_google_places = True on the caller's account. Pass the
    X-Next-Page-Token of a reply as page_token, with the same search, for
    the next page.
    """
    if not settings.google_api_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google Places is not configured on this server.",
        )
    try:
        results, next_token = await _query_google_places_text(
            query, lat, lon, radius_m, page_token
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Places text search failed: {exc}",
        )
    if next_token:
        response.headers[NEXT_PAGE_HEADER] = next_token
    return results


# ── Place details: "check for changes" on a saved stop ──────────────────────

PLACE_DETAILS_FIELDS = (
    "id,displayName,formattedAddress,location,"
    "regularOpeningHours,businessStatus"
)


class PlaceDetails(BaseModel):
    # "found", or "not_found" when Google no longer knows the place ID.
    status: str
    # Google can give a place a new ID; this is the one to keep.
    place_id: Optional[str] = None
    name: Optional[str] = None
    address: Optional[str] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    hours: Optional[list] = None
    raw_hours: Optional[str] = None
    # OPERATIONAL, CLOSED_TEMPORARILY or CLOSED_PERMANENTLY.
    business_status: Optional[str] = None


async def _get_place_details(place_id: str) -> PlaceDetails:
    """Google Place Details (New): GET places/{id}."""
    headers = {
        "X-Goog-Api-Key": settings.google_api_key or "",
        "X-Goog-FieldMask": PLACE_DETAILS_FIELDS,
    }
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get(
            f"https://places.googleapis.com/v1/places/{place_id}", headers=headers
        )
    # Obsolete IDs answer 404; IDs Google can no longer read answer 400.
    if resp.status_code in (400, 404):
        return PlaceDetails(status="not_found")
    try:
        resp.raise_for_status()
    except httpx.HTTPStatusError as exc:
        raise RuntimeError(
            f"Google Place Details HTTP {exc.response.status_code}: {exc.response.text}"
        )
    return _place_details_from_google(resp.json())


def _place_details_from_google(place: dict) -> PlaceDetails:
    loc = place.get("location") or {}
    oh = place.get("regularOpeningHours")
    raw = (oh or {}).get("weekdayDescriptions") or []
    return PlaceDetails(
        status="found",
        place_id=place.get("id") or None,
        name=(place.get("displayName") or {}).get("text") or None,
        address=place.get("formattedAddress") or None,
        lat=loc.get("latitude"),
        lon=loc.get("longitude"),
        hours=_parse_google_hours(oh) if oh else None,
        raw_hours="; ".join(raw) if raw else None,
        business_status=place.get("businessStatus") or None,
    )


@router.get("/place_details", response_model=PlaceDetails)
async def place_details(
    place_id: str = Query(..., min_length=10, max_length=300, pattern=r"^[A-Za-z0-9_-]+$"),
    current_user: CurrentUser = Depends(get_google_places_user),
):
    """
    Google's current details for a saved stop's place ID, so the rider can
    compare them with what they saved. Requires enable_google_places = True.
    """
    if not settings.google_api_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google Places is not configured on this server.",
        )
    try:
        return await _get_place_details(place_id)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Place details failed: {exc}",
        )
