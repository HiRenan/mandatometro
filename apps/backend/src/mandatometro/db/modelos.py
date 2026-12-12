"""O modelo de dados do MVP: o que a coleta grava e o que a newsletter usa.

- A coleta da Câmara (#10) e do Senado (#11) grava parlamentar, mandato, proposição, votação e
  voto. Os campos de cada API estão em docs/dicionario-de-dados.md.
- Os atos do Diário Oficial se identificam pela origem e pelo id que ela fornece.
- A newsletter: a edição da semana, com os itens, que a IA rascunha e o time revisa (#22), e
  quem assina, que se inscreve pela #21 e recebe as edições pelo envio da #39.
- Fonte em tudo (docs/dicionario-de-dados.md#fonte-dos-dados-coletados): cada dado coletado e cada
  item da edição aponta para uma fonte, com o endereço e a data da coleta. Sem fonte, o banco
  não grava.
- Cada Casa tem os seus números: a chave de parlamentar, proposição e votação é a Casa com o id da
  Casa (casa, id_externo).
- Os valores fixos são texto com CHECK, sem enum do PostgreSQL: um valor novo entra trocando o
  CHECK numa migration.
- O diagrama está no README, em "Modelo de dados".
"""

import logging
from datetime import date, datetime
from decimal import Decimal
from typing import Literal, get_args
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Column,
    ForeignKey,
    Index,
    Numeric,
    SmallInteger,
    String,
    Table,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from mandatometro.db import Base
from mandatometro.temas import TemaId
from mandatometro.tse_catalogos import MAXIMO_CENTAVOS

logger = logging.getLogger(__name__)

CASAS = ("camara", "senado")
PADRAO_URL_VIDEO = r"https://www[.]youtube[.]com/watch[?]v=[A-Za-z0-9_-]{11}"

PapelConta = Literal["comum", "administradora"]
PADRAO_ID_ARTIGO = r"^[a-z0-9-]+/[a-z0-9-]+$"
TAMANHO_ID_ARTIGO = 128


class Conta(Base):
    __tablename__ = "conta"
    __table_args__ = (CheckConstraint("papel in ('comum', 'administradora')", name="papel"),)
    id: Mapped[UUID] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(unique=True)
    nome: Mapped[str]
    senha_hash: Mapped[str]
    genero: Mapped[str | None]
    autodescricao: Mapped[str | None]
    estado: Mapped[str | None]
    nascimento: Mapped[date | None]
    termo: Mapped[str]
    aceite_em: Mapped[datetime]
    criada_em: Mapped[datetime]
    confirmada_em: Mapped[datetime | None]
    papel: Mapped[PapelConta] = mapped_column(String, server_default="comum")


class CredencialConta(Base):
    """Confirmação, recuperação e sessão usam segredos opacos com validade."""

    __tablename__ = "credencial_conta"
    resumo: Mapped[str] = mapped_column(primary_key=True)
    conta_id: Mapped[UUID] = mapped_column(ForeignKey("conta.id", ondelete="CASCADE"), index=True)
    finalidade: Mapped[str]
    expira: Mapped[datetime]


class ArtigoLido(Base):
    """Marca privada de leitura. A conta e o artigo juntos identificam a marca."""

    __tablename__ = "artigo_lido"
    __table_args__ = (
        CheckConstraint(f"""artigo_id COLLATE "C" ~ '{PADRAO_ID_ARTIGO}'""", name="artigo_id"),
    )

    conta_id: Mapped[UUID] = mapped_column(
        ForeignKey("conta.id", ondelete="CASCADE"), primary_key=True
    )
    artigo_id: Mapped[str] = mapped_column(String(TAMANHO_ID_ARTIGO), primary_key=True)
    marcado_em: Mapped[datetime] = mapped_column(server_default=func.now())


class AvisoConta(Base):
    __tablename__ = "aviso_conta"
    id: Mapped[UUID] = mapped_column(primary_key=True)
    conta_id: Mapped[UUID | None] = mapped_column(ForeignKey("conta.id", ondelete="CASCADE"))
    conteudo: Mapped[bytes]
    proxima: Mapped[datetime] = mapped_column(index=True)
    expira: Mapped[datetime]


class LimiteConta(Base):
    __tablename__ = "limite_conta"
    chave: Mapped[str] = mapped_column(primary_key=True)
    minuto: Mapped[int]
    tentativas: Mapped[int]


