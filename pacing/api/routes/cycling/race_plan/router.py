"""
Race Plan CRUD routes:
  GET    /v1/cycling/race_plan        → list current user's plans, without payloads
  POST   /v1/cycling/race_plan        → create a plan
  GET    /v1/cycling/race_plan/{id}   → get a plan (owner or public)
  PUT    /v1/cycling/race_plan/{id}   → update a plan (owner only)
  DELETE /v1/cycling/race_plan/{id}   → delete a plan (owner only)
"""
import json
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import func, update
from sqlalchemy.orm import Session, selectinload, undefer
from starlette.types import ASGIApp, Receive, Scope, Send

from pacing.api.auth.deps import CurrentUser, get_current_user, get_optional_user
from pacing.api.config import settings
from pacing.api.database import get_db
from pacing.api.models.race_plan import RacePlan
from pacing.api.models.realtime_ride import RealtimeRide
from pacing.api.routes.cycling.race_plan import summary
from pacing.api.routes.cycling.ride_snapshot import (
    check_snapshot,
    place_of,
    ride_conflict,
    same_place,
)

router = APIRouter(prefix="/v1/cycling/race_plan", tags=["race-plan"])


# ── DTOs ──────────────────────────────────────────────────────────────────────

class RacePlanCreate(BaseModel):
    name: str
    description: Optional[str] = None
    is_public: bool = False
    payload: Any  # the serialized CoursePayload JSON


class RideChange(BaseModel):
    """What saving the plan does to its ride.

    - update: give the ride this snapshot. Refused if its logged times wouldn't
      fit (see ride_conflict).
    - erase: delete the ride, because the rider agreed to.
    - keep: leave it as it is, for a plan that can't be calculated right now.
    """

    id: str
    action: Literal["update", "erase", "keep"]
    snapshot: Optional[Any] = None


class RacePlanUpdate(BaseModel):
    """What is left out stays as it is. So does a null, except that a null
    description clears it."""

    name: Optional[str] = None
    description: Optional[str] = None
    is_public: Optional[bool] = None
    is_pinned: Optional[bool] = None
    payload: Optional[Any] = None
    # Needed with a payload when the plan has a ride.
    ride: Optional[RideChange] = None


# ── Helpers ───────────────────────────────────────────────────────────────────

def _get_plan_or_404(
    plan_id: str, db: Session, *, lock: bool = False, with_payload: bool = False
) -> RacePlan:
    """`lock` holds the row until commit, always before the ride's."""
    query = db.query(RacePlan).filter(RacePlan.id == plan_id)
    if with_payload:
        query = query.options(undefer(RacePlan.payload))
    plan = (query.with_for_update() if lock else query).first()
    if not plan:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Race plan not found",
        )
    return plan


def _too_large() -> HTTPException:
    limit_mb = settings.race_plan_max_payload_bytes / 1_000_000
    return HTTPException(
        status_code=413,  # Content Too Large
        detail=f"Race plan is too large to save (limit {limit_mb:g} MB).",
    )


class RacePlanBodyLimit:
    """ASGI middleware: refuse a race plan save whose body says it is too
    large, before the body is read.

    Name, description and JSON framing add a little to the payload, so the
    body may run to 10% over the payload limit. A body sent without a
    Content-Length is caught by `_check_payload_size` once parsed. Add it
    inside CORSMiddleware so the 413 still carries CORS headers.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] == "http"
            and scope["method"] in ("POST", "PUT")
            and scope["path"].startswith(router.prefix)
        ):
            limit = settings.race_plan_max_payload_bytes * 1.1
            for name, value in scope["headers"]:
                if name == b"content-length" and value.isdigit() and int(value) > limit:
                    exc = _too_large()
                    response = JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
                    await response(scope, receive, send)
                    return
        await self.app(scope, receive, send)


def payload_size(payload: Any) -> int:
    """The payload's size as compact UTF-8 JSON, as it is stored."""
    return len(
        json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    )


def _check_payload_size(payload: Any) -> None:
    if payload_size(payload) > settings.race_plan_max_payload_bytes:
        raise _too_large()


