// biome-ignore-all lint/a11y/noRedundantRoles: o Safari tira o papel de lista das listas sem marcador, e o VoiceOver deixa de dizer quantos itens elas têm.
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { classes } from "@/lib/classes";
import { semCliqueDuplo } from "@/lib/clique";
import type { QuizNaPagina } from "@/lib/conteudo";
import { lerSituacaoDoPiloto } from "@/lib/envio-do-piloto";
import { classeDaFita } from "@/lib/formatar";
import { JOGO_DAS_COMISSOES } from "@/lib/jogo/comissoes";
import { TRILHA_DO_JOGO } from "@/lib/jogo/trilha";
import {
	comecarComoOutraPessoa,
	comecarPiloto,
	concluirEtapa,
	encerrarParticipacao,
	etapaFeita,
	type NomeDaEtapa,
	type Piloto,
	QUIZ_DO_ANTES,
	TRILHA_DO_PILOTO,
	usePiloto,
} from "@/lib/piloto";
import {
	esquecerEnvio,
	type SituacaoDoEnvio,
	situacaoDoEnvio,
	tentarDeNovo,
	useEnvioDoPiloto,
} from "@/lib/reenvio-do-piloto";
import { idDoQuizFinal } from "@/lib/respostas-do-quiz";
import { LinkDeAcao } from "./acao-de-texto";
import { BOTAO_CONTINUAR, SETA_DO_BOTAO } from "./botao-continuar";
import { FaixaDeInformacoes } from "./faixa-de-informacoes";
import { LugarDoBotao } from "./lugar-do-botao";
import { MarcaDeLido } from "./marca-de-lido";
import { type PartesDoQuiz, Quiz } from "./quiz";
import { Reservas } from "./reservas";

/*
 * O piloto na tela (docs/medicao-do-piloto.md): a página /piloto, com o antes,
 * e o quiz final, que vira o depois para quem fez o antes neste navegador. As
 * duas usam o palco do quiz (components/quiz.tsx). O que o navegador guarda do
 * piloto fica em lib/piloto.ts.
 *
 * Só o site com a API (o API_URL do build) tem o piloto: sem ela, a página
 * avisa, e o quiz final é o de sempre. A tela nunca mostra o total de acertos,
 * e o código do piloto não aparece nela.
 */

const ABERTURA =
	"O que você já sabe sobre como nasce uma lei? Responda a 12 perguntas antes de ler a trilha. Depois dos seis artigos, responda às mesmas perguntas no quiz final. Só então você vê as respostas certas, as explicações e as fontes oficiais.";

const NOTAS = [
	"A participação é opcional e só para quem tem 18 anos ou mais. Qualquer pessoa pode ler a trilha e fazer o quiz final sem enviar resultados.",
	"Ao fim de cada etapa, o site envia o total de acertos, a etapa, a versão do quiz e um código aleatório. O mesmo código permite comparar os dois resultados. As opções que você marcou ficam neste navegador.",
	"Use o mesmo navegador nas duas etapas. Se outras pessoas usam este aparelho, abra uma janela anônima e feche-a só depois do quiz final.",
] as const;

const CONCLUIDO =
	"Você já concluiu as duas etapas neste navegador. Obrigado por participar!";
const FALHA_NA_CONSULTA =
	"Não foi possível verificar se o site pode receber seu resultado.";
const SEM_ENVIO = {
	fechado:
		"Acompanhe como uma ideia vira lei em seis artigos curtos. No quiz final, responda a 12 perguntas e confira as explicações e as fontes oficiais sem enviar seu resultado.",
	indisponivel: `${FALHA_NA_CONSULTA} Tente de novo mais tarde ou siga para a trilha e o quiz final.`,
	"sem-api":
		"O envio de resultados não está disponível neste endereço. Você pode ler a trilha e fazer o quiz final.",
};
const OUTRA_PESSOA =
	"Outra pessoa usou este navegador? Começar do zero apaga daqui as marcas de leitura, as respostas dos quizzes e os dados da participação. Não dá para desfazer.";