# --- O voto e o resultado: o valor num conjunto nosso e, se pode, o código da Casa ---

# presidente: quem presidiu a sessão e não vota. nao_votou: presente sem voto, ausente em atividade
# parlamentar ou de licença. outro: um código que ainda não está em nenhuma das listas abaixo.
VALORES_DE_VOTO = ("sim", "nao", "abstencao", "obstrucao", "presidente", "nao_votou", "outro")

# Os códigos que o banco guarda como a Casa publica: votos e presença, nenhum motivo pessoal. O
# CHECK do voto só aceita estes. Código novo entra aqui depois de conferido, com a migration.
CODIGOS_GRAVADOS = {
    "Sim": "sim",
    "Não": "nao",
    "Abstenção": "abstencao",
    "Obstrução": "obstrucao",  # da Câmara; ainda não apareceu nas respostas gravadas
    "Artigo 17": "presidente",  # Câmara: art. 17 do Regimento Interno
    "Presidente (art. 51 RISF)": "presidente",
    "P-NRV": "nao_votou",  # "Presente – Não registrou voto": estava lá e não votou
}
# As ausências do Senado: entram como nao_votou, sem o código, todas iguais. O banco não guarda o
# motivo, para a licença saúde não sair de consulta nenhuma (decisões do Renan na #7, em
# 12/11/2026: o LS só como "não votou" e, depois, nenhuma ausência com o código). A comparação
# ignora a caixa: um "ls" que virasse outro ficaria separado das outras ausências.
CODIGOS_DE_AUSENCIA = {
    "AP",  # "Atividade parlamentar"
    "LS",  # "Licença saúde"
    "LAP",  # "Licença paternidade ou ao adotante"
    "LP",  # "Licença Particular"
    "MIS",  # "Missão da Casa no País/exterior"
    "NCOM",  # "Não Compareceu"; publicado como NCom, comparado em maiúsculas
}

RESULTADOS = ("aprovada", "rejeitada", "outro")
# Câmara: aprovacao 1 ou 0. Senado: A é aprovação; R é rejeição, conferida no informeLegislativo
# das votações 7081, 7099 e 7100 em /votacao de 01/01 a 15/11/2026. A 7081, secreta, também está
# gravada em tests/fixtures. Letras ainda não classificadas viram outro, com o resultado bruto.
_RESULTADOS_CONHECIDOS = {"1": "aprovada", "0": "rejeitada", "A": "aprovada", "R": "rejeitada"}


def normalizar_voto(bruto: str) -> tuple[str, str | None]:
    """O (valor, valor_bruto) a gravar para o código de voto que a Casa publicou.

    Só os códigos de CODIGOS_GRAVADOS ficam gravados. Uma ausência vira nao_votou, sem o código,
    com qualquer caixa ("ls" é LS). Um código desconhecido vira "outro", também sem o código,
    porque pode ser outro motivo pessoal.

    O aviso no log não leva o código nem a pessoa: o log junto com o banco apontaria quem recebeu
    o código, e um código novo pode ser de saúde. Esta função não conhece a votação, então a
    coleta (#10 e #11) registra a votação e quantos códigos desconhecidos vieram nela, sem o
    código e sem a pessoa ("1 código desconhecido na votação 7109"). Quem for classificar o código
    o lê na fonte pública e o põe numa das listas, e uma nova coleta da votação corrige o voto.
    """
    codigo = bruto.strip()
    if codigo in CODIGOS_GRAVADOS:
        return CODIGOS_GRAVADOS[codigo], codigo
    if codigo.upper() in CODIGOS_DE_AUSENCIA:
        return "nao_votou", None
    logger.warning("Código de voto desconhecido. Entra como outro, sem o código.")
    return "outro", None


def normalizar_resultado(bruto: str | int | None) -> tuple[str, str | None]:
    """O (resultado, resultado_bruto) a gravar para o resultado que a Casa publicou."""
    if bruto is None:
        return "outro", None
    codigo = str(bruto).strip()
    return _RESULTADOS_CONHECIDOS.get(codigo, "outro"), codigo


def _um_de(coluna: str, valores: tuple[str, ...]) -> str:
    """A condição de um CHECK: a coluna só aceita os valores da lista."""
    return f"{coluna} in ({', '.join(repr(valor) for valor in valores)})"


# --- A fonte ---


