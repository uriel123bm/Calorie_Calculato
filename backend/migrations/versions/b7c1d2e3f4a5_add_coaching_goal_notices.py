"""add_coaching_goal_notices

Revision ID: b7c1d2e3f4a5
Revises: a1b2c3d4e5f6
Create Date: 2026-12-09 14:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "b7c1d2e3f4a5"
down_revision: Union[str, Sequence[str], None] = "a1b2c3d4e5f6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "coaching_goal_notices",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("recipient_user_id", sa.String(length=36), nullable=False),
        sa.Column("relationship_id", sa.String(length=36), nullable=False),
        sa.Column("goal_id", sa.String(length=36), nullable=True),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("trainee_username", sa.String(length=64), nullable=False),
        sa.Column("goal_type", sa.String(length=30), nullable=False),
        sa.Column("target_value", sa.Float(), nullable=False),
        sa.Column("unit", sa.String(length=20), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("acknowledged_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["recipient_user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["relationship_id"], ["coaching_relationships.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["goal_id"], ["coaching_goals.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("coaching_goal_notices", schema=None) as batch_op:
        batch_op.create_index(
            "ix_cgn_recipient_ack", ["recipient_user_id", "acknowledged_at"], unique=False
        )


def downgrade() -> None:
    with op.batch_alter_table("coaching_goal_notices", schema=None) as batch_op:
        batch_op.drop_index("ix_cgn_recipient_ack")
    op.drop_table("coaching_goal_notices")
