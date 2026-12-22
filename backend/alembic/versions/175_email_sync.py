"""email sync credentials and rules

Revision ID: 175
Revises: 174
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "175"
down_revision = "174"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # main-custom installs may already have these tables from its old 084/104
    # migrations. The revision id 104 now belongs to upstream main, so this
    # migration adopts existing schemas while creating them on fresh installs.
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "auth_connections" not in tables:
        op.create_table(
            "auth_connections",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
            sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("provider", sa.String(50), nullable=False),
            sa.Column("auth_type", sa.String(30), nullable=False),
            sa.Column("credentials", sa.String(2000), nullable=True),
            sa.Column("status", sa.String(50), nullable=False, server_default="active"),
            sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )
    if "ix_auth_connections_user_id" not in {index["name"] for index in inspector.get_indexes("auth_connections")}:
        op.create_index("ix_auth_connections_user_id", "auth_connections", ["user_id"])

    if "email_sync_rules" not in tables:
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
    indexes = {index["name"] for index in inspector.get_indexes("email_sync_rules")}
    if "ix_email_sync_rules_user_id" not in indexes:
        op.create_index("ix_email_sync_rules_user_id", "email_sync_rules", ["user_id"])
    if "ix_email_sync_rules_workspace_id" not in indexes:
        op.create_index("ix_email_sync_rules_workspace_id", "email_sync_rules", ["workspace_id"])
    if "ix_email_sync_rules_account_id" not in indexes:
        op.create_index("ix_email_sync_rules_account_id", "email_sync_rules", ["account_id"])
    if "uq_email_sync_rules_user_workspace_account_sender_subject" not in indexes:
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
    op.drop_index("ix_auth_connections_user_id", table_name="auth_connections")
    op.drop_table("auth_connections")