const PRONTO = "Pronto! Você começou do zero neste navegador.";
const FIM_DO_ANTES =
	"Agora leia os seis artigos da trilha. No fim do último, responda às mesmas perguntas no quiz final e confira a explicação e a fonte oficial de cada resposta.";
const SEGUNDA_ETAPA =
	"Na segunda etapa, você responde às mesmas 12 perguntas. Vale a primeira resposta de cada uma. Ao terminar, o site tenta enviar o total de acertos, a etapa e a versão do quiz com o mesmo código aleatório.";

/** A linha do envio de cada etapa, com o que a API respondeu. */
const ENVIANDO = {
	antes: "Enviando a primeira etapa…",
	depois: "Enviando a segunda etapa…",
} as const;
const RECEBIDA = {
	antes: "Recebemos a primeira etapa.",
	depois: "Recebemos a segunda etapa. Obrigado por participar!",
} as const;
const ENCERRADO_NO_ENVIO =
	"Esta etapa não foi enviada. Você pode continuar estudando sem enviar resultados.";
const FORA_DO_AR =
	"Não conseguimos enviar agora. O site guarda a etapa neste navegador e tenta de novo daqui a pouco.";
const SEM_CONEXAO =
	"Sem conexão, a etapa não foi enviada. Ela fica guardada neste navegador e sai quando a internet voltar.";
const RECUSADO =
	"Não deu para enviar esta etapa, e o site não vai tentar de novo. As suas respostas continuam aqui.";

function textoDoEnvio(etapa: NomeDaEtapa, situacao: SituacaoDoEnvio): string {
	switch (situacao.tipo) {
		case "enviando":
			return ENVIANDO[etapa];
		case "recebida":
			return RECEBIDA[etapa];
		case "encerrado":
			return ENCERRADO_NO_ENVIO;
		case "recusado":
			return RECUSADO;
		case "fora-do-ar":
			return FORA_DO_AR;
		case "sem-conexao":
			return SEM_CONEXAO;
		case "limite": {
			const { segundos } = situacao;
			const quando =
				segundos === undefined
					? "um minuto"
					: segundos === 1
						? "1 segundo"
						: `${segundos} segundos`;
			return `Muitos envios neste minuto. O site tenta de novo em ${quando}.`;
		}
	}
}

/**
 * A linha do envio de uma etapa, embaixo do título, como a da folha da
 * newsletter: "Enviando…" na letra pequena, a resposta numa frase e o erro em
 * negrito. O leitor de tela ouve cada mudança pelo aviso do palco, e o foco não
 * sai de onde está. Sem resposta da API, o "Tentar de novo" manda na hora.
 * Depois da falha, ele fica no lugar, desligado, enquanto um pedido espera, o
 * do botão ou o que o site manda sozinho: não pisca a cada tentativa nem perde
 * o foco. Quando ele sai com o foco, o foco passa para a frase, logo acima.
 */
function LinhaDoEnvio({
	etapa,
	situacao,
	avisar,
}: {
	etapa: NomeDaEtapa;
	situacao: SituacaoDoEnvio;
	avisar: (texto: string) => void;
}) {
	const texto = textoDoEnvio(etapa, situacao);
	const frase = useRef<HTMLParagraphElement>(null);
	const enviando = situacao.tipo === "enviando";
	const semResposta =
		situacao.tipo === "fora-do-ar" || situacao.tipo === "sem-conexao";
	// Se o pedido que espera agora vem depois de uma falha. A resposta da API e
	// o limite, que não tem "Tentar de novo", apagam a falha.
	const [depoisDaFalha, setDepoisDaFalha] = useState(false);
	if (semResposta && !depoisDaFalha) {
		setDepoisDaFalha(true);
	} else if (!semResposta && !enviando && depoisDaFalha) {
		setDepoisDaFalha(false);
	}

	useEffect(() => {
		avisar(texto);
	}, [avisar, texto]);

	// O botão sai quando a API responde: com o foco nele, o foco vai para a frase.
	const guardarOFoco = useCallback((botao: HTMLButtonElement | null) => {
		if (!botao) {
			return;
		}
		return () => {
			if (document.activeElement === botao) {
				frase.current?.focus();
			}
		};
	}, []);

	return (
		<div className="piloto-envio">
			<p
				ref={frase}
				tabIndex={-1}
				className={
					enviando
						? "rotulo piloto-enviando"
						: situacao.tipo === "recebida"
							? "piloto-linha"
							: "ainda-nao"
				}
			>
				{texto}
			</p>
			{/* Desligado, ele não manda outro pedido: o envio já não sai duas
			    vezes ao mesmo tempo (lib/reenvio-do-piloto.ts). */}
			{(semResposta || (enviando && depoisDaFalha)) && (
				<button
					ref={guardarOFoco}
					type="button"
					aria-disabled={enviando || undefined}
					onClick={semCliqueDuplo(tentarDeNovo)}
					className="acao-de-texto"
				>
					Tentar de novo
				</button>
			)}
		</div>
	);
}

