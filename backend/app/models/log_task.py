from sqlalchemy import Column, ForeignKey, Table

from sqlalchemy.dialects.postgresql import UUID as PG_UUID

from app.database import Base

# A maintenance log can cover several tasks performed at the same time
# (e.g. an oil change and a tire rotation). The tasks are linked through
# this association table; ``MaintenanceLog.tasks`` and
# ``MaintenanceTask.logs`` use it as their ``secondary``.
log_tasks = Table(
    "log_tasks",
    Base.metadata,
    Column(
        "log_id",
        PG_UUID(as_uuid=True),
        ForeignKey("maintenance_logs.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    # No ON DELETE on the task side: a task in use by a log must not be
    # deleted (the API checks for references first, and the FK is the
    # backstop if it slips through).
    Column(
        "task_id",
        PG_UUID(as_uuid=True),
        ForeignKey("maintenance_tasks.id"),
        primary_key=True,
    ),
)
