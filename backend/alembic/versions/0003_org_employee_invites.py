"""Create org_employees table for automatic employer-employee linking.

Revision ID: 0003_org_employee_invites
Revises: 0002_user_account_type
Create Date: 2026-12-21
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0003_org_employee_invites"
down_revision: Union[str, None] = "0002_user_account_type"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "org_employees",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("invited_email", sa.String(255), nullable=False),
        sa.Column("employee_name", sa.String(140), nullable=False, server_default=""),
        sa.Column("employee_ref", sa.String(64), nullable=False, server_default=""),
        sa.Column("invite_code", sa.String(24), nullable=False),
        sa.Column("invite_token", sa.String(64), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="pending"),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("linked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_org_employees_org_id", "org_employees", ["org_id"])
    op.create_index("ix_org_employees_user_id", "org_employees", ["user_id"])
    op.create_index("ix_org_employees_invited_email", "org_employees", ["invited_email"])
    op.create_index("ix_org_employees_invite_code", "org_employees", ["invite_code"], unique=True)
    op.create_index("ix_org_employees_invite_token", "org_employees", ["invite_token"], unique=True)


def downgrade() -> None:
    op.drop_table("org_employees")