/** Os textos do botão da abertura. O lugar dele guarda a altura do mais alto. */
const TEXTOS_DO_BOTAO = ["Começar", "Continuar", "Ir para a trilha"] as const;

/** As três etapas, na ordem: o antes, a trilha e o depois, no quiz final. */
const PASSOS = ["Antes da trilha", "Os seis artigos", "O quiz final"] as const;

const AGORA = "Você está aqui";
const FEITO = "Feito";

/** O estado de cada passo, em palavras. */
function estadosDosPassos(piloto: Piloto): readonly (string | undefined)[] {
	if (
		piloto.fase === "concluido" ||
		(piloto.fase === "participando" && etapaFeita(piloto.depois))
	) {
		return [FEITO, FEITO, FEITO];
	}
	if (piloto.fase === "participando" && etapaFeita(piloto.antes)) {
		return [FEITO, AGORA];
	}
	return [AGORA];
}

/**
 * Os três passos do piloto, numa lista entre fios, como a das folhas da trilha
 * (components/folhas-da-trilha.tsx): o número pequeno na fita da posição, o
 * nome em maiúsculas e o estado em palavras. O feito leva o visto no número, e
 * o da vez, o fio grosso de tinta do lado. A linha do estado guarda a altura
 * da frase, e nada muda de altura quando ela chega, depois que o JavaScript
 * carrega.
 */
function Passos({ estados }: { estados: readonly (string | undefined)[] }) {
	return (
		<ol role="list" aria-label="Passos da atividade" className="piloto-passos">
			{PASSOS.map((nome, indice) => (
				<li
					key={nome}
					className={classes(
						classeDaFita(indice + 1),
						estados[indice] === AGORA && "aqui",
					)}
				>
					<span aria-hidden="true" className="numeral">
						{indice + 1}
						{estados[indice] === FEITO && (
							<MarcaDeLido className="visto-no-numero" />
						)}
					</span>
					<span className="titulo">{nome}</span>
					<strong className="detalhe grid">
						<Reservas frases={[AGORA, FEITO]} />
						<span className="col-start-1 row-start-1">
							{estados[indice] ?? ""}
						</span>
					</strong>
				</li>
			))}
		</ol>
	);
}

/** Os dois caminhos educativos já vêm no HTML, inclusive sem JavaScript. */
function estudoSemEnvio(trilha: string, situacao: keyof typeof SEM_ENVIO) {
	const params = { trilha };
	return (
		<>
			<p className="abertura">{SEM_ENVIO[situacao]}</p>
			<div className="quiz-fim-acoes">
				<Link to="/trilhas/$trilha" params={params} className={BOTAO_CONTINUAR}>
					Ir para a trilha{" "}
					<ArrowRight
						aria-hidden="true"
						className={SETA_DO_BOTAO}
						strokeWidth={2.5}
					/>
				</Link>
				<LinkDeAcao
					to="/trilhas/$trilha/quiz-final"
					params={params}
					texto="Ir para o quiz final"
				/>
			</div>
		</>
	);
}

export function PilotoSemColeta({
	pagina,
	situacao,
}: {
	pagina: QuizNaPagina;
	situacao: "fechado" | "indisponivel";
}) {
	return (
		<Quiz
			{...pagina}
			titulo="Antes da trilha"
			quiz={QUIZ_DO_ANTES}
			soOPalco
			abertura={() => estudoSemEnvio(pagina.trilha.slug, situacao)}
		/>
	);
}