class Fonte(Base):
    """De onde veio um dado: o endereço coletado, a página que o leitor abre, a data e o trecho.

    - url: o que a coleta leu (a API, ou a página e o PDF lidos pelo Firecrawl).
    - url_publica: a página oficial que o leitor abre, quando houver. É a que a newsletter mostra.
    - trecho: o trecho literal, quando a afirmação vier de texto.

    Registros da mesma resposta dividem a fonte: os votos de uma votação apontam todos para a fonte
    da lista de votos.
    """

    __tablename__ = "fonte"

    id: Mapped[int] = mapped_column(primary_key=True)
    url: Mapped[str]
    url_publica: Mapped[str | None]
    coletado_em: Mapped[datetime] = mapped_column(server_default=func.now())
    trecho: Mapped[str | None]


# --- O Congresso: o que a coleta grava ---


class Parlamentar(Base):
    """Um deputado ou senador, pela Casa e pelo id que a Casa dá a ele.

    Os ids das duas Casas são números independentes. No Senado, o mesmo código vem como texto na
    lista ("5672") e como número no /votacao (5672): o conector converte para inteiro, e os dois
    acham a mesma linha. Quem foi deputado e virou senador tem uma linha em cada Casa.
    """

    __tablename__ = "parlamentar"
    __table_args__ = (
        UniqueConstraint("casa", "id_externo"),
        CheckConstraint(_um_de("casa", CASAS), name="casa"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    casa: Mapped[str]
    id_externo: Mapped[int]
    nome: Mapped[str]
    fonte_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))

    fonte: Mapped[Fonte] = relationship()


class BiografiaParlamentar(Base):
    """Profissões e escolaridade publicadas pela Casa, com a fonte de cada campo."""

    __tablename__ = "biografia_parlamentar"
    __table_args__ = (
        CheckConstraint(
            "cardinality(profissoes) > 0 OR escolaridade IS NOT NULL", name="preenchida"
        ),
        CheckConstraint(
            "(cardinality(profissoes) > 0) = (fonte_profissoes_id IS NOT NULL)",
            name="profissoes_com_fonte",
        ),
        CheckConstraint(
            "(escolaridade IS NOT NULL) = (fonte_escolaridade_id IS NOT NULL)"
            " AND (escolaridade IS NULL OR btrim(escolaridade) <> '')",
            name="escolaridade_com_fonte",
        ),
    )

    parlamentar_id: Mapped[int] = mapped_column(
        ForeignKey("parlamentar.id", ondelete="CASCADE"), primary_key=True
    )
    profissoes: Mapped[list[str]] = mapped_column(ARRAY(Text), server_default=text("'{}'::text[]"))
    escolaridade: Mapped[str | None] = mapped_column(Text)
    fonte_profissoes_id: Mapped[int | None] = mapped_column(ForeignKey("fonte.id"))
    fonte_escolaridade_id: Mapped[int | None] = mapped_column(ForeignKey("fonte.id"))


class Partido(Base):
    """Nome por extenso do catálogo oficial, pela sigla em maiúsculas."""

    __tablename__ = "partido"
    __table_args__ = (
        CheckConstraint("btrim(sigla) <> '' AND btrim(nome) <> ''", name="sigla_e_nome"),
    )

    sigla: Mapped[str] = mapped_column(Text, primary_key=True)
    nome: Mapped[str] = mapped_column(Text)
    fonte_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))


class Mandato(Base):
    """O cargo do parlamentar numa legislatura: a UF, a condição e se está em exercício.

    - legislatura: na Câmara, o idLegislatura; no Senado, a primeira legislatura do mandato, que
      cobre duas.
    - condicao: como a Casa escreve ("Titular", "Suplente", "1º Suplente").
    - em_exercicio: se estava em exercício na última coleta da lista de deputados ou de senadores.

    O partido não fica aqui, porque muda dentro do mandato: vai no voto. O motivo de afastamento do
    senador também não entra, porque traz a "Licença saúde".
    """

    __tablename__ = "mandato"
    __table_args__ = (UniqueConstraint("parlamentar_id", "legislatura"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    parlamentar_id: Mapped[int] = mapped_column(ForeignKey("parlamentar.id", ondelete="CASCADE"))
    legislatura: Mapped[int]
    uf: Mapped[str] = mapped_column(String(2))
    condicao: Mapped[str | None]
    em_exercicio: Mapped[bool]
    fonte_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))

    parlamentar: Mapped[Parlamentar] = relationship()
    fonte: Mapped[Fonte] = relationship()


