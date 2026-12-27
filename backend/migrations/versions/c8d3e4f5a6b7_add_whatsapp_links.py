"""add_whatsapp_links

Revision ID: c8d3e4f5a6b7
Revises: b7c1d2e3f4a5
Create Date: 2026-12-27 09:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "c8d3e4f5a6b7"
down_revision: Union[str, Sequence[str], None] = "b7c1d2e3f4a5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "whatsapp_links",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("phone", sa.String(length=32), nullable=True),
        sa.Column("link_code_hash", sa.String(length=64), nullable=True),
        sa.Column("code_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("code_created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("whatsapp_links", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_whatsapp_links_user_id"), ["user_id"], unique=True)
        batch_op.create_index("ix_wl_phone", ["phone"], unique=True)


def downgrade() -> None:
    with op.batch_alter_table("whatsapp_links", schema=None) as batch_op:
        batch_op.drop_index("ix_wl_phone")
        batch_op.drop_index(batch_op.f("ix_whatsapp_links_user_id"))
    op.drop_table("whatsapp_links")
