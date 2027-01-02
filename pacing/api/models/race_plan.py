import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import String, DateTime, Boolean, Text
from sqlalchemy.orm import Mapped, mapped_column
from typing import Optional

# Use Text with JSON serialization for SQLite compatibility;
# JSONB for Postgres is set via a type override in the column definition.
from sqlalchemy import JSON

from pacing.api.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class RacePlan(Base):
    __tablename__ = "race_plans"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid.uuid4())
    )
    user_id: Mapped[str] = mapped_column(String(36), index=True)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_public: Mapped[bool] = mapped_column(Boolean, default=False)
    # Kept at the top of the owner's list of plans.
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    # Deferred because it is large and most routes don't need it.
    payload: Mapped[Any] = mapped_column(JSON, nullable=False, deferred=True)
    # Made from the payload, for the list of plans (see race_plan/summary.py).
    # Null until made; write it whenever the payload is written.
    summary: Mapped[Optional[dict]] = mapped_column(
        JSON(none_as_null=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )

    def to_dict(self) -> dict:
        """Everything but the payload and what only the owner's list shows."""
        return {
            "id": self.id,
            "user_id": self.user_id,
            "name": self.name,
            "description": self.description,
            "is_public": self.is_public,
            "created_at": self.created_at.isoformat(),
            "updated_at": self.updated_at.isoformat(),
        }
