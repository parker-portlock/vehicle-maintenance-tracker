from datetime import date
from uuid import UUID

from pydantic import BaseModel


class TaskDueOut(BaseModel):
    """Next-due information for one task on a vehicle.

    The reference point is the vehicle's latest log covering the task:
    the due date is that log's date plus the task's month interval, and
    the due mileage is that log's mileage plus the task's mile interval.
    """

    task_id: UUID
    task_name: str
    last_performed_on: date | None
    last_mileage: int | None
    interval_miles: int | None
    interval_months: int | None
    next_due_date: date | None
    next_due_mileage: int | None
    # True when the due date is already past, or the current mileage has
    # reached (or passed) the due mileage
    overdue: bool


class VehicleNextDueOut(BaseModel):
    """A vehicle's next maintenance due, the earliest across its tasks.

    ``next_due_task`` names the task the vehicle-level fields point to, so
    the headline always describes one concrete due item.
    """

    vehicle_id: UUID
    vehicle_name: str
    # Due date of the chosen task (None when no task has a month interval)
    next_due_date: date | None
    next_due_task: str | None
    # Due mileage of the chosen task (None when no task has a mile interval)
    next_due_mileage: int | None
    # Latest logged mileage (None when the vehicle has no logs)
    current_mileage: int | None
    overdue: bool
    # Whole days until next_due_date (negative when overdue); None when there
    # is no due date
    days_until_due: int | None
    # Per-task detail for all tasks with an interval
    tasks: list[TaskDueOut]
