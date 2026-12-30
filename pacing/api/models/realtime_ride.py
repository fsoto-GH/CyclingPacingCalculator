import uuid
from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from pacing.api.database import Base
from pacing.api.models.race_plan import RacePlan


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def as_utc(value: Optional[datetime]) -> Optional[datetime]:
    """Aware UTC time. SQLite hands back naive datetimes, stored as UTC."""
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _utc_iso(value: Optional[datetime]) -> Optional[str]:
    value = as_utc(value)
    return value.isoformat() if value else None


class RealtimeRide(Base):
    """
    The one ride of a plan: a copy of its checkpoints, and the times logged
    against them. Deleting the plan deletes it.

    The copy only changes when the plan is saved with a change the logged times
    still fit (see routes/cycling/ride_snapshot.py), which moves ``revision`` on.
    """

    __tablename__ = "realtime_rides"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid.uuid4())
    )
    user_id: Mapped[str] = mapped_column(String(36), index=True)
    plan_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("race_plans.id", ondelete="CASCADE"), unique=True
    )
    # Deferred because it is large and most routes don't need it.
    snapshot: Mapped[Any] = mapped_column(JSON, nullable=False, deferred=True)
    checkpoint_count: Mapped[int] = mapped_column(Integer)
    # Goes up each time the snapshot changes.
    revision: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )
    finished_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # The ORM cascade deletes check-ins on SQLite too, which doesn't enforce
    # foreign keys by default.
    checkins: Mapped[list["RealtimeCheckin"]] = relationship(
        cascade="all, delete-orphan", order_by="RealtimeCheckin.checkpoint_idx"
    )
    plan: Mapped["RacePlan"] = relationship()

    @property
    def logged_checkins(self) -> list["RealtimeCheckin"]:
        """Check-ins with a time; the rest only record that one was cleared."""
        return [c for c in self.checkins if c.arrived_at or c.departed_at]

    def to_summary_dict(self, logged_count: int) -> dict:
        return {
            "id": self.id,
            "name": self.plan.name,
            "plan_id": self.plan_id,
            "checkpoint_count": self.checkpoint_count,
            "revision": self.revision,
            "logged_count": logged_count,
            "created_at": _utc_iso(self.created_at),
            "updated_at": _utc_iso(self.updated_at),
            "finished_at": _utc_iso(self.finished_at),
        }

    def to_dict(self) -> dict:
        return {
            **self.to_summary_dict(len(self.logged_checkins)),
            "snapshot": self.snapshot,
            "checkins": [c.to_dict() for c in self.logged_checkins],
        }


class RealtimeCheckin(Base):
    """
    Times logged at one checkpoint.

    Arrival and departure are separate values, each won by the last edit, so
    each keeps the time the rider edited it. A row with neither time stays as a
    record of the clear: without it, a late request could bring the time back.
    """

    __tablename__ = "realtime_checkins"

    ride_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("realtime_rides.id", ondelete="CASCADE"),
        primary_key=True,
    )
    checkpoint_idx: Mapped[int] = mapped_column(
        Integer, primary_key=True, autoincrement=False
    )
    arrived_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    departed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    arrived_edited_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    departed_edited_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # When a time last changed; an edit that sets the same time doesn't count.
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow
    )

    def to_dict(self) -> dict:
        return {
            "checkpoint_idx": self.checkpoint_idx,
            "arrived_at": _utc_iso(self.arrived_at),
            "departed_at": _utc_iso(self.departed_at),
            "updated_at": _utc_iso(self.updated_at),
        }