RESULTADOS_TSE = {
    -1: "sem_resultado",
    1: "eleito",
    2: "eleito_por_qp",
    3: "eleito_por_media",
    4: "nao_eleito",
    5: "suplente",
}


class Candidatura(Base):
    """Candidatura do TSE ligada a um parlamentar pela coleta, sem documentos pessoais."""

    __tablename__ = "candidatura"
    __table_args__ = (
        UniqueConstraint("ano", "codigo_eleicao", "id_externo"),
        CheckConstraint("ano >= 2006", name="ano"),
        CheckConstraint("codigo_eleicao > 0", name="codigo_eleicao"),
        CheckConstraint("id_externo > 0", name="id_externo"),
        CheckConstraint("cargo > 0", name="cargo"),
        CheckConstraint("""uf COLLATE "C" ~ '^[A-Z]{2}$'""", name="uf"),
        CheckConstraint("""numero COLLATE "C" ~ '^[0-9]+$'""", name="numero"),
        CheckConstraint("btrim(nome_urna) <> ''", name="nome_urna"),
        CheckConstraint(_um_de("resultado", (*RESULTADOS_TSE.values(), "outro")), name="resultado"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    ano: Mapped[int] = mapped_column(SmallInteger)
    codigo_eleicao: Mapped[int]
    id_externo: Mapped[int] = mapped_column(BigInteger)
    cargo: Mapped[int] = mapped_column(SmallInteger)
    uf: Mapped[str] = mapped_column(String(2))
    partido: Mapped[str]
    numero: Mapped[str]
    nome_urna: Mapped[str]
    resultado: Mapped[str]
    resultado_bruto: Mapped[int] = mapped_column(SmallInteger)
    parlamentar_id: Mapped[int] = mapped_column(
        ForeignKey("parlamentar.id", ondelete="CASCADE"), index=True
    )
    fonte_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))

    fonte: Mapped[Fonte] = relationship()


class CandidaturaPatrimonio(Base):
    """Eleição ligada pelo CPF de uma âncora, com fontes para os dois arquivos do TSE."""

    __tablename__ = "candidatura_patrimonio"
    __table_args__ = (
        UniqueConstraint("ano", "codigo_eleicao", "uf", "id_externo"),
        UniqueConstraint("parlamentar_id", "ano"),
        CheckConstraint("ano >= 2006", name="ano"),
        CheckConstraint("codigo_eleicao > 0", name="codigo_eleicao"),
        CheckConstraint("id_externo > 0", name="id_externo"),
        CheckConstraint("cargo > 0", name="cargo"),
        CheckConstraint("""uf COLLATE "C" ~ '^[A-Z]{2}$'""", name="uf"),
        CheckConstraint(_um_de("resultado", (*RESULTADOS_TSE.values(), "outro")), name="resultado"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    ano: Mapped[int] = mapped_column(SmallInteger)
    codigo_eleicao: Mapped[int]
    uf: Mapped[str] = mapped_column(String(2))
    id_externo: Mapped[int] = mapped_column(BigInteger)
    cargo: Mapped[int] = mapped_column(SmallInteger)
    resultado: Mapped[str | None]
    resultado_bruto: Mapped[str | None] = mapped_column(Text)
    parlamentar_id: Mapped[int] = mapped_column(ForeignKey("parlamentar.id", ondelete="CASCADE"))
    fonte_candidatura_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))
    fonte_bens_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))

    fonte_candidatura: Mapped[Fonte] = relationship(foreign_keys=[fonte_candidatura_id])
    fonte_bens: Mapped[Fonte] = relationship(foreign_keys=[fonte_bens_id])


class BemDeclarado(Base):
    """Total nominal por tipo de bem. A fonte é o ZIP de bens da candidatura."""

    __tablename__ = "bem_declarado"
    __table_args__ = (
        CheckConstraint(f"valor_centavos BETWEEN 0 AND {MAXIMO_CENTAVOS}", name="valor_centavos"),
    )

    candidatura_id: Mapped[int] = mapped_column(
        ForeignKey("candidatura_patrimonio.id", ondelete="CASCADE"), primary_key=True
    )
    tipo: Mapped[int] = mapped_column(primary_key=True)
    valor_centavos: Mapped[int] = mapped_column(BigInteger)


