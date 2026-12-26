"""
Realtime ride routes. Every route needs the enable_realtime_view flag and sees
only the caller's own rides; another user's ride is a 404.
  GET    /v1/cycling/realtime_rides                      → list rides (no snapshots)
  POST   /v1/cycling/realtime_rides                      → start a ride from a snapshot
  GET    /v1/cycling/realtime_rides/{id}                 → snapshot and check-ins
  PATCH  /v1/cycling/realtime_rides/{id}                 → rename, finish, reopen
  DELETE /v1/cycling/realtime_rides/{id}                 → delete ride and check-ins
  PUT    /v1/cycling/realtime_rides/{id}/checkins/{idx}  → set or clear a checkpoint's times
"""
import json
from datetime import datetime, timezone
from typing import Annotated, Any, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import AfterValidator, AwareDatetime, BaseModel, StringConstraints
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from pacing.api.auth.deps import CurrentUser, get_realtime_view_user
from pacing.api.config import settings
from pacing.api.database import get_db
from pacing.api.models.realtime_ride import RealtimeCheckin, RealtimeRide, as_utc
from pacing.api.routes.cycling.race_plan.router import payload_size

router = APIRouter(prefix="/v1/cycling/realtime_rides", tags=["realtime-rides"])


# ── DTOs ──────────────────────────────────────────────────────────────────────

def _to_utc(value: datetime) -> datetime:
    # SQLite drops the offset on storage, so convert before saving.
    try:
        return value.astimezone(timezone.utc)
    except OverflowError:
        raise ValueError("Time is out of range")


UtcDatetime = Annotated[AwareDatetime, AfterValidator(_to_utc)]

# Postgres text can't hold NUL characters.
_NO_NUL = r"^[^\x00]*$"
RideName = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=255, pattern=_NO_NUL
    ),
]
PlanId = Annotated[str, StringConstraints(max_length=36, pattern=_NO_NUL)]


class RideCreate(BaseModel):
    name: RideName
    source_plan_id: Optional[PlanId] = None
    # Checked in _check_snapshot, so an error doesn't echo the whole snapshot.
    snapshot: Any


class RideUpdate(BaseModel):
    name: Optional[RideName] = None
    finished: Optional[bool] = None


class CheckinUpdate(BaseModel):
    """Only the times present in the body change; null clears one."""

    at: UtcDatetime  # when the rider made the edit
    arrived_at: Optional[UtcDatetime] = None
    departed_at: Optional[UtcDatetime] = None


# ── Helpers ───────────────────────────────────────────────────────────────────

def _invalid(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)


def _check_snapshot(snapshot: Any) -> None:
    if not isinstance(snapshot, dict):
        raise _invalid("Snapshot must be an object.")
    version = snapshot.get("schemaVersion")
    if type(version) is not int or version != 1:
        raise _invalid("Snapshot schemaVersion must be 1.")
    checkpoints = snapshot.get("checkpoints")
    if (
        not isinstance(checkpoints, list)
        or len(checkpoints) < 2
        or not all(isinstance(c, dict) for c in checkpoints)
    ):
        raise _invalid("Snapshot needs a list of at least 2 checkpoints.")
    try:
        # NaN, Infinity and broken Unicode parse here but can't be stored.
        json.dumps(snapshot, allow_nan=False)
        size = payload_size(snapshot)
    except ValueError:
        raise _invalid("Snapshot is not valid JSON.")
    if size > settings.realtime_ride_max_snapshot_bytes:
        limit_mb = settings.realtime_ride_max_snapshot_bytes / 1_000_000
        raise HTTPException(
            status_code=413,  # Content Too Large
            detail=f"Ride is too large to save (limit {limit_mb:g} MB).",
        )


def _get_ride_or_404(
    ride_id: str, user: CurrentUser, db: Session, *, lock: bool = False
) -> RealtimeRide:
    """The user's ride, without its snapshot.

    `lock` holds the row until commit, so changes to one ride can't interleave
    with its deletion. SQLite ignores it.
    """
    query = db.query(RealtimeRide).filter(
        RealtimeRide.id == ride_id, RealtimeRide.user_id == user.id
    )
    if lock:
        query = query.with_for_update()
    ride = query.first()
    if not ride:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Ride not found",
        )
    return ride


# ── Routes ────────────────────────────────────────────────────────────────────

@router.get("", response_model=dict)
def list_rides(
    current_user: CurrentUser = Depends(get_realtime_view_user),
    db: Session = Depends(get_db),
):
    """Return the user's rides, unfinished before finished, newest first."""
    logged_count = (
        select(func.count())
        .where(
            RealtimeCheckin.ride_id == RealtimeRide.id,
            or_(
                RealtimeCheckin.arrived_at.is_not(None),
                RealtimeCheckin.departed_at.is_not(None),
            ),
        )
        .correlate(RealtimeRide)
        .scalar_subquery()
    )
    rows = (
        db.query(RealtimeRide, logged_count)
        .filter(RealtimeRide.user_id == current_user.id)
        .order_by(
            RealtimeRide.finished_at.is_not(None),
            RealtimeRide.created_at.desc(),
            RealtimeRide.id,
        )
        .all()
    )
    return {"items": [ride.to_summary_dict(count) for ride, count in rows]}


