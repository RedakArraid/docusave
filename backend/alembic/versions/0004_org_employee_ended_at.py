"""Add ended_at column to org_employees for employer switching history.

Revision ID: 0004_org_employee_ended_at
Revises: 0003_org_employee_invites
Create Date: 2026-12-21
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0004_org_employee_ended_at"
down_revision: Union[str, None] = "0003_org_employee_invites"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "org_employees",
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("org_employees", "ended_at")
