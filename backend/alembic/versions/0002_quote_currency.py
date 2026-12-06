"""quotes keep the currency they were created in

Revision ID: 0002
Revises: 0001
"""
import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("quotes", sa.Column("currency", sa.String(length=3), nullable=True))
    # existing quotes were made in whatever the company used until now
    op.execute("UPDATE quotes SET currency = COALESCE((SELECT currency FROM settings LIMIT 1), 'USD')")
    op.alter_column("quotes", "currency", nullable=False)


def downgrade() -> None:
    op.drop_column("quotes", "currency")
