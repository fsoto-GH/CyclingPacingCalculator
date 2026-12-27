"""
Realtime ride routes. Every route needs the enable_realtime_view flag and sees
only the caller's own rides; another user's ride is a 404.
  GET    /v1/cycling/realtime_rides                      → list rides (no snapshots)
  POST   /v1/cycling/realtime_rides                      → start a plan's ride
  GET    /v1/cycling/realtime_rides/{id}                 → snapshot and check-ins
  PATCH  /v1/cycling/realtime_rides/{id}                 → finish, reopen
  DELETE /v1/cycling/realtime_rides/{id}                 → delete ride and check-ins
  PUT    /v1/cycling/realtime_rides/{id}/checkins/{idx}  → set or clear a checkpoint's times
A plan that has a ride is saved together with it: see race_plan/router.py.
"""
from datetime import datetime, timezone
from typing import Annotated, Any, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import AfterValidator, AwareDatetime, BaseModel, Field, StringConstraints
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from pacing.api.auth.deps import CurrentUser, get_realtime_view_user
from pacing.api.database import get_db
from pacing.api.models.race_plan import RacePlan
from pacing.api.models.realtime_ride import RealtimeCheckin, RealtimeRide, as_utc
from pacing.api.routes.cycling.ride_snapshot import check_snapshot, place_of, same_place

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
PlanId = Annotated[str, StringConstraints(max_length=36, pattern=_NO_NUL)]


class RideCreate(BaseModel):
    plan_id: PlanId
    # Checked in check_snapshot, so an error doesn't echo the whole snapshot.
    snapshot: Any


class RideUpdate(BaseModel):
    finished: Optional[bool] = None


class Place(BaseModel):
    kind: str
    km: float = Field(allow_inf_nan=False)  # along the course


class CheckinUpdate(BaseModel):
    """Only the times present in the body change; null clears one."""

    # The ride's revision that the checkpoint number is from, and the place the
    # rider meant. The number may mean another place in a later revision.
    revision: int
    place: Place
    at: UtcDatetime  # when the rider made the edit
    arrived_at: Optional[UtcDatetime] = None
    departed_at: Optional[UtcDatetime] = None


# ── Helpers ───────────────────────────────────────────────────────────────────

def _invalid(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)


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
        .options(joinedload(RealtimeRide.plan))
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
    """Start the plan's ride. A plan has one at most, so this is a 409 if it
    has one already."""
    check_snapshot(body.snapshot)
    # Locked, so the plan can't be changed or deleted meanwhile.
    plan = (
        db.query(RacePlan)
        .filter(RacePlan.id == body.plan_id, RacePlan.user_id == current_user.id)
        .with_for_update()
        .first()
    )
    if not plan:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Race plan not found")
    now = datetime.now(timezone.utc)
    ride = RealtimeRide(
        user_id=current_user.id,
        plan=plan,
        snapshot=body.snapshot,
        checkpoint_count=len(body.snapshot["checkpoints"]),
        created_at=now,
        updated_at=now,
    )
    db.add(ride)
    try:
        db.flush()  # sets the id
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail={"code": "ride_exists"}
        )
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
    did. Returns the check-in as it now stands. Safe to repeat.

    A time for a place that this number no longer stands for is a 409
    ``ride_changed``, so it can't land on another checkpoint."""
    ride = _get_ride_or_404(ride_id, current_user, db, lock=True)
    last = ride.checkpoint_count - 1
    if body.revision != ride.revision and not (
        0 <= idx <= last
        and same_place(place_of(ride.snapshot, idx), (body.place.kind, body.place.km))
        # A place that has become the finish: its departure has to go, not the
        # arrival that comes with it.
        and not (idx == last and body.departed_at is not None)
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail={"code": "ride_changed", "revision": ride.revision},
        )
    if not 0 <= idx <= last:
        raise _invalid(f"Checkpoint must be between 0 and {last}.")
    fields = [f for f in ("arrived", "departed") if f"{f}_at" in body.model_fields_set]
    if not fields:
        raise _invalid("Give an arrival or a departure time.")
    if idx == 0 and body.arrived_at is not None:
        raise _invalid("The start has only a departure time.")
    if idx == last and body.departed_at is not None:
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
