"""Add account_type column to users (employee | hr).

Revision ID: 0002_user_account_type
Revises: 0001_initial_v2
Create Date: 2026-12-21
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0002_user_account_type"
down_revision: Union[str, None] = "0001_initial_v2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("account_type", sa.String(20), nullable=False, server_default="employee"),
    )
    op.execute(
        "UPDATE users SET account_type = 'hr' WHERE id IN (SELECT user_id FROM org_members)"
    )


def downgrade() -> None:
    op.drop_column("users", "account_type")
