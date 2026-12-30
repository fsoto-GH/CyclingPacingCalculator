"""
Checks on a ride's snapshot, and whether a changed plan still fits its ride.

The frontend asks the same questions before it saves (src/realtime/ridePlan.ts).
Both are tested against frontend/src/realtime/ridePlan.cases.json.
"""
import json
import math
from datetime import datetime
from typing import Any, Optional

from fastapi import HTTPException

from pacing.api.config import settings

KM_PER_MILE = 1.609344
# A checkpoint is the same place if it moved no further than this, as when a
# route is replaced by a slightly different recording.
SAME_PLACE_KM = 1.0
# Slack for rounding when a plan is calculated again.
SAME_TIME_SEC = 60


def _invalid(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)


def _is_checkpoint(value: Any) -> bool:
    if not isinstance(value, dict) or not isinstance(value.get("kind"), str):
        return False
    distance = value.get("courseDistance")
    return (
        isinstance(distance, (int, float))
        and not isinstance(distance, bool)
        and math.isfinite(distance)
    )


def check_snapshot(snapshot: Any) -> None:
    if not isinstance(snapshot, dict):
        raise _invalid("Snapshot must be an object.")
    version = snapshot.get("schemaVersion")
    if type(version) is not int or version != 1:
        raise _invalid("Snapshot schemaVersion must be 1.")
    if snapshot.get("unitSystem") not in ("imperial", "metric"):
        raise _invalid("Snapshot unitSystem must be imperial or metric.")
    checkpoints = snapshot.get("checkpoints")
    if (
        not isinstance(checkpoints, list)
        or len(checkpoints) < 2
        or not all(_is_checkpoint(c) for c in checkpoints)
    ):
        raise _invalid(
            "Snapshot needs a list of at least 2 checkpoints, each with a kind "
            "and a courseDistance."
        )
    try:
        # NaN, Infinity and broken Unicode parse here but can't be stored.
        stored = json.dumps(
            snapshot, allow_nan=False, separators=(",", ":"), ensure_ascii=False
        ).encode("utf-8")
    except ValueError:
        raise _invalid("Snapshot is not valid JSON.")
    if len(stored) > settings.realtime_ride_max_snapshot_bytes:
        limit_mb = settings.realtime_ride_max_snapshot_bytes / 1_000_000
        raise HTTPException(
            status_code=413,  # Content Too Large
            detail=f"Ride is too large to save (limit {limit_mb:g} MB).",
        )


def place_of(snapshot: dict, idx: int) -> tuple[str, float]:
    """A checkpoint's kind and its distance along the course in km."""
    checkpoint = snapshot["checkpoints"][idx]
    per_unit = KM_PER_MILE if snapshot["unitSystem"] == "imperial" else 1.0
    return checkpoint["kind"], checkpoint["courseDistance"] * per_unit


def same_place(a: tuple[str, float], b: tuple[str, float]) -> bool:
    return a[0] == b[0] and abs(a[1] - b[1]) <= SAME_PLACE_KM


def _same_time(a: Any, b: Any) -> bool:
    if a is None or b is None:
        return a == b
    try:
        first, second = (
            datetime.fromisoformat(str(t).replace("Z", "+00:00")) for t in (a, b)
        )
        return abs((first - second).total_seconds()) <= SAME_TIME_SEC
    except (TypeError, ValueError):
        return a == b


def _stop_id(stop: Any) -> Any:
    """What makes it another stop. Its hours can be looked up again freely."""
    if not isinstance(stop, dict):
        return None
    return (stop.get("name") or "", stop.get("address") or "")


def ride_conflict(
    old: dict, new: dict, last_logged: Optional[int], finished: bool
) -> Optional[str]:
    """
    Why the ride's logged times wouldn't fit the changed plan, or None if they
    do. `last_logged` is the furthest checkpoint with a time.

    - "start": the start time changed, so this is another ride.
    - "places": a checkpoint up to the last one logged is gone or moved.
    - "finished": the ride is over, and its times or stops would change.
    """
    if last_logged is None and not finished:
        return None
    before, after = old["checkpoints"], new["checkpoints"]
    if not _same_time(before[0].get("plannedDeparture"), after[0].get("plannedDeparture")):
        return "start"
    end = len(before) - 1 if finished else last_logged
    if len(after) <= end or (finished and len(after) != len(before)):
        return "places"
    if not all(same_place(place_of(old, i), place_of(new, i)) for i in range(end + 1)):
        return "places"
    if finished:
        for a, b in zip(before, after):
            if not (
                _same_time(a.get("plannedArrival"), b.get("plannedArrival"))
                and _same_time(a.get("plannedDeparture"), b.get("plannedDeparture"))
                and _stop_id(a.get("stop")) == _stop_id(b.get("stop"))
                and _stop_id(a.get("intermediateStop"))
                == _stop_id(b.get("intermediateStop"))
            ):
                return "finished"
    return None
