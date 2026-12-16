"""
Stop types for the nearby-stop search, loaded from stop_categories.json.

Each stop type says which Google place types and which OSM tags find it, and
which of the two sources to prefer when Google is available. The frontend
keeps a copy of the same table (frontend/src/calculator/stopCategories.ts);
its tests compare the two.
"""
import json
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class StopCategory:
    key: str
    group: str
    source: str  # "google" or "osm": preferred source when Google is on
    google: tuple[str, ...]
    osm: tuple[tuple[str, str], ...]
    has_hours: bool
    requires_name: bool

    @property
    def uses_google(self) -> bool:
        """True when Google should answer for this stop type."""
        return self.source == "google" and bool(self.google)


def _load() -> tuple[list[StopCategory], list[str]]:
    data = json.loads(
        (Path(__file__).with_name("stop_categories.json")).read_text(encoding="utf-8")
    )
    categories = [
        StopCategory(
            key=c["key"],
            group=c["group"],
            source=c["source"],
            google=tuple(c["google"]),
            osm=tuple((k, v) for k, v in c["osm"]),
            has_hours=c["hasHours"],
            requires_name=c["requiresName"],
        )
        for c in data["categories"]
    ]
    return categories, list(data["defaults"])


STOP_CATEGORIES, DEFAULT_STOP_KEYS = _load()
CATEGORY_BY_KEY: dict[str, StopCategory] = {c.key: c for c in STOP_CATEGORIES}

# Names used for places that have none in OSM (water taps, toilets, …).
UNNAMED_LABELS: dict[str, str] = {
    "drinking_water": "Drinking water",
    "restroom": "Restroom",
    "rest_area": "Rest area",
    "repair_station": "Bike repair station",
}


def resolve_categories(keys: list[str] | None) -> list[StopCategory]:
    """
    Turn requested keys into stop types, in table order. Unknown keys are
    ignored; nothing valid (or nothing asked) means the default set.
    """
    wanted = set(keys or [])
    picked = [c for c in STOP_CATEGORIES if c.key in wanted]
    if picked:
        return picked
    defaults = set(DEFAULT_STOP_KEYS)
    return [c for c in STOP_CATEGORIES if c.key in defaults]


def google_types_for(categories: list[StopCategory]) -> list[str]:
    """Every Google type the stop types ask for, without repeats."""
    return list(dict.fromkeys(t for c in categories for t in c.google))


def label_google_place(
    primary_type: str | None,
    types: list[str],
    candidates: list[StopCategory],
) -> str:
    """
    The stop type a Google place belongs to, among `candidates`.

    A place's main type wins (a McDonald's is fast food when fast food is a
    candidate), then any of its other types in table order (the same
    McDonald's is a restaurant when only restaurants were asked for).
    """
    if primary_type:
        for c in candidates:
            if primary_type in c.google:
                return c.key
    type_set = set(types)
    for c in candidates:
        if type_set.intersection(c.google):
            return c.key
    return ""


def label_osm_element(tags: dict[str, str], candidates: list[StopCategory]) -> str:
    """The first stop type, in table order, whose OSM tags the element has."""
    for c in candidates:
        if any(tags.get(k) == v for k, v in c.osm):
            return c.key
    return ""


def build_overpass_query(
    lat: float,
    lon: float,
    radius_m: float,
    categories: list[StopCategory],
) -> str:
    """
    One Overpass query for the stop types: points, ways and relations
    (`nwr`), with a centre point for ways. Stop types that usually have a name
    are filtered on it; water, toilets and the like are not.
    """
    groups: dict[tuple[str, bool], list[str]] = {}
    for c in categories:
        for key, value in c.osm:
            groups.setdefault((key, c.requires_name), []).append(value)
    lines = []
    for (key, requires_name), values in groups.items():
        alternation = "|".join(dict.fromkeys(values))
        name_filter = '["name"]' if requires_name else ""
        lines.append(
            f'  nwr(around:{radius_m},{lat},{lon})["{key}"~"^({alternation})$"]{name_filter};'
        )
    return (
        "[out:json][timeout:15][maxsize:4194304];\n(\n"
        + "\n".join(lines)
        + "\n);\nout center tags;"
    )


# OSM ids are only unique per element kind; offset ways and relations so a
# node and a way with the same number don't collide in the frontend.
_OSM_ID_OFFSET = {"node": 0, "way": 2_000_000_000_000, "relation": 4_000_000_000_000}


def osm_result_id(element_type: str, element_id: int) -> int:
    return _OSM_ID_OFFSET.get(element_type, 0) + element_id
