"""add log_tasks association table

Revision ID: f3a9c2d8e1b7
Revises: 44935ddffd35
Create Date: 2026-12-31 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f3a9c2d8e1b7'
down_revision: Union[str, None] = '44935ddffd35'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('log_tasks',
    sa.Column('log_id', sa.UUID(), nullable=False),
    sa.Column('task_id', sa.UUID(), nullable=False),
    sa.ForeignKeyConstraint(['log_id'], ['maintenance_logs.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['task_id'], ['maintenance_tasks.id']),
    sa.PrimaryKeyConstraint('log_id', 'task_id')
    )
    # Move every log's single task into the association table
    op.execute(
        'INSERT INTO log_tasks (log_id, task_id) '
        'SELECT id, task_id FROM maintenance_logs'
    )
    op.drop_column('maintenance_logs', 'task_id')


def downgrade() -> None:
    op.add_column('maintenance_logs', sa.Column('task_id', sa.UUID(), nullable=True))
    # Restore one task per log: the alphabetically-first task on the log
    op.execute(
        'UPDATE maintenance_logs ml '
        'SET task_id = first.task_id '
        'FROM (SELECT DISTINCT ON (lt.log_id) lt.log_id AS log_id, lt.task_id AS task_id '
        '      FROM log_tasks lt '
        '      JOIN maintenance_tasks t ON t.id = lt.task_id '
        '      ORDER BY lt.log_id, t.name) first '
        'WHERE ml.id = first.log_id'
    )
    op.drop_table('log_tasks')
