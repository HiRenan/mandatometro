"""Configuração lida das variáveis de ambiente.

O .env da raiz só complementa o ambiente local. Valor vazio conta como ausente.
Na Vercel, DATABASE_URL é obrigatória.
"""

import os
import re
from datetime import date
from functools import lru_cache
from typing import Self

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL, make_url
from sqlalchemy.exc import ArgumentError


class Config(BaseSettings):
    model_config = SettingsConfigDict(
        env_ignore_empty=True, extra="ignore", hide_input_in_errors=True
    )

    # A própria plataforma define VERCEL=1; fora dela, mantemos o pool do CLI/Compose.
    vercel: bool = False
    database_url: str = Field(default="", repr=False, exclude=True)
    postgres_user: str = "mandatometro"
    postgres_db: str = "mandatometro"
    postgres_password: SecretStr | None = None
    # A API libera o CORS para este endereço; o e-mail usa no link para sair.
    app_base_url: str = "http://localhost:3001"
    # Endereço da API visto pelo navegador e usado no cabeçalho List-Unsubscribe.
    api_url: str = "http://localhost:8000"
    resend_api_key: SecretStr | None = None
    resend_from: str | None = None
    firecrawl_api_key: SecretStr | None = None
    # Credenciais reservadas para a integração com o INLABS (ADR 0004).
    inlabs_usuario: str | None = Field(default=None, repr=False, exclude=True)
    inlabs_senha: SecretStr | None = None
    conta_chave: SecretStr | None = None
    conta_termo_versao: str | None = None
    conta_termo_url: str | None = None
    newsletter_limite_por_minuto: int = Field(default=30, gt=0)
    piloto_ativo: bool = False
    piloto_ate: date | None = None
    piloto_limite_por_minuto: int = Field(default=120, gt=0)
    llm_provider: str | None = None
    llm_model: str | None = None
    llm_api_key: SecretStr | None = None

    @field_validator("piloto_ate", mode="before")
    @classmethod
    def formato_data_do_piloto(cls, valor: object) -> object:
        if isinstance(valor, str) and not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", valor):
            raise ValueError("PILOTO_ATE deve estar no formato AAAA-MM-DD.")
        return valor

    def url_do_banco(self) -> str | URL:
        if self.database_url:
            return self.database_url
        if not self.postgres_password:
            raise ValueError("Defina POSTGRES_PASSWORD no .env para usar o banco local.")
        return URL.create(
            "postgresql+psycopg",
            username=self.postgres_user,
            password=self.postgres_password.get_secret_value(),
            host="127.0.0.1",
            port=5433,
            database=self.postgres_db,
        )

    @model_validator(mode="after")
    def banco_da_vercel(self) -> Self:
        if self.vercel:
            if "database_url" not in self.model_fields_set or not self.database_url.strip():
                raise ValueError("Defina DATABASE_URL na Vercel; o banco local não é usado lá.")
            try:
                url = make_url(self.database_url)
            except (ArgumentError, ValueError):
                raise ValueError("DATABASE_URL precisa ser uma URL PostgreSQL válida.") from None
            if (
                url.drivername not in {"postgresql", "postgresql+psycopg"}
                or not url.host
                or not url.database
            ):
                raise ValueError("DATABASE_URL precisa indicar o servidor e o banco PostgreSQL.")
        return self


@lru_cache
def config() -> Config:
    # Decida antes de abrir o arquivo. Um .env não pode fornecer as credenciais da hospedagem.
    if os.getenv("VERCEL_ENV") in {"production", "preview"}:
        return Config(vercel=True)
    if os.getenv("VERCEL") or os.getenv("GITHUB_ACTIONS"):
        return Config()
    return Config(_env_file="../../.env")
