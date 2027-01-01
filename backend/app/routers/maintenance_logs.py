from uuid import UUID
import hashlib
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Vehicle, MaintenanceTask, MaintenanceLog, Part, LogPart
from app.schemas.maintenance_log import (
    LogCreate,
    LogUpdate,
    LogOut,
    LogPartRef,
)

router = APIRouter(tags=["logs"])


def _build_log_parts(db: Session, items: list[LogPartRef] | None) -> list[LogPart]:
    """Validate a list of part references and build LogPart rows.

    Duplicates are collapsed (last quantity wins) to respect the composite
    primary key, and each part id must reference an existing inventory part.
    """
    if not items:
        return []
    seen: dict[UUID, LogPart] = {}
    for item in items:
        if db.get(Part, item.id) is None:
            raise HTTPException(status_code=400, detail=f"Part not found: {item.id}")
        seen[item.id] = LogPart(part_id=item.id, quantity=item.quantity)
    return list(seen.values())


def _apply_inventory_adjustments(db: Session, log_parts: list[LogPart], sign: int) -> None:
    """Adjust each part's inventory quantity by the quantity in the log parts.

    ``sign`` is -1 to consume stock (usage) or +1 to restore it. Stock never
    goes below zero.
    """
    for lp in log_parts:
        part = db.get(Part, lp.part_id)
        if part and lp.quantity:
            part.quantity = max(0, part.quantity + sign * lp.quantity)


@router.get(
    "/vehicles/{vehicle_id}/logs", response_model=list[LogOut], tags=["logs"]
)
def list_logs_for_vehicle(vehicle_id: UUID, db: Session = Depends(get_db)):
    vehicle = db.get(Vehicle, vehicle_id)
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    stmt = (
        select(MaintenanceLog)
        .where(MaintenanceLog.vehicle_id == vehicle_id)
        .order_by(MaintenanceLog.performed_on.desc(), MaintenanceLog.mileage.desc())
    )
    return db.scalars(stmt).all()


@router.post(
    "/vehicles/{vehicle_id}/logs", response_model=LogOut,
    status_code=status.HTTP_201_CREATED,
)
def create_log(
    vehicle_id: UUID, payload: LogCreate, db: Session = Depends(get_db)
):
    vehicle = db.get(Vehicle, vehicle_id)
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")

    task_ids = list(dict.fromkeys(payload.task_ids))  # dedupe, keep order

    # Legacy: task_name without task_id still auto-creates a task
    if payload.task_name and not payload.task_id:
        # Create a hash-based UUID from the vehicle_id and task name to ensure uniqueness
        task_hash = hashlib.md5(f"{vehicle_id}{payload.task_name}".encode()).hexdigest()
        # Convert hash to UUID format (version 3 or 5)
        task_id = uuid.uuid5(uuid.NAMESPACE_DNS, task_hash)

        # Check if this task already exists, if not create it
        existing_task = db.scalar(select(MaintenanceTask).where(MaintenanceTask.id == task_id))
        if not existing_task:
            task = MaintenanceTask(
                id=task_id,
                name=payload.task_name,
                description=None,
                interval_miles=None,
                interval_months=None
            )
            db.add(task)
            db.flush()  # Make sure we have the task ID in DB before continuing

        task_ids.append(task_id)

    # Legacy: a single task_id is merged into the task list
    if payload.task_id and payload.task_id not in task_ids:
        task_ids.append(payload.task_id)

    # A log must cover at least one task
    if not task_ids:
        raise HTTPException(
            status_code=422, detail="At least one task is required (task_ids)"
        )

    # Every referenced task must exist
    tasks = []
    for task_id in task_ids:
        task = db.get(MaintenanceTask, task_id)
        if not task:
            raise HTTPException(status_code=404, detail=f"Task not found: {task_id}")
        tasks.append(task)

    data = payload.model_dump()
    # Remove the task fields and parts_used from data: tasks live in the
    # log_tasks table and parts in the log_parts table
    data.pop("task_ids", None)
    data.pop("task_id", None)
    data.pop("task_name", None)
    data.pop("parts_used", None)

    log = MaintenanceLog(vehicle_id=vehicle_id, **data)
    log.tasks = tasks
    log.parts_used.extend(_build_log_parts(db, payload.parts_used))
    # Decrement inventory for the parts used in this log
    _apply_inventory_adjustments(db, log.parts_used, sign=-1)
    db.add(log)
    db.commit()
    db.refresh(log)
    return log


@router.get("/logs/{log_id}", response_model=LogOut)
def get_log(log_id: UUID, db: Session = Depends(get_db)):
    log = db.get(MaintenanceLog, log_id)
    if not log:
        raise HTTPException(status_code=404, detail="Log not found")
    return log


@router.put("/logs/{log_id}", response_model=LogOut)
def update_log(log_id: UUID, payload: LogUpdate, db: Session = Depends(get_db)):
    log = db.get(MaintenanceLog, log_id)
    if not log:
        raise HTTPException(status_code=404, detail="Log not found")

    data = payload.model_dump(exclude_unset=True)

    # Replace the log's task set only when the client explicitly provided it
    if "task_ids" in payload.model_fields_set:
        task_ids = list(dict.fromkeys(payload.task_ids or []))
        if not task_ids:
            raise HTTPException(
                status_code=422,
                detail="At least one task is required (task_ids)",
            )
        tasks = []
        for task_id in task_ids:
            task = db.get(MaintenanceTask, task_id)
            if not task:
                raise HTTPException(
                    status_code=404, detail=f"Task not found: {task_id}"
                )
            tasks.append(task)
        log.tasks = tasks
    data.pop("task_ids", None)
    # parts_used is applied below from the typed pydantic objects
    data.pop("parts_used", None)

    for field, value in data.items():
        setattr(log, field, value)
    # Only touch parts_used when the client explicitly provided it. Use the
    # typed pydantic objects (payload.parts_used), not the dumped dicts.
    if "parts_used" in payload.model_fields_set:
        previous_parts = list(log.parts_used)
        log.parts_used.clear()
        log.parts_used.extend(_build_log_parts(db, payload.parts_used))
        # Restore the previously consumed stock, then apply the new usage
        _apply_inventory_adjustments(db, previous_parts, sign=1)
        _apply_inventory_adjustments(db, log.parts_used, sign=-1)
    db.commit()
    db.refresh(log)
    return log


@router.delete("/logs/{log_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_log(log_id: UUID, db: Session = Depends(get_db)):
    log = db.get(MaintenanceLog, log_id)
    if not log:
        raise HTTPException(status_code=404, detail="Log not found")
    # Return the consumed inventory before the log's parts are cascade-deleted
    _apply_inventory_adjustments(db, list(log.parts_used), sign=1)
    db.delete(log)  # cascades attachments
    db.commit()