"""Pydantic schemas for the coaching system."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from pydantic import BaseModel, EmailStr, Field, field_serializer, field_validator


# ---------------------------------------------------------------------------
# Coach profile
# ---------------------------------------------------------------------------

class CoachProfileCreate(BaseModel):
    bio: Optional[str] = Field(None, max_length=500)


class CoachProfileOut(BaseModel):
    id: str
    user_id: str
    bio: Optional[str]
    is_active: bool
    created_at: datetime

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Invitations
# ---------------------------------------------------------------------------

class InvitationCreate(BaseModel):
    trainee_email: EmailStr
    message: Optional[str] = Field(None, max_length=500)


class InvitationOut(BaseModel):
    id: str
    coach_id: str
    trainee_email: str
    trainee_id: Optional[str]
    status: str
    expires_at: datetime
    created_at: datetime
    responded_at: Optional[datetime]
    message: Optional[str]
    # Hydrated coach info (for trainee-facing views)
    coach_username: Optional[str] = None
    coach_email: Optional[str] = None
    # One-time invite token. Returned only in the create response so the coach
    # can share a working invitation link; only the hash is stored.
    token: Optional[str] = None

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Relationships
# ---------------------------------------------------------------------------

class RelationshipOut(BaseModel):
    id: str
    coach_id: str
    trainee_id: str
    status: str
    started_at: datetime
    ended_at: Optional[datetime]
    # Hydrated for trainee-facing views
    coach_username: Optional[str] = None

    model_config = {"from_attributes": True}


class AccessNoticeOut(BaseModel):
    id: str
    relationship_id: str
    kind: str
    actor_username: str
    message: str
    created_at: datetime

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Trainee list item (coach dashboard)
# ---------------------------------------------------------------------------

class TraineeListItem(BaseModel):
    relationship_id: str
    trainee_id: str
    username: str
    email: str
    started_at: datetime
    status: str


# ---------------------------------------------------------------------------
# Goals
# ---------------------------------------------------------------------------

class NotifyTraineeRequest(BaseModel):
    """Payload for a coach-initiated push notification to a trainee."""
    title: str = Field(..., max_length=100)
    body: str = Field(..., max_length=300)
    # preset tag so the trainee's SW can display the right icon
    tag: str = Field(default="coach-message", max_length=50)


class GoalCreate(BaseModel):
    goal_type: str = Field(..., pattern=r"^(calories|protein|carbs|fat|consistency|steps)$")
    target_value: float = Field(..., ge=0)
    unit: str = Field(default="kcal", max_length=20)
    note: Optional[str] = Field(None, max_length=500)

    @field_validator("target_value")
    @classmethod
    def positive(cls, v: float) -> float:
        if v < 0:
            raise ValueError("target_value must be non-negative")
        return v


class GoalOut(BaseModel):
    id: str
    relationship_id: str
    goal_type: str
    target_value: float
    unit: str
    status: str
    note: Optional[str]
    created_at: datetime
    responded_at: Optional[datetime]

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Trainee data view (read-only, returned to coach)
# ---------------------------------------------------------------------------

class TraineeSyncBuckets(BaseModel):
    """Subset of user_data buckets a coach is authorised to read."""
    tracker: Optional[str] = None
    history: Optional[str] = None
    meals: Optional[str] = None
    body: Optional[str] = None
    workouts: Optional[str] = None
    personal_plan: Optional[str] = None
    updated_at: Optional[datetime] = None


# ---------------------------------------------------------------------------
# Coach overview — every trainee at a glance
# ---------------------------------------------------------------------------

class TraineeOverviewItem(BaseModel):
    """One row of the coach's "today" overview.

    The synced blobs are returned trimmed (last week of history) so the coach
    screen can render today's numbers in a single request instead of one
    request per trainee.
    """
    relationship_id: str
    trainee_id: str
    username: str
    email: str
    tracker: Optional[str] = None
    recent_history: Optional[str] = None
    updated_at: Optional[datetime] = None
    goals: list[GoalOut] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Goal response notices (coach side)
# ---------------------------------------------------------------------------

class GoalNoticeOut(BaseModel):
    id: str
    relationship_id: str
    goal_id: Optional[str]
    kind: str
    trainee_username: str
    goal_type: str
    target_value: float
    unit: str
    created_at: datetime

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Coach-trainee chat
# ---------------------------------------------------------------------------

class MessageCreate(BaseModel):
    """Payload for sending one chat message."""
    body: str = Field(..., min_length=1, max_length=1000)

    @field_validator("body")
    @classmethod
    def not_blank(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("הודעה ריקה")
        return cleaned


def _iso_utc(value: datetime | None) -> str | None:
    """Serialize as UTC with an explicit offset.

    SQLite hands back naive datetimes (stored as UTC); without the offset the
    browser would read them as local time and show the wrong clock.
    """
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


class MessageOut(BaseModel):
    id: str
    relationship_id: str
    sender_user_id: str
    body: str
    created_at: datetime
    read_at: Optional[datetime] = None
    # True when the requesting user wrote this message.
    mine: bool = False

    model_config = {"from_attributes": True}

    @field_serializer("created_at", "read_at")
    def _serialize_utc(self, value: datetime | None) -> str | None:
        return _iso_utc(value)


class ChatThreadOut(BaseModel):
    """Unread summary for one conversation."""
    relationship_id: str
    counterpart_user_id: str
    counterpart_username: str
    counterpart_role: str  # "coach" | "trainee"
    unread: int = 0
    last_body: Optional[str] = None
    last_message_at: Optional[datetime] = None
    last_from_me: bool = False

    @field_serializer("last_message_at")
    def _serialize_utc(self, value: datetime | None) -> str | None:
        return _iso_utc(value)


class ChatUnreadOut(BaseModel):
    total: int = 0
    threads: list[ChatThreadOut] = Field(default_factory=list)
