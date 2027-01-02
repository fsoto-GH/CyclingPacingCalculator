"""
The few facts about a plan that the list of plans shows, taken from its payload.

They are stored beside the payload so the list needn't load it, as
{"version", "data"}. Raise SUMMARY_VERSION when `summarize` changes: the list
then makes older ones again. A payload can be any JSON, so nothing here raises.
"""
import math
import re
from typing import Any, Optional

SUMMARY_VERSION = 1

# What JavaScript's parseFloat reads from the start of a string.
_NUMBER = re.compile(r"[\s\ufeff]*([+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)")


def _number(value: Any) -> float:
    """A distance field as the frontend reads it: 0 if it isn't a finite number."""
    if isinstance(value, str):
        match = _NUMBER.match(value)
        value = match.group(1) if match else 0
    elif isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0.0
    try:
        number = float(value)
    except OverflowError:  # an integer past the range of a float
        return 0.0
    return number if math.isfinite(number) else 0.0


def _dicts(value: Any) -> list[dict]:
    return [v for v in value if isinstance(v, dict)] if isinstance(value, list) else []


def _text(value: Any) -> Optional[str]:
    return value if isinstance(value, str) and value else None


def _route_id(value: Any) -> Optional[int]:
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _plan_end(splits: list[dict], target_distance: bool) -> float:
    """Where the last split ends. Keep the same as planEnd in
    frontend/src/calculator/quickSetup.ts."""
    cumulative = marker = 0.0
    for split in splits:
        distance = _number(split.get("distance"))
        if target_distance:
            cumulative += max(0.0, distance - marker)
            marker = distance or marker
        else:
            cumulative += max(0.0, distance)
    tenths = cumulative * 10
    if not math.isfinite(tenths):
        return 0.0
    # Math.round takes halves up; Python's round takes them to the even number.
    whole = math.floor(tenths)
    return (whole + 1 if tenths - whole >= 0.5 else whole) / 10


def summarize(payload: Any) -> Optional[dict]:
    """The summary the API returns, or None for a payload that isn't a plan."""
    if not isinstance(payload, dict):
        return None
    splits = [
        split
        for segment in _dicts(payload.get("segments"))
        for split in _dicts(segment.get("splits"))
    ]
    return {
        "start_time": _text(payload.get("start_time")),
        "timezone": _text(payload.get("timezone")),
        "unit_system": "metric" if payload.get("unitSystem") == "metric" else "imperial",
        "distance": _plan_end(splits, payload.get("mode") == "target_distance"),
        "split_count": len(splits),
        "gpx_file_name": _text(payload.get("gpxFileName")),
        "rwgps_route_id": _route_id(payload.get("rwgpsRouteId")),
    }


def to_store(payload: Any) -> dict:
    """What goes in the summary column. Never null, so that a payload with no
    summary isn't taken for one that has yet to be looked at."""
    return {"version": SUMMARY_VERSION, "data": summarize(payload)}


def is_current(stored: Any) -> bool:
    return isinstance(stored, dict) and stored.get("version") == SUMMARY_VERSION
