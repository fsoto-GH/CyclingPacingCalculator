"""
POST /v1/cycling/places_search_along_route

Search for places along a cycling route using the Google Places (New) API.
The request supplies a Google Encoded Polyline representing the split route;
the response contains places biased to that route via searchAlongRouteParameters.

Requires enable_google_places = True on the caller's account.
"""
import logging
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field

from pacing.api.auth.deps import CurrentUser, get_google_places_user
from pacing.api.config import settings
from pacing.api.routes.cycling.nearby_stops import (
    GOOGLE_LABEL_CANDIDATES,
    GOOGLE_PAGED_FIELDS,
    NEXT_PAGE_HEADER,
    NearbyAmenity,
    _parse_google_hours,
)
from pacing.api.routes.cycling.stop_categories import label_google_place

router = APIRouter(prefix="/v1/cycling", tags=["cycling"])
logger = logging.getLogger(__name__)


class SearchAlongRouteRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=200)
    encoded_polyline: str = Field(..., min_length=1, max_length=32_000)
    origin_lat: Optional[float] = Field(None, ge=-90, le=90)
    origin_lon: Optional[float] = Field(None, ge=-180, le=180)
    # The X-Next-Page-Token of the previous reply; the rest must match it.
    page_token: Optional[str] = Field(None, min_length=1, max_length=2000)


async def _query_google_places_along_route(
    query: str,
    encoded_polyline: str,
    origin_lat: Optional[float] = None,
    origin_lon: Optional[float] = None,
    page_token: Optional[str] = None,
) -> tuple[list[NearbyAmenity], Optional[str]]:
    """
    Call Google Places Text Search (New) API with searchAlongRouteParameters.
    One call returns a page of places biased to the supplied encoded
    polyline, and the token for the next page if there is one.
    https://developers.google.com/maps/documentation/places/web-service/search-along-route
    """

    url = "https://places.googleapis.com/v1/places:searchText"
    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": settings.google_api_key or "",
        "X-Goog-FieldMask": GOOGLE_PAGED_FIELDS,
    }
    body: dict = {
        "textQuery": query,
        "searchAlongRouteParameters": {
            "polyline": {
                "encodedPolyline": encoded_polyline,
            }
        },
        "pageSize": 20,
    }
    if page_token:
        body["pageToken"] = page_token
    if origin_lat is not None and origin_lon is not None:
        logger.debug(
            "Using origin for searchAlongRouteParameters: %s, %s",
            origin_lat,
            origin_lon,
        )
        body["routingParameters"] = {
            "origin": {
                "latitude": origin_lat,
                "longitude": origin_lon,
            }
        }

    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.post(url, json=body, headers=headers)
        try:
            resp.raise_for_status()
        except httpx.HTTPStatusError as exc:
            raise RuntimeError(
                f"Google Places Search Along Route HTTP "
                f"{exc.response.status_code}: {exc.response.text}"
            )
        data = resp.json()

    results: list[NearbyAmenity] = []
    for place in data.get("places", []):
        loc = place.get("location", {})
        p_lat = loc.get("latitude", 0.0)
        p_lon = loc.get("longitude", 0.0)
        name = (place.get("displayName") or {}).get("text", "")
        address = place.get("formattedAddress", "")
        amenity = label_google_place(
            place.get("primaryType"), place.get("types", []), GOOGLE_LABEL_CANDIDATES
        )
        place_id_str: str = place.get("id", "")
        fake_id = abs(hash(place_id_str)) % (10**9)
        oh = place.get("regularOpeningHours")
        hours = _parse_google_hours(oh) if oh else None
        raw_descriptions: list[str] = (oh or {}).get("weekdayDescriptions", [])
        raw_hours = "; ".join(raw_descriptions) if raw_descriptions else None

        results.append(
            NearbyAmenity(
                id=fake_id,
                name=name,
                amenity=amenity,
                distance_m=0,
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
        )
    return results, data.get("nextPageToken") or None


@router.post("/places_search_along_route", response_model=list[NearbyAmenity])
async def places_search_along_route(
    body: SearchAlongRouteRequest,
    response: Response,
    current_user: CurrentUser = Depends(get_google_places_user),
):
    """
    Search for places along a cycling route using Google Places (New) API.

    Pass a Google Encoded Polyline representing the split route in the
    ``encoded_polyline`` field.  Results are biased to be near the route with
    minimal detour from origin to destination.  Google returns up to 20 results
    a page (60 in all); the X-Next-Page-Token header, sent back as
    ``page_token`` with the same search, gets the next page.

    Requires ``enable_google_places = True`` on the caller's account.
    """
    if not settings.google_api_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google Places is not configured on this server.",
        )
    try:
        results, next_token = await _query_google_places_along_route(
            body.query,
            body.encoded_polyline,
            origin_lat=body.origin_lat,
            origin_lon=body.origin_lon,
            page_token=body.page_token,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Places search along route failed: {exc}",
        )
    if next_token:
        response.headers[NEXT_PAGE_HEADER] = next_token
    return results