/**
 * A página do piloto, /piloto: a primeira etapa, antes da trilha. É o palco do
 * quiz, com as perguntas do quiz final sem a resposta certa, a abertura com os
 * passos e as notas, e o fim que chama para a trilha. Uma pessoa que senta
 * depois de outra no mesmo computador pode começar do zero.
 */
export function PaginaDoPiloto({
	pagina,
	comApi,
}: {
	/** O quiz final da trilha do piloto, com as perguntas e a certa de cada uma. */
	pagina: QuizNaPagina;
	/** Se o site tem o endereço da API (o API_URL do build). */
	comApi: boolean;
}) {
	const piloto = usePiloto();
	const envio = useEnvioDoPiloto(comApi);
	// Se a pessoa acabou de apagar tudo: o "Pronto" fica no lugar do botão.
	const [zerou, setZerou] = useState(false);
	const pronto = useRef<HTMLSpanElement>(null);
	const { trilha } = pagina;
	const encerrado = piloto.fase === "encerrado";
	const envioDoAntes = comApi
		? situacaoDoEnvio("antes", piloto, envio)
		: undefined;
	// Na abertura, o envio do antes aparece enquanto ele não sai e, nesta visita,
	// com a resposta da API.
	const envioNaAbertura =
		piloto.fase === "participando" &&
		(piloto.antes.situacao === "pendente" ||
			envio.desfechos.antes !== undefined);
	const respondeOAntes =
		piloto.fase === "fora" ||
		(piloto.fase === "participando" && !etapaFeita(piloto.antes));

	// O foco vai para o "Pronto", que toma o lugar do botão que sumiu.
	useEffect(() => {
		if (zerou) {
			pronto.current?.focus();
		}
	}, [zerou]);

	function atividade({
		comecar,
		respondidas,
		hidratado,
		avisar,
	}: PartesDoQuiz) {
		// Fora do piloto, o "Começar" sorteia o código; com o antes começado,
		// ele só continua.
		function comecarOAntes() {
			setZerou(false);
			comecarPiloto();
			comecar();
		}

		return (
			<>
				<p className="abertura">{ABERTURA}</p>
				<FaixaDeInformacoes>
					<span>12 perguntas</span>
					<span>Duas etapas</span>
					<span>Sem nome e sem e-mail</span>
				</FaixaDeInformacoes>
				<Passos estados={estadosDosPassos(piloto)} />
				{respondeOAntes && (
					<div className="piloto-notas">
						{NOTAS.map((nota) => (
							<p key={nota}>{nota}</p>
						))}
					</div>
				)}
				{piloto.fase === "concluido" ? (
					<p className="piloto-situacao">{CONCLUIDO}</p>
				) : (
					envioNaAbertura &&
					envioDoAntes && (
						<LinhaDoEnvio
							etapa="antes"
							situacao={envioDoAntes}
							avisar={avisar}
						/>
					)
				)}
				{/* O botão só aparece depois que o JavaScript carrega: o servidor
				    não sabe em que etapa a pessoa está. O lugar dele guarda a
				    altura do texto mais alto que ele pode ter. */}
				<LugarDoBotao textos={TEXTOS_DO_BOTAO} className="quiz-comeco">
					{hidratado &&
						(respondeOAntes ? (
							<button
								type="button"
								onClick={semCliqueDuplo(comecarOAntes)}
								className={BOTAO_CONTINUAR}
							>
								{piloto.fase === "participando" && respondidas > 0
									? "Continuar"
									: "Começar"}{" "}
								<ArrowRight
									aria-hidden="true"
									className={SETA_DO_BOTAO}
									strokeWidth={2.5}
								/>
							</button>
						) : (
							<Link
								to="/trilhas/$trilha"
								params={{ trilha: trilha.slug }}
								className={BOTAO_CONTINUAR}
							>
								Ir para a trilha{" "}
								<ArrowRight
									aria-hidden="true"
									className={SETA_DO_BOTAO}
									strokeWidth={2.5}
								/>
							</Link>
						))}
				</LugarDoBotao>
				{respondeOAntes && (
					<LinkDeAcao
						to="/trilhas/$trilha"
						params={{ trilha: trilha.slug }}
						texto="Ir para a trilha sem participar"
					/>
				)}
				<noscript>
					<p className="ainda-nao">
						Para participar, ative o JavaScript no navegador. Você pode seguir
						direto para a trilha sem enviar resultados.
					</p>
				</noscript>
			</>
		);
	}

	function abertura(partes: PartesDoQuiz) {
		// Um pedido da pessoa anterior que ainda espera a API não segura o da próxima.
		function zerar() {
			comecarComoOutraPessoa();
			esquecerEnvio();
			setZerou(true);
			partes.avisar(PRONTO);
		}

		return (
			<>
				{comApi && !encerrado
					? atividade(partes)
					: estudoSemEnvio(trilha.slug, comApi ? "fechado" : "sem-api")}
				<p className="piloto-outra-pessoa">{OUTRA_PESSOA}</p>
				{/* A linha guarda a altura do botão, que só aparece com JavaScript.
				    Depois do clique, o "Pronto" fica no lugar dele, com o foco. */}
				<div className="recomeco piloto-recomeco text-pretty">
					{zerou ? (
						<span ref={pronto} tabIndex={-1} className="piloto-pronto">
							{PRONTO}
						</span>
					) : (
						partes.hidratado && (
							<button
								type="button"
								onClick={semCliqueDuplo(zerar)}
								className="acao-de-texto"
							>
								Começar como outra pessoa
							</button>
						)
					)}
				</div>
			</>
		);
	}

	function fim({ comecar, avisar }: PartesDoQuiz) {
		return (
			<div className="quiz-fim">
				{/* Com a letra grande, o título cresce até "TERMINOU" encostar nas
				    margens, no tamanho do fim do quiz (o letra-com-teto do
				    index.css). */}
				<h2
					tabIndex={-1}
					className="titulo-condensado letra-com-teto [--palavra:4.8]"
				>
					Você terminou a primeira etapa.
				</h2>
				{envioDoAntes && (
					<LinhaDoEnvio etapa="antes" situacao={envioDoAntes} avisar={avisar} />
				)}
				<p className="quiz-fim-texto">{FIM_DO_ANTES}</p>
				<div className="quiz-fim-acoes text-pretty">
					<Link
						to="/trilhas/$trilha/$artigo"
						params={{ trilha: trilha.slug, artigo: trilha.artigos[0].slug }}
						className={BOTAO_CONTINUAR}
					>
						Começar a trilha{" "}
						<ArrowRight
							aria-hidden="true"
							className={SETA_DO_BOTAO}
							strokeWidth={2.5}
						/>
					</Link>
					{/* Com o piloto encerrado, não há mais o que medir: a pessoa pode
					    rever as respostas, com a certa de cada pergunta. */}
					{encerrado && (
						<button
							type="button"
							onClick={semCliqueDuplo(comecar)}
							className={classes(BOTAO_CONTINUAR, "vazado")}
						>
							Rever as respostas{" "}
							<ArrowRight
								aria-hidden="true"
								className={SETA_DO_BOTAO}
								strokeWidth={2.5}
							/>
						</button>
					)}
				</div>
			</div>
		);
	}

	return (
		<Quiz
			{...pagina}
			titulo="Antes da trilha"
			quiz={QUIZ_DO_ANTES}
			etapa={encerrado ? undefined : "antes"}
			aoTerminar={(acertos) => concluirEtapa("antes", acertos)}
			abertura={abertura}
			fim={fim}
			soOPalco
		/>
	);
}

