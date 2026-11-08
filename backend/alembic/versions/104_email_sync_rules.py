"""email sync rules

Revision ID: 104
Revises: 103_merge
Create Date: 2026-11-07
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "104"
down_revision = "103_merge"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "email_sync_rules",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("workspace_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False),
        sa.Column("account_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("sender", sa.String(length=255), nullable=False),
        sa.Column("subject", sa.String(length=500), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_email_sync_rules_user_id", "email_sync_rules", ["user_id"])
    op.create_index("ix_email_sync_rules_workspace_id", "email_sync_rules", ["workspace_id"])
    op.create_index("ix_email_sync_rules_account_id", "email_sync_rules", ["account_id"])
    op.create_index(
        "uq_email_sync_rules_user_workspace_account_sender_subject",
        "email_sync_rules",
        ["user_id", "workspace_id", "account_id", sa.text("lower(sender)"), sa.text("lower(subject)")],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_email_sync_rules_user_workspace_account_sender_subject", table_name="email_sync_rules")
    op.drop_index("ix_email_sync_rules_account_id", table_name="email_sync_rules")
    op.drop_index("ix_email_sync_rules_workspace_id", table_name="email_sync_rules")
    op.drop_index("ix_email_sync_rules_user_id", table_name="email_sync_rules")
    op.drop_table("email_sync_rules")