class IpcaMensal(Base):
    """Variação percentual mensal da série 433 do SGS."""

    __tablename__ = "ipca_mensal"
    __table_args__ = (
        CheckConstraint("mes >= DATE '2006-01-01' AND EXTRACT(DAY FROM mes) = 1", name="mes"),
        CheckConstraint(
            "variacao_percentual > -100 AND variacao_percentual <= 99999.99",
            name="variacao_percentual",
        ),
    )

    mes: Mapped[date] = mapped_column(primary_key=True)
    variacao_percentual: Mapped[Decimal] = mapped_column(Numeric(7, 2))
    fonte_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))

    fonte: Mapped[Fonte] = relationship()


class Proposicao(Base):
    """Um projeto numa Casa: PL, PEC, requerimento...

    A mesma matéria tem id e ementa diferentes em cada Casa (a PEC 18/2025 é 2500080 na Câmara e
    9006525 no Senado): uma linha por Casa, ligadas por sigla, número e ano. O número é inteiro,
    então "00018" e "18" viram 18. A ligação vale para a numeração única das duas Casas, de 2019 em
    diante.

    - id_externo: o id da Câmara; no Senado, o idProcesso (e não o codigoMateria).
    - ementa: no Senado, a do conteudo.ementa ou a do /votacao, nunca a do processo, que não vem.
    - url_inteiro_teor: o urlInteiroTeor da Câmara ou o documento.url do Senado.
    """

    __tablename__ = "proposicao"
    __table_args__ = (
        UniqueConstraint("casa", "id_externo"),
        Index(None, "sigla", "numero", "ano"),
        CheckConstraint(_um_de("casa", CASAS), name="casa"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    casa: Mapped[str]
    id_externo: Mapped[int]
    sigla: Mapped[str]
    numero: Mapped[int]
    ano: Mapped[int]
    ementa: Mapped[str | None]
    apelido: Mapped[str | None]
    url_inteiro_teor: Mapped[str | None]
    fonte_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))

    fonte: Mapped[Fonte] = relationship()


class ProposicaoTema(Base):
    """Tema convertido da classificação oficial, com uma observação própria da fonte."""

    __tablename__ = "proposicao_tema"
    __table_args__ = (
        CheckConstraint(_um_de("tema", tuple(tema.value for tema in TemaId)), name="tema"),
    )

    proposicao_id: Mapped[int] = mapped_column(
        ForeignKey("proposicao.id", ondelete="CASCADE"), primary_key=True
    )
    tema: Mapped[str] = mapped_column(primary_key=True)
    fonte_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))


# Quais proposições cada votação afetou. Na Câmara, a lista proposicoesAfetadas do
# /votacoes/{id}; no Senado, o idProcesso. Nunca o prefixo do id da votação da Câmara: nas
# urgências e nos recursos, ele é o do requerimento, e não o da matéria.
votacao_proposicao = Table(
    "votacao_proposicao",
    Base.metadata,
    Column("votacao_id", ForeignKey("votacao.id", ondelete="CASCADE"), primary_key=True),
    Column(
        "proposicao_id",
        ForeignKey("proposicao.id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    ),
)


class VideoSessao(Base):
    """Registro oficial de vídeo de uma sessão, separado das fontes editoriais."""

    __tablename__ = "video_sessao"
    __table_args__ = (
        UniqueConstraint("casa", "id_externo"),
        CheckConstraint(_um_de("casa", CASAS), name="casa"),
        CheckConstraint("id_externo > 0", name="id_externo"),
        CheckConstraint(f"""url_video COLLATE "C" ~ '^{PADRAO_URL_VIDEO}$'""", name="url_video"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    casa: Mapped[str]
    id_externo: Mapped[int]
    url_video: Mapped[str | None]
    fonte_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))

    fonte: Mapped[Fonte] = relationship()


class Votacao(Base):
    """Uma votação do plenário.

    - id_externo: texto. Na Câmara, "{id}-{sequencial}" ("2637478-26"); no Senado, o
      codigoSessaoVotacao ("7109"), que sozinho é único.
    - resultado e resultado_bruto: saem de normalizar_resultado.

    Não há colunas de total nem de modalidade. No Senado, os totais vêm null nas nominais: conte
    os votos. Nas secretas, a API traz o placar nos totais e Votou na lista; a coleta guarda somente
    matéria, votação e resultado, sem votos individuais. Lista vazia no banco não prova segredo.
    Na Câmara, não há totais na API: consulte /votos nas nominais e nas simbólicas, pois algumas
    simbólicas também publicam registros. Quem não aparece não vira linha. A lista pode incluir
    a presidência (Artigo 17): separe os valores normalizados ao contar votos e presença.
    """

    __tablename__ = "votacao"
    __table_args__ = (
        UniqueConstraint("casa", "id_externo"),
        CheckConstraint(_um_de("casa", CASAS), name="casa"),
        CheckConstraint(_um_de("resultado", RESULTADOS), name="resultado"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    casa: Mapped[str]
    id_externo: Mapped[str]
    data: Mapped[date] = mapped_column(index=True)
    descricao: Mapped[str]
    resultado: Mapped[str]
    resultado_bruto: Mapped[str | None]
    fonte_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))
    video_sessao_id: Mapped[int | None] = mapped_column(
        ForeignKey("video_sessao.id", ondelete="SET NULL")
    )

    fonte: Mapped[Fonte] = relationship()
    video_sessao: Mapped[VideoSessao | None] = relationship()
    proposicoes: Mapped[list[Proposicao]] = relationship(secondary=votacao_proposicao)
    votos: Mapped[list["Voto"]] = relationship(
        back_populates="votacao", cascade="all, delete-orphan", passive_deletes=True
    )


class Voto(Base):
    """Como um parlamentar votou numa votação.

    - valor e valor_bruto: saem de normalizar_voto. O valor_bruto, o código como a Casa publicou,
      só existe para os códigos de CODIGOS_GRAVADOS, e o CHECK garante. Uma ausência (atividade
      parlamentar, licença saúde...) fica nao_votou sem código, igual a qualquer outra; o P-NRV,
      de quem estava presente e não votou, guarda o código.
    - partido e uf: os do dia do voto. O partido muda dentro do mandato.

    A fonte é a da lista de votos, sem trecho: o motivo da ausência também não vai para a fonte.
    """

    __tablename__ = "voto"
    __table_args__ = (
        CheckConstraint(_um_de("valor", VALORES_DE_VOTO), name="valor"),
        CheckConstraint(_um_de("valor_bruto", tuple(CODIGOS_GRAVADOS)), name="valor_bruto"),
    )

    votacao_id: Mapped[int] = mapped_column(
        ForeignKey("votacao.id", ondelete="CASCADE"), primary_key=True
    )
    parlamentar_id: Mapped[int] = mapped_column(ForeignKey("parlamentar.id"), primary_key=True)
    valor: Mapped[str]
    valor_bruto: Mapped[str | None]
    partido: Mapped[str | None]
    uf: Mapped[str | None] = mapped_column(String(2))
    fonte_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))

    votacao: Mapped[Votacao] = relationship(back_populates="votos")
    parlamentar: Mapped[Parlamentar] = relationship()
    fonte: Mapped[Fonte] = relationship()


# --- Os atos do Diário Oficial ---

TIPOS_DE_ATO = ("decreto", "lei", "medida_provisoria", "outro")


class Ato(Base):
    """Um ato publicado no Diário Oficial, identificado pela origem e pelo id que ela fornece.

    A data de publicação delimita o período da coleta. A data de assinatura, quando informada,
    é a que veio da fonte. A página oficial do ato fica em fonte.url_publica.
    """

    __tablename__ = "ato"
    __table_args__ = (
        UniqueConstraint("origem", "id_externo"),
        CheckConstraint(_um_de("tipo", TIPOS_DE_ATO), name="tipo"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    origem: Mapped[str]
    id_externo: Mapped[str]
    tipo: Mapped[str]
    titulo: Mapped[str]
    ementa: Mapped[str | None]
    data_publicacao: Mapped[date] = mapped_column(index=True)
    data_assinatura: Mapped[date | None]
    secao: Mapped[str | None]
    orgao: Mapped[str | None]
    numero: Mapped[str | None]
    fonte_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))

    fonte: Mapped[Fonte] = relationship()


# --- A newsletter: a edição da semana e quem assina ---

ESTADOS_DA_EDICAO = ("rascunho", "publicada")


class Edicao(Base):
    """Uma edição do jornal legislativo: o que o Congresso votou numa semana.

    - inicio e fim: as datas das votações que a edição cobre.
    - estado: nasce rascunho, quando a IA escreve (#22), e vira publicada quando o time revisa.
      Só a edição publicada tem publicada_em, e só ela vai para o site e para o envio (#39).
    """

    __tablename__ = "edicao"
    __table_args__ = (
        CheckConstraint(_um_de("estado", ESTADOS_DA_EDICAO), name="estado"),
        CheckConstraint("(estado = 'publicada') = (publicada_em is not null)", name="publicada_em"),
        CheckConstraint("inicio <= fim", name="periodo"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    titulo: Mapped[str]
    inicio: Mapped[date]
    fim: Mapped[date]
    estado: Mapped[str] = mapped_column(server_default="rascunho")
    publicada_em: Mapped[datetime | None]

    itens: Mapped[list["ItemEdicao"]] = relationship(
        back_populates="edicao",
        order_by="ItemEdicao.ordem",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class ItemEdicao(Base):
    """Uma notícia da edição, na ordem em que aparece, com a fonte obrigatória.

    A fonte é a da afirmação: a newsletter mostra a url_publica dela, quando houver, e a data da
    coleta. Sem fonte, o item não grava (PRODUCT.md: o que não tem fonte fica fora da newsletter).
    """

    __tablename__ = "item_edicao"
    __table_args__ = (UniqueConstraint("edicao_id", "ordem"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    edicao_id: Mapped[int] = mapped_column(ForeignKey("edicao.id", ondelete="CASCADE"))
    ordem: Mapped[int]
    titulo: Mapped[str]
    texto: Mapped[str]
    fonte_id: Mapped[int] = mapped_column(ForeignKey("fonte.id"))
    # Fotografia versionada: ids de matérias/votações/fontes e contagens, sem dados de pessoas.
    fatos: Mapped[dict | None] = mapped_column(JSONB)
    artigo_caminho: Mapped[str | None]

    edicao: Mapped[Edicao] = relationship(back_populates="itens")
    fonte: Mapped[Fonte] = relationship()


class Inscrito(Base):
    """Quem assina: e-mail, data, código de saída e última edição aceita pelo provedor.

    - email: único e em minúsculas. A inscrição (#21) converte antes de gravar; o banco recusa
      maiúscula, para "Pessoa@" e "pessoa@" não virarem duas inscrições.
    - codigo_saida: um uuid que o próprio banco sorteia na inscrição (gen_random_uuid), sem
      relação com o e-mail. Vai no link de sair de cada envio (#39).

    Sair apaga a linha inteira: a inscrição não deixa rastro de quem saiu (DELETE pelo
    codigo_saida, testado em tests/test_modelo.py). Tabela nova que aponte para o inscrito, como
    um registro de envios, apaga junto (ondelete CASCADE).

    O e-mail é dado pessoal (docs/dados-pessoais.md): só sai do banco para o envio. A API, os logs
    e os fixtures citam o inscrito pelo id.
    """

    __tablename__ = "inscrito"
    __table_args__ = (CheckConstraint("email = lower(email)", name="email_minusculo"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(unique=True)
    codigo_saida: Mapped[UUID] = mapped_column(
        unique=True, server_default=text("gen_random_uuid()")
    )
    inscrito_em: Mapped[datetime] = mapped_column(server_default=func.now())
    # Só avança pela ordem de publicação; não é histórico nem confirmação de entrega.
    ultima_edicao_enviada_id: Mapped[int | None] = mapped_column(ForeignKey("edicao.id"))


class LimiteInscricao(Base):
    """Cota global por minuto: sem identificar quem tentou se inscrever."""

    __tablename__ = "limite_inscricao"
    __table_args__ = (
        CheckConstraint("quantidade > 0", name="quantidade_positiva"),
        CheckConstraint("janela = date_trunc('minute', janela)", name="janela_minuto"),
    )

    janela: Mapped[datetime] = mapped_column(primary_key=True)
    quantidade: Mapped[int]


class TentativaPiloto(Base):
    """Primeira conclusão por etapa; o código aleatório só liga respostas do piloto.

    Não há hora, turma, conta ou id sequencial. A tela pode usar o mesmo código nas duas
    etapas ou códigos diferentes; só o primeiro caso produz pares no relatório.
    """

    __tablename__ = "tentativa_piloto"
    __table_args__ = (
        CheckConstraint("etapa IN ('antes', 'depois')", name="etapa_valida"),
        CheckConstraint("acertos >= 0 AND acertos <= 12", name="acertos_validos"),
    )

    participacao: Mapped[UUID] = mapped_column(primary_key=True)
    versao_quiz: Mapped[str] = mapped_column(String(40), primary_key=True)
    etapa: Mapped[str] = mapped_column(primary_key=True)
    acertos: Mapped[int] = mapped_column(SmallInteger)


class LimitePiloto(Base):
    """Cota global do piloto, sem relação com a tentativa ou com a newsletter."""

    __tablename__ = "limite_piloto"
    __table_args__ = (
        CheckConstraint("quantidade > 0", name="quantidade_positiva"),
        CheckConstraint("janela = date_trunc('minute', janela)", name="janela_minuto"),
    )

    janela: Mapped[datetime] = mapped_column(primary_key=True)
    quantidade: Mapped[int]


TAMANHO_CAMINHO_VISITA = 160
PADRAO_CAMINHO_VISITA = r"^/([a-z0-9-]+(/[a-z0-9-]+)*)?$"


class Visita(Base):
    """Contagem de páginas vistas por dia de Brasília, sem identificador de visitante."""

    __tablename__ = "visita"
    __table_args__ = (
        CheckConstraint(f"""caminho COLLATE "C" ~ '{PADRAO_CAMINHO_VISITA}'""", name="caminho"),
        CheckConstraint("quantidade > 0", name="quantidade_positiva"),
    )

    dia: Mapped[date] = mapped_column(primary_key=True)
    caminho: Mapped[str] = mapped_column(String(TAMANHO_CAMINHO_VISITA), primary_key=True)
    quantidade: Mapped[int] = mapped_column(BigInteger, server_default="1")


class LimiteVisita(Base):
    """Janela da cota global, independente das visitas por página."""

    __tablename__ = "limite_visita"
    __table_args__ = (
        CheckConstraint("janela = date_trunc('minute', janela)", name="janela_minuto"),
        CheckConstraint("quantidade > 0", name="quantidade_positiva"),
    )

    janela: Mapped[datetime] = mapped_column(primary_key=True)
    quantidade: Mapped[int] = mapped_column(server_default="1")


class LimiteVisitaPagina(Base):
    """Cota por minuto e caminho público normalizado, sem identificar visitantes."""

    __tablename__ = "limite_visita_pagina"
    __table_args__ = (
        CheckConstraint("janela = date_trunc('minute', janela)", name="janela_minuto"),
        CheckConstraint(f"""caminho COLLATE "C" ~ '{PADRAO_CAMINHO_VISITA}'""", name="caminho"),
        CheckConstraint("quantidade > 0", name="quantidade_positiva"),
    )

    janela: Mapped[datetime] = mapped_column(primary_key=True)
    caminho: Mapped[str] = mapped_column(String(TAMANHO_CAMINHO_VISITA), primary_key=True)
    quantidade: Mapped[int] = mapped_column(server_default="1")


ParteOpiniao = Literal["trilhas", "parlamentares", "jogos", "edicoes"]
PARTES_DA_OPINIAO: tuple[ParteOpiniao, ...] = get_args(ParteOpiniao)
TAMANHO_TEXTO_OPINIAO = 2000


class Opiniao(Base):
    """Opinião sobre o site, sem vínculo com quem enviou."""

    __tablename__ = "opiniao"
    __table_args__ = (
        CheckConstraint("nota BETWEEN 1 AND 5", name="nota"),
        # Cada parte conhecida soma uma vez. Duplicatas, nulos e partes desconhecidas
        # fazem o comprimento do vetor exceder essa soma.
        CheckConstraint(
            "coalesce(array_ndims(partes), 1) = 1 AND cardinality(partes) = ("
            + " + ".join(
                f"CASE WHEN '{parte}' = ANY(partes) THEN 1 ELSE 0 END"
                for parte in PARTES_DA_OPINIAO
            )
            + ")",
            name="partes",
        ),
        CheckConstraint(f"char_length(texto) BETWEEN 1 AND {TAMANHO_TEXTO_OPINIAO}", name="texto"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    criada_em: Mapped[datetime] = mapped_column(server_default=func.now())
    nota: Mapped[int | None] = mapped_column(SmallInteger)
    partes: Mapped[list[ParteOpiniao]] = mapped_column(
        ARRAY(Text), server_default=text("'{}'::text[]")
    )
    texto: Mapped[str] = mapped_column(Text)


class LimiteOpiniao(Base):
    """Contagem global por minuto dos envios de opiniões."""

    __tablename__ = "limite_opiniao"
    __table_args__ = (
        CheckConstraint("janela = date_trunc('minute', janela)", name="janela_minuto"),
        CheckConstraint("quantidade > 0", name="quantidade_positiva"),
    )

    janela: Mapped[datetime] = mapped_column(primary_key=True)
    quantidade: Mapped[int] = mapped_column(server_default="1")
