"""Compute the next maintenance due from task intervals.

A task's interval (miles and/or months) defines when it is next due. For a
vehicle, the reference point is that vehicle's latest log covering the task:
the due date is the log's date plus the month interval, and the due mileage
is the log's mileage plus the mile interval. The vehicle-level next due is
the earliest such item across its tasks (date-based items first, then
mileage-based items when no task has a month interval).
"""

import calendar
import uuid
from datetime import date

from app.models import MaintenanceLog, MaintenanceTask, Vehicle
from app.schemas.maintenance_due import TaskDueOut, VehicleNextDueOut


def add_months(day: date, months: int) -> date:
    """Add calendar months to a date, clamping the day to the target month.

    e.g. 2026-01-31 + 1 month = 2026-02-28 (2026-02-29 in a leap year).
    """
    month_index = day.month - 1 + months
    year = day.year + month_index // 12
    month = month_index % 12 + 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def compute_vehicle_next_due(
    vehicle: Vehicle, today: date | None = None
) -> VehicleNextDueOut:
    """Build the vehicle's next-due summary from its logs and task intervals."""
    today = today or date.today()
    logs = vehicle.maintenance_logs
    current_mileage = max((log.mileage for log in logs), default=None)

    # Latest log (date, then mileage) covering each task
    latest_by_task: dict[
        uuid.UUID, tuple[MaintenanceLog, MaintenanceTask, object]
    ] = {}
    for log in logs:
        for task in log.tasks:
            key = (log.performed_on, log.mileage)
            current = latest_by_task.get(task.id)
            if current is None or key > current[2]:
                latest_by_task[task.id] = (log, task, key)

    tasks_due: list[TaskDueOut] = []
    for task_id, (log, task, _key) in latest_by_task.items():
        if task.interval_miles is None and task.interval_months is None:
            continue
        next_due_date = (
            add_months(log.performed_on, task.interval_months)
            if task.interval_months is not None
            else None
        )
        next_due_mileage = (
            log.mileage + task.interval_miles
            if task.interval_miles is not None
            else None
        )
        overdue = (
            next_due_date is not None and next_due_date < today
        ) or (
            next_due_mileage is not None
            and current_mileage is not None
            and current_mileage >= next_due_mileage
        )
        tasks_due.append(
            TaskDueOut(
                task_id=task.id,
                task_name=task.name,
                last_performed_on=log.performed_on,
                last_mileage=log.mileage,
                interval_miles=task.interval_miles,
                interval_months=task.interval_months,
                next_due_date=next_due_date,
                next_due_mileage=next_due_mileage,
                overdue=overdue,
            )
        )

    tasks_due.sort(
        key=lambda t: (
            t.next_due_date is None,
            t.next_due_date or date.max,
            t.task_name,
        )
    )

    # The vehicle's headline due item: the earliest date-based task, or the
    # lowest-mileage task when no task has a month interval
    dated = [t for t in tasks_due if t.next_due_date is not None]
    mileage_based = [t for t in tasks_due if t.next_due_mileage is not None]
    if dated:
        chosen = min(dated, key=lambda t: t.next_due_date)
    elif mileage_based:
        chosen = min(mileage_based, key=lambda t: t.next_due_mileage)
    else:
        chosen = None

    next_due_date = chosen.next_due_date if chosen else None
    next_due_mileage = chosen.next_due_mileage if chosen else None
    next_due_task = chosen.task_name if chosen else None
    overdue = any(t.overdue for t in tasks_due)
    days_until_due = (
        (next_due_date - today).days if next_due_date is not None else None
    )

    return VehicleNextDueOut(
        vehicle_id=vehicle.id,
        vehicle_name=f"{vehicle.year} {vehicle.make} {vehicle.model}",
        next_due_date=next_due_date,
        next_due_task=next_due_task,
        next_due_mileage=next_due_mileage,
        current_mileage=current_mileage,
        overdue=overdue,
        days_until_due=days_until_due,
        tasks=tasks_due,
    )