@router.post("", response_model=dict, status_code=status.HTTP_201_CREATED)
def create_ride(
    body: RideCreate,
    current_user: CurrentUser = Depends(get_realtime_view_user),
    db: Session = Depends(get_db),
):
    _check_snapshot(body.snapshot)
    now = datetime.now(timezone.utc)
    ride = RealtimeRide(
        user_id=current_user.id,
        source_plan_id=body.source_plan_id,
        name=body.name,
        snapshot=body.snapshot,
        checkpoint_count=len(body.snapshot["checkpoints"]),
        created_at=now,
        updated_at=now,
    )
    db.add(ride)
    db.flush()  # sets the id
    result = ride.to_dict()
    db.commit()
    return result


@router.get("/{ride_id}", response_model=dict)
def get_ride(
    ride_id: str,
    current_user: CurrentUser = Depends(get_realtime_view_user),
    db: Session = Depends(get_db),
):
    return _get_ride_or_404(ride_id, current_user, db).to_dict()


@router.patch("/{ride_id}", response_model=dict)
def update_ride(
    ride_id: str,
    body: RideUpdate,
    current_user: CurrentUser = Depends(get_realtime_view_user),
    db: Session = Depends(get_db),
):
    ride = _get_ride_or_404(ride_id, current_user, db, lock=True)
    if body.name is not None:
        ride.name = body.name
    if body.finished is False:
        ride.finished_at = None
    elif body.finished and ride.finished_at is None:
        # Finishing again keeps the first time.
        ride.finished_at = datetime.now(timezone.utc)
    db.flush()  # sets updated_at if anything changed
    result = ride.to_summary_dict(len(ride.logged_checkins))
    db.commit()
    return result


@router.delete("/{ride_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_ride(
    ride_id: str,
    current_user: CurrentUser = Depends(get_realtime_view_user),
    db: Session = Depends(get_db),
):
    db.delete(_get_ride_or_404(ride_id, current_user, db, lock=True))
    db.commit()


@router.put("/{ride_id}/checkins/{idx}", response_model=dict)
def put_checkin(
    ride_id: str,
    idx: int,
    body: CheckinUpdate,
    current_user: CurrentUser = Depends(get_realtime_view_user),
    db: Session = Depends(get_db),
):
    """Set or clear the times given in the body, unless a newer edit already
    did. Returns the check-in as it now stands. Safe to repeat."""
    ride = _get_ride_or_404(ride_id, current_user, db, lock=True)
    if not 0 <= idx < ride.checkpoint_count:
        raise _invalid(f"Checkpoint must be between 0 and {ride.checkpoint_count - 1}.")
    fields = [f for f in ("arrived", "departed") if f"{f}_at" in body.model_fields_set]
    if not fields:
        raise _invalid("Give an arrival or a departure time.")
    if idx == 0 and body.arrived_at is not None:
        raise _invalid("The start has only a departure time.")
    if idx == ride.checkpoint_count - 1 and body.departed_at is not None:
        raise _invalid("The finish has only an arrival time.")

    # Make sure there is a row before reading it. This write also takes
    # SQLite's write lock, which does the job the ride's row lock does on
    # Postgres: from here to the commit no other request can change the row.
    is_postgres = db.get_bind().dialect.name == "postgresql"
    insert = postgresql_insert if is_postgres else sqlite_insert
    db.execute(
        insert(RealtimeCheckin)
        .values(ride_id=ride.id, checkpoint_idx=idx)
        .on_conflict_do_nothing()
    )
    checkin = (
        db.query(RealtimeCheckin)
        .filter(
            RealtimeCheckin.ride_id == ride.id, RealtimeCheckin.checkpoint_idx == idx
        )
        .one()
    )

    now = datetime.now(timezone.utc)
    # A device with a fast clock mustn't lock out later edits.
    edited_at = min(body.at, now)
    for field in fields:
        # Compared here, not in SQL, where SQLite would compare text.
        last_edit = as_utc(getattr(checkin, f"{field}_edited_at"))
        if last_edit is not None and edited_at < last_edit:
            continue
        setattr(checkin, f"{field}_edited_at", edited_at)
        value = getattr(body, f"{field}_at")
        if value != as_utc(getattr(checkin, f"{field}_at")):
            setattr(checkin, f"{field}_at", value)
            checkin.updated_at = now
            ride.updated_at = now
    result = checkin.to_dict()
    db.commit()
    return result