def _assert_owner(plan: RacePlan, user: CurrentUser) -> None:
    if plan.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to modify this race plan",
        )


def _list_item(plan: RacePlan, plan_summary: Optional[dict]) -> dict:
    """The plan as its owner's list shows it."""
    return {
        **plan.to_dict(),
        "is_pinned": plan.is_pinned,
        "summary": plan_summary,
    }


def _make_summaries(plan_ids: list[str], db: Session) -> dict[str, dict]:
    """Make and store the summaries of plans without a current one. The caller
    commits."""
    made = {}
    # One at a time, as a page of payloads may not fit in memory. In order, so
    # two lists at once can't deadlock.
    for plan_id in sorted(plan_ids):
        row = (
            db.query(RacePlan.payload, RacePlan.updated_at)
            .filter(RacePlan.id == plan_id)
            .first()
        )
        if not row:  # deleted just now
            continue
        payload, updated_at = row
        made[plan_id] = summary.to_store(payload)
        db.execute(
            update(RacePlan)
            # A save since the payload was read has stored a newer summary.
            .where(RacePlan.id == plan_id, RacePlan.updated_at == updated_at)
            # Set to itself, or onupdate would move it on.
            .values(summary=made[plan_id], updated_at=RacePlan.updated_at)
            .execution_options(synchronize_session=False)
        )
    return made


def _plan_ride(plan_id: str, db: Session, *, lock: bool = False) -> Optional[RealtimeRide]:
    """The plan's ride. `lock` holds it until commit, so no time can be logged
    between checking the logged times and changing the ride."""
    query = db.query(RealtimeRide).filter(RealtimeRide.plan_id == plan_id)
    return (query.with_for_update() if lock else query).first()


def _ride_refused(code: str, **extra: Any) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, detail={"code": code, **extra})


def _change_ride(ride: RealtimeRide, change: Optional[RideChange], db: Session) -> None:
    if change is None or change.id != ride.id:
        # An older page, or the ride was started or erased on another device.
        raise _ride_refused("ride_exists")
    if change.action == "erase":
        db.delete(ride)
        return
    if change.action == "keep":
        return
    check_snapshot(change.snapshot)
    if change.snapshot == ride.snapshot:
        return
    logged = [c.checkpoint_idx for c in ride.logged_checkins]
    reason = ride_conflict(
        ride.snapshot,
        change.snapshot,
        max(logged, default=None),
        ride.finished_at is not None,
    )
    if reason:
        raise _ride_refused("ride_conflict", reason=reason)
    old, new = ride.snapshot, change.snapshot
    count = len(new["checkpoints"])
    # The rest only record a clear, which keeps an older time that comes in late
    # from undoing it. One whose number is another place now has to go.
    for checkin in list(ride.checkins):
        idx = checkin.checkpoint_idx
        if idx not in logged and not (
            idx < count and same_place(place_of(old, idx), place_of(new, idx))
        ):
            ride.checkins.remove(checkin)
    ride.snapshot = new
    ride.checkpoint_count = count
    ride.revision += 1


# ── Routes ────────────────────────────────────────────────────────────────────