/**
 * O quiz final. Para quem fez o antes neste navegador, ele é o depois: uma
 * linha embaixo do título diz que é a segunda etapa, vale a primeira resposta
 * de cada pergunta, e a última resposta conclui a etapa, que sai para a API.
 * Depois, a linha diz como foi o envio. Com o antes pela metade, a linha manda
 * terminar o antes, e o quiz não mede nada. Para todo o resto, é o quiz de
 * sempre.
 */
export function QuizFinal({
	pagina,
	comApi,
}: {
	pagina: QuizNaPagina;
	/** Se o site tem o endereço da API (o API_URL do build). */
	comApi: boolean;
}) {
	const piloto = usePiloto();
	const doPiloto = comApi && pagina.trilha.slug === TRILHA_DO_PILOTO;
	const participando =
		doPiloto && piloto.fase === "participando" ? piloto : undefined;
	// Só quem já participa consulta a situação. O quiz abre na hora e o reenvio
	// de uma etapa antiga espera a consulta da participação atual.
	const codigo = participando?.participacao;
	const [consulta, setConsulta] = useState<{
		codigo: string;
		situacao: "aberto" | "indisponivel";
	}>();
	useEffect(() => {
		if (!codigo) {
			return;
		}
		let atual = true;
		void lerSituacaoDoPiloto().then((situacao) => {
			if (!atual) {
				return;
			}
			if (situacao === "fechado") {
				encerrarParticipacao(codigo);
			} else {
				setConsulta({ codigo, situacao });
			}
		});
		return () => {
			atual = false;
		};
	}, [codigo]);
	const situacao = consulta?.codigo === codigo ? consulta?.situacao : undefined;
	// Uma falha de conexão preserva os envios e as tentativas automáticas.
	const envio = useEnvioDoPiloto(situacao !== undefined);
	const noDepois =
		participando !== undefined &&
		etapaFeita(participando.antes) &&
		!etapaFeita(participando.depois);
	const antesPelaMetade =
		participando !== undefined && !etapaFeita(participando.antes);
	const envioDoDepois = doPiloto
		? situacaoDoEnvio("depois", piloto, envio)
		: undefined;
	// O envio do depois aparece enquanto ele não sai e, nesta visita, com a
	// resposta da API. O 410 do antes, mandado daqui, também encerra o depois.
	const comEnvio =
		envioDoDepois !== undefined &&
		(participando?.depois.situacao === "pendente" ||
			envio.desfechos.depois !== undefined ||
			envio.desfechos.antes === "encerrado");

	const aviso = situacao === "indisponivel" ? `${FALHA_NA_CONSULTA} ` : "";
	const linha =
		codigo && !situacao ? (
			<p className="piloto-linha">
				Verificando se o site pode receber seu resultado…
			</p>
		) : noDepois ? (
			<p className="piloto-linha">
				{aviso}
				{SEGUNDA_ETAPA}
			</p>
		) : antesPelaMetade ? (
			<p className="piloto-linha">
				{aviso}Para participar, termine a primeira etapa em{" "}
				<Link to="/piloto">Antes da trilha</Link>. Você também pode fazer este
				quiz sem enviar resultados.
			</p>
		) : comEnvio ? (
			({ avisar }: PartesDoQuiz) => (
				<LinhaDoEnvio etapa="depois" situacao={envioDoDepois} avisar={avisar} />
			)
		) : undefined;

	// A chave zera o quiz quando a pessoa passa para o de outra trilha.
	return (
		<Quiz
			key={pagina.trilha.slug}
			{...pagina}
			titulo="Quiz final"
			quiz={idDoQuizFinal(pagina.trilha.slug)}
			etapa={noDepois ? "depois" : undefined}
			aoTerminar={
				noDepois ? (acertos) => concluirEtapa("depois", acertos) : undefined
			}
			linha={linha}
			depoisDoFim={
				pagina.trilha.slug === TRILHA_DO_JOGO ? <ChamadaDoJogo /> : undefined
			}
		/>
	);
}

/**
 * O convite para o Jogo das Comissões, no fim do quiz final da trilha do
 * processo legislativo: o jogo continua a trilha, fora dela, e nada do que a
 * pessoa faz ali muda a medição do piloto (docs/jogo-das-comissoes.md). O link
 * vai direto ao jogo, e não à lista de /jogos: a medição conta os cliques daqui
 * até o jogo, e a lista seria um passo a mais no meio dela.
 */
function ChamadaDoJogo() {
	return (
		<Link
			to="/jogos/$jogo"
			params={{ jogo: JOGO_DAS_COMISSOES }}
			className={classes(BOTAO_CONTINUAR, "vazado")}
		>
			Jogar o Jogo das Comissões
		</Link>
	);
}
