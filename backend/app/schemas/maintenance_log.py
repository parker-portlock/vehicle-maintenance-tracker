from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.maintenance_task import TaskOut


class LogPartRef(BaseModel):
    """Reference to an inventory part used by a log.

    ``id`` is the inventory part's id; ``quantity`` is the exact amount used.
    """

    id: UUID
    quantity: int | None = Field(default=None, ge=0)


class LogPartOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    brand: str
    name: str
    category: str
    quantity: int | None


class LogCreate(BaseModel):
    # The tasks performed in this log (one or more, e.g. an oil change and a
    # tire rotation at the same visit).
    task_ids: list[UUID] = Field(default_factory=list)
    # Legacy single-task fields, kept for backwards compatibility: ``task_id``
    # is merged into ``task_ids`` and ``task_name`` still auto-creates a task.
    task_id: UUID | None = None
    task_name: str | None = None
    mileage: int = Field(ge=0)
    performed_on: date
    cost: Decimal | None = Field(default=None, ge=0)
    labor_cost: Decimal | None = Field(default=None, ge=0)
    notes: str | None = None
    parts_used: list[LogPartRef] | None = None


class LogUpdate(BaseModel):
    # Replace the log's full task set when provided (at least one required).
    task_ids: list[UUID] | None = None
    mileage: int | None = Field(default=None, ge=0)
    performed_on: date | None = None
    cost: Decimal | None = Field(default=None, ge=0)
    labor_cost: Decimal | None = Field(default=None, ge=0)
    notes: str | None = None
    parts_used: list[LogPartRef] | None = None


class LogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    vehicle_id: UUID
    tasks: list[TaskOut]
    # First task on the log (alphabetical); kept for clients that still read
    # the singular ``task`` field.
    task: TaskOut | None
    mileage: int
    performed_on: date
    cost: Decimal | None
    labor_cost: Decimal | None
    notes: str | None
    parts_used: list[LogPartOut]
    created_at: datetime