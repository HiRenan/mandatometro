"""cria cota de visitas por pagina

Revision ID: 0021
Revises: 0020
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0021"
down_revision: str | Sequence[str] | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "limite_visita_pagina",
        sa.Column("janela", sa.DateTime(timezone=True), nullable=False),
        sa.Column("caminho", sa.String(160), nullable=False),
        sa.Column("quantidade", sa.Integer(), server_default="1", nullable=False),
        sa.CheckConstraint(
            "janela = date_trunc('minute', janela)",
            name=op.f("ck_limite_visita_pagina_janela_minuto"),
        ),
        sa.CheckConstraint(
            """caminho COLLATE "C" ~ '^/([a-z0-9-]+(/[a-z0-9-]+)*)?$'""",
            name=op.f("ck_limite_visita_pagina_caminho"),
        ),
        sa.CheckConstraint(
            "quantidade > 0", name=op.f("ck_limite_visita_pagina_quantidade_positiva")
        ),
        sa.PrimaryKeyConstraint("janela", "caminho", name=op.f("pk_limite_visita_pagina")),
    )


def downgrade() -> None:
    op.drop_table("limite_visita_pagina")
