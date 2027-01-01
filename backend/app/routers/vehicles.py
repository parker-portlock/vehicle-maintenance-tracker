from datetime import date, datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Vehicle, MaintenanceLog
from app.schemas.maintenance_due import VehicleNextDueOut
from app.schemas.vehicle import VehicleCreate, VehicleUpdate, VehicleOut
from app.services.maintenance_due import compute_vehicle_next_due

router = APIRouter(prefix="/vehicles", tags=["vehicles"])

ALLOWED_PHOTO_TYPES = {"image/jpeg", "image/png", "image/webp"}
MAX_PHOTO_BYTES = 10 * 1024 * 1024  # 10 MB


@router.get("", response_model=list[VehicleOut])
def list_vehicles(db: Session = Depends(get_db)):
    return db.scalars(select(Vehicle).order_by(Vehicle.created_at)).all()


@router.post("", response_model=VehicleOut, status_code=status.HTTP_201_CREATED)
def create_vehicle(payload: VehicleCreate, db: Session = Depends(get_db)):
    vehicle = Vehicle(**payload.model_dump())
    db.add(vehicle)
    db.commit()
    db.refresh(vehicle)
    return vehicle


@router.get("/next-due", response_model=list[VehicleNextDueOut])
def list_next_due(db: Session = Depends(get_db)):
    """Next maintenance due for every vehicle, earliest date first.

    Declared before ``/{vehicle_id}`` so the literal path wins.
    """
    today = date.today()
    vehicles = db.scalars(select(Vehicle).order_by(Vehicle.created_at)).all()
    results = [compute_vehicle_next_due(v, today) for v in vehicles]
    results.sort(
        key=lambda r: (
            r.next_due_date is None,
            r.next_due_date or date.max,
            r.vehicle_name,
        )
    )
    return results


@router.get("/{vehicle_id}/next-due", response_model=VehicleNextDueOut)
def get_next_due(vehicle_id: UUID, db: Session = Depends(get_db)):
    vehicle = db.get(Vehicle, vehicle_id)
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    return compute_vehicle_next_due(vehicle)


@router.get("/{vehicle_id}", response_model=VehicleOut)
def get_vehicle(vehicle_id: UUID, db: Session = Depends(get_db)):
    vehicle = db.get(Vehicle, vehicle_id)
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    return vehicle


@router.put("/{vehicle_id}", response_model=VehicleOut)
def update_vehicle(
    vehicle_id: UUID, payload: VehicleUpdate, db: Session = Depends(get_db)
):
    vehicle = db.get(Vehicle, vehicle_id)
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(vehicle, field, value)
    db.commit()
    db.refresh(vehicle)
    return vehicle


@router.put("/{vehicle_id}/photo", response_model=VehicleOut)
async def upload_vehicle_photo(
    vehicle_id: UUID,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    """Store the vehicle's photo in the database. Replaces any existing photo."""
    vehicle = db.get(Vehicle, vehicle_id)
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    if file.content_type not in ALLOWED_PHOTO_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported image type: {file.content_type}. Use JPEG, PNG, or WebP.",
        )
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded file is empty.")
    if len(data) > MAX_PHOTO_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="The photo exceeds the 10 MB size limit.",
        )
    vehicle.photo = data
    vehicle.photo_content_type = file.content_type
    vehicle.photo_updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(vehicle)
    return vehicle


@router.get("/{vehicle_id}/photo")
def get_vehicle_photo(vehicle_id: UUID, db: Session = Depends(get_db)):
    vehicle = db.get(Vehicle, vehicle_id)
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    if vehicle.photo is None:
        raise HTTPException(status_code=404, detail="No photo uploaded")
    return Response(
        content=vehicle.photo,
        media_type=vehicle.photo_content_type or "application/octet-stream",
        headers={"Cache-Control": "no-store"},
    )


@router.delete("/{vehicle_id}/photo", status_code=status.HTTP_204_NO_CONTENT)
def delete_vehicle_photo(vehicle_id: UUID, db: Session = Depends(get_db)):
    vehicle = db.get(Vehicle, vehicle_id)
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    vehicle.photo = None
    vehicle.photo_content_type = None
    vehicle.photo_updated_at = None
    db.commit()


@router.delete("/{vehicle_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_vehicle(vehicle_id: UUID, db: Session = Depends(get_db)):
    vehicle = db.get(Vehicle, vehicle_id)
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    db.delete(vehicle)  # cascades to logs + attachments via ORM relationships
    db.commit()