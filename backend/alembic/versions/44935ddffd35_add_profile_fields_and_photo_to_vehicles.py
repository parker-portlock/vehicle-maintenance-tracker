"""add_profile_fields_and_photo_to_vehicles

Revision ID: 44935ddffd35
Revises: b7c9d1e2f3a4
Create Date: 2026-12-18 02:00:36.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '44935ddffd35'
down_revision: Union[str, None] = 'b7c9d1e2f3a4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('vehicles', sa.Column('trim', sa.String(), nullable=True))
    op.add_column('vehicles', sa.Column('paint_code', sa.String(), nullable=True))
    op.add_column('vehicles', sa.Column('photo', sa.LargeBinary(), nullable=True))
    op.add_column('vehicles', sa.Column('photo_content_type', sa.String(), nullable=True))
    op.add_column('vehicles', sa.Column('photo_updated_at', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('vehicles', 'photo_updated_at')
    op.drop_column('vehicles', 'photo_content_type')
    op.drop_column('vehicles', 'photo')
    op.drop_column('vehicles', 'paint_code')
    op.drop_column('vehicles', 'trim')
