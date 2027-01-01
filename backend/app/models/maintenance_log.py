import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import String, Integer, DateTime, Date, Numeric, ForeignKey, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.log_task import log_tasks


class MaintenanceLog(Base):
    __tablename__ = "maintenance_logs"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    vehicle_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("vehicles.id"), nullable=False
    )
    # A log covers one or more tasks (see the log_tasks association table);
    # they are reachable via the ``tasks`` relationship below.
    mileage: Mapped[int] = mapped_column(Integer, nullable=False)
    notes: Mapped[str | None] = mapped_column(String)
    performed_on: Mapped[date] = mapped_column(Date, nullable=False)
    cost: Mapped[Decimal | None] = mapped_column(Numeric(10, 2))
    labor_cost: Mapped[Decimal | None] = mapped_column(Numeric(10, 2))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    vehicle = relationship("Vehicle", back_populates="maintenance_logs")
    tasks = relationship(
        "MaintenanceTask",
        secondary=log_tasks,
        back_populates="logs",
        order_by="MaintenanceTask.name",
        lazy="selectin",
    )
    attachments = relationship("Attachment", back_populates="log", cascade="all, delete-orphan")
    parts_used = relationship(
        "LogPart",
        back_populates="log",
        cascade="all, delete-orphan",
        lazy="selectin",
    )

    @property
    def task(self):
        """First task on the log (alphabetical).

        Kept for API backwards compatibility with clients that still read
        the singular ``task`` field; new clients use ``tasks``.
        """
        return self.tasks[0] if self.tasks else None