@router.get("", response_model=dict)
def list_race_plans(
    q: Optional[str] = None,
    page: int = 1,
    per_page: int = 20,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return paginated race plans owned by the current user, optionally filtered by name.

    They come with a summary instead of the payload."""
    query = db.query(RacePlan).filter(RacePlan.user_id == current_user.id)
    if q:
        query = query.filter(func.lower(RacePlan.name).contains(q.lower()))
    # Not query.count(), which selects every column, payload included.
    total = query.with_entities(func.count(RacePlan.id)).scalar()
    page = max(1, page)
    per_page = max(1, min(per_page, 100))
    items = (
        # By id too, or plans of the same time could trade places between pages.
        query.order_by(RacePlan.updated_at.desc(), RacePlan.id)
        .offset((page - 1) * per_page)
        .limit(per_page)
        .all()
    )
    rides = {
        ride.plan_id: ride
        for ride in db.query(RealtimeRide)
        .options(selectinload(RealtimeRide.checkins))
        .filter(RealtimeRide.plan_id.in_([p.id for p in items]))
    }

    def ride_of(plan: RacePlan) -> Optional[dict]:
        ride = rides.get(plan.id)
        return ride and ride.to_summary_dict(len(ride.logged_checkins))

    made = _make_summaries(
        [p.id for p in items if not summary.is_current(p.summary)], db
    )

    def summary_of(plan: RacePlan) -> Optional[dict]:
        stored = made.get(plan.id) or plan.summary
        # Neither is current if the plan was deleted just now.
        return stored["data"] if summary.is_current(stored) else None

    result = {
        "items": [
            {**_list_item(p, summary_of(p)), "ride": ride_of(p)} for p in items
        ],
        "total": total,
        "page": page,
        "per_page": per_page,
    }
    if made:
        db.commit()  # last, because it expires the plans
    return result


@router.post("", response_model=dict, status_code=status.HTTP_201_CREATED)
def create_race_plan(
    body: RacePlanCreate,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _check_payload_size(body.payload)
    plan = RacePlan(
        user_id=current_user.id,
        name=body.name,
        description=body.description,
        is_public=body.is_public,
        payload=body.payload,
        summary=summary.to_store(body.payload),
    )
    db.add(plan)
    db.commit()
    db.refresh(plan)
    return _list_item(plan, plan.summary["data"])


@router.get("/{plan_id}", response_model=dict)
def get_race_plan(
    plan_id: str,
    current_user: Optional[CurrentUser] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    plan = _get_plan_or_404(plan_id, db, with_payload=True)
    if not plan.is_public:
        if not current_user or current_user.id != plan.user_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This race plan is private",
            )
    return {**plan.to_dict(), "payload": plan.payload}


@router.put("/{plan_id}", response_model=dict)
def update_race_plan(
    plan_id: str,
    body: RacePlanUpdate,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Update a plan, and its Realtime ride with it: both are saved or neither.

    A new payload for a plan with a ride needs `ride`, or is a 409. Without the
    Realtime flag the rider can't see the ride, so it is left alone.

    Making a plan public or private, or pinning it, isn't an edit: updated_at
    stays."""
    if body.payload is not None:
        _check_payload_size(body.payload)
    plan = _get_plan_or_404(plan_id, db, lock=True)
    _assert_owner(plan, current_user)
    with_ride = body.payload is not None and current_user.enable_realtime_view
    ride = _plan_ride(plan_id, db, lock=True) if with_ride else None
    if ride:
        _change_ride(ride, body.ride, db)
    edits: dict[str, Any] = {}
    if body.name is not None:
        edits["name"] = body.name
    if "description" in body.model_fields_set:
        edits["description"] = body.description
    if body.payload is not None:
        edits["payload"] = body.payload
    elif body.name is not None and isinstance(plan.payload, dict):
        # Opening a plan takes its name from the payload.
        edits["payload"] = {**plan.payload, "name": body.name}
    edited = any(getattr(plan, field) != value for field, value in edits.items())
    for field, value in edits.items():
        setattr(plan, field, value)
    if "payload" in edits or not summary.is_current(plan.summary):
        plan.summary = summary.to_store(plan.payload)
    if body.is_public is not None:
        plan.is_public = body.is_public
    if body.is_pinned is not None:
        plan.is_pinned = body.is_pinned
    if not edited:
        plan.updated_at = RacePlan.updated_at  # itself, or onupdate would move it on
    db.commit()
    db.refresh(plan)
    ride = _plan_ride(plan_id, db) if with_ride else None
    return {**_list_item(plan, plan.summary["data"]), "ride": ride and ride.to_dict()}


@router.delete("/{plan_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_race_plan(
    plan_id: str,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Delete a plan, and its Realtime ride with it."""
    plan = _get_plan_or_404(plan_id, db, lock=True)
    _assert_owner(plan, current_user)
    # Postgres would cascade, but SQLite doesn't enforce foreign keys.
    ride = _plan_ride(plan_id, db, lock=True)
    if ride:
        db.delete(ride)
        db.flush()
    db.delete(plan)
    db.commit()
