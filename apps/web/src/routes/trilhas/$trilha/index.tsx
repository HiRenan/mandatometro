// biome-ignore-all lint/a11y/noRedundantRoles: o Safari tira o papel de lista das listas sem marcador, e o VoiceOver deixa de dizer quantos itens elas têm.
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { Aviso, useAviso } from "@/components/aviso";
import { AzulejoGrande, Painel } from "@/components/azulejo";
import { BOTAO_CONTINUAR, SETA_DO_BOTAO } from "@/components/botao-continuar";
import { Caminho } from "@/components/caminho";
import { ChamadaDoQuiz } from "@/components/chamada-do-quiz";
import { FaixaDeInformacoes } from "@/components/faixa-de-informacoes";
import { Infografico } from "@/components/infografico";
import { LugarDoBotao } from "@/components/lugar-do-botao";
import { MarcaDeLido } from "@/components/marca-de-lido";
import { Palavras } from "@/components/palavras";
import { azulejoDaPosicao, sementeDe } from "@/lib/azulejos";
import { classes } from "@/lib/classes";
import { semCliqueDuplo } from "@/lib/clique";
import { buscarTrilha } from "@/lib/conteudo";
import { classeDaFita, fraseDoProgresso, plural } from "@/lib/formatar";
import { metaDaPagina, metaSemPagina } from "@/lib/meta";
import { etapaFeita, TRILHA_DO_PILOTO, usePiloto } from "@/lib/piloto";
import {
	contarLidos,
	contextoDoProgresso,
	idDoArtigo,
	lerLidos,
	podeRestaurarLidos,
	primeiroNaoLido,
	recomecarTrilha,
	restaurarLidos,
	useArtigosLidos,
	useContextoDoProgresso,
} from "@/lib/progresso";
import { contarRespondidas } from "@/lib/quiz";
import {
	idDoQuiz,
	idDoQuizFinal,
	useRespostasDoQuiz,
} from "@/lib/respostas-do-quiz";

export const Route = createFileRoute("/trilhas/$trilha/")({
	loader: ({ params }) => buscarTrilha({ data: { trilha: params.trilha } }),
	// Trocar de trilha pela busca também encerra a chance de desfazer o recomeço.
	remountDeps: ({ params }) => params.trilha,
	head: ({ loaderData: trilha, match }) => ({
		meta: trilha
			? metaDaPagina({ titulo: trilha.titulo, descricao: trilha.descricao })
			: metaSemPagina(match),
	}),
	component: PaginaDaTrilha,
});

// Os textos do botão de continuar: o da primeira visita, o de quem já leu algum
// artigo da trilha e os da trilha terminada. Ela leva ao quiz, depois ao quiz
// final e, com os dois respondidos ou numa trilha sem quiz, às outras trilhas.
const COMECAR = "Começar pelo primeiro artigo";
const continuarEm = (titulo: string) => `Continuar de onde parou: ${titulo}`;
const RESPONDER_O_QUIZ = "Responder o quiz da trilha";
const RESPONDER_O_QUIZ_FINAL = "Responder o quiz final";
const VER_AS_TRILHAS = "Ver as outras trilhas";

/**
 * O texto do botão e a seta. O espaço antes da seta: com a letra grande, quando
 * ela desce sozinha, começa alinhada com o texto (o SETA_DO_BOTAO).
 */
function ComSeta({ children }: { children: string }) {
	return (
		<>
			{children}{" "}
			<ArrowRight
				aria-hidden="true"
				className={SETA_DO_BOTAO}
				strokeWidth={2.5}
			/>
		</>
	);
}

function ConviteAntesDeLer() {
	const piloto = usePiloto();
	const continuar = piloto.fase === "participando" && !etapaFeita(piloto.antes);
	if (!continuar && piloto.fase !== "fora") return null;
	return (
		<Link
			to="/piloto"
			preload={false}
			className="acao-de-texto -my-[0.9375rem]"
		>
			<span>
				{continuar
					? "Continuar o quiz opcional (18+)"
					: "Quiz antes de ler (opcional, 18+)"}
			</span>
		</Link>
	);
}

function PaginaDaTrilha() {
	const trilha = Route.useLoaderData();
	const lidos = useArtigosLidos();
	const contexto = useContextoDoProgresso();
	const respostas = useRespostasDoQuiz(idDoQuiz(trilha.slug));
	const doQuizFinal = useRespostasDoQuiz(idDoQuizFinal(trilha.slug));
	// As marcas que o "Recomeçar a trilha" apagou, para o "Desfazer". Valem até a
	// pessoa sair da página ou trocar de sessão.
	const [marcasDoRecomeco, setApagadas] = useState<string[] | null>(null);
	const apagadas =
		marcasDoRecomeco && podeRestaurarLidos(marcasDoRecomeco, contexto)
			? marcasDoRecomeco
			: null;
	const { aviso, avisar } = useAviso();
	const total = trilha.artigos.length;
	const quantosLidos = contarLidos(trilha.artigos, lidos);
	const mostrarConvite =
		trilha.slug === TRILHA_DO_PILOTO &&
		quantosLidos === 0 &&
		!apagadas &&
		Object.keys(respostas).length === 0 &&
		Object.keys(doQuizFinal).length === 0;
	const ondeParou = primeiroNaoLido(trilha.artigos, lidos);
	const minutos = trilha.artigos.reduce(
		(soma, artigo) => soma + artigo.minutos,
		0,
	);
	// Com a trilha terminada, o botão leva ao quiz enquanto falta alguma resposta,
	// contada como na página do quiz, e depois ao quiz final, do mesmo jeito.
	const faltaOQuiz =
		trilha.quiz !== undefined &&
		contarRespondidas(trilha.quiz.perguntasSemACerta, respostas) <
			trilha.quiz.perguntasSemACerta.length;
	const faltaOQuizFinal =
		trilha.quizFinal !== undefined &&
		contarRespondidas(trilha.quizFinal.perguntasSemACerta, doQuizFinal) <
			trilha.quizFinal.perguntasSemACerta.length;
	// Os textos que o botão de continuar pode ter nesta trilha: o servidor manda
	// o primeiro, e o navegador troca pelo do artigo em que a pessoa parou ou,
	// com a trilha terminada, pelo do quiz, o do quiz final ou o das outras
	// trilhas.
	const textosDoBotao = [
		COMECAR,
		...trilha.artigos.map((artigo) => continuarEm(artigo.titulo)),
		...(trilha.quiz ? [RESPONDER_O_QUIZ] : []),
		...(trilha.quizFinal ? [RESPONDER_O_QUIZ_FINAL] : []),
		VER_AS_TRILHAS,
	];
	const progresso =
		quantosLidos === 0 && apagadas
			? "Você recomeçou a trilha."
			: fraseDoProgresso(quantosLidos, total);

	function recomecar() {
		if (contexto !== contextoDoProgresso()) return;
		setApagadas(recomecarTrilha(trilha.slug));
		avisar("Você recomeçou a trilha.");
	}

	function desfazer() {
		if (!apagadas || !podeRestaurarLidos(apagadas, contextoDoProgresso()))
			return;
		restaurarLidos(apagadas);
		setApagadas(null);
		avisar(fraseDoProgresso(contarLidos(trilha.artigos, lerLidos()), total));
	}

	// O mesmo botão faz as duas coisas, e o foco fica nele quando uma vira a outra.
	// Num clique duplo, o segundo clique fica de fora (lib/clique.ts).
	const acao = apagadas
		? { texto: "Desfazer", fazer: desfazer }
		: quantosLidos > 0
			? { texto: "Recomeçar a trilha", fazer: recomecar }
			: undefined;

	return (
		// A partir de 1400 px, o caminho da trilha fica numa coluna à direita dos
		// artigos. Abaixo disso, ele vem depois deles, que é também a ordem do HTML.
		<div
			className={classes(
				"pagina-da-trilha",
				trilha.infografico && "com-caminho",
			)}
		>
			<section className="cartaz cartaz-medio">
				{/* Cada trilha tem o seu painel: a semente sai do endereço dela. */}
				<Painel
					semente={sementeDe(trilha.slug)}
					colunas={4}
					quantas={64}
					className="mural"
					sozinho
				/>
				<Caminho trilha={trilha} naTrilha />
				{/* Com a letra grande, o título cresce até "CONSTITUIÇÃO", a palavra
				    mais larga dos títulos das trilhas, encostar nas margens (o
				    letra-com-teto do index.css). As palavras tombam no lugar uma a uma:
				    o leitor de tela lê o título corrido, pelo aria-label. */}
				<h1
					aria-label={trilha.titulo}
					className="titulo-condensado letra-com-teto [--palavra:5.66]"
				>
					<span aria-hidden="true" className="caixa">
						<Palavras texto={trilha.titulo} />
					</span>
				</h1>
				<div className="cartaz-pe">
					<p className="abertura">{trilha.descricao}</p>
					{/* O "Recomeçar a trilha" fica embaixo da descrição, com a linha
					    reservada desde o HTML do servidor. Ali, ele não muda de lugar
					    quando vira "Desfazer", e nada aparece no lugar dele: o botão de
					    continuar, que muda de texto, fica na outra coluna e, no celular,
					    embaixo. Num clique duplo, o segundo clique fica de fora
					    (lib/clique.ts) e, se passasse, cairia no mesmo botão. */}
					<div className="recomeco text-pretty">
						{mostrarConvite && <ConviteAntesDeLer />}
						{acao && (
							<button
								type="button"
								onClick={semCliqueDuplo(acao.fazer)}
								className="acao-de-texto"
							>
								{acao.texto}
							</button>
						)}
					</div>
					<div className="cartaz-acao">
						{/* A linha do progresso tem a altura reservada desde o HTML do
						    servidor: quando o progresso aparece, depois da hidratação, o
						    botão fica no lugar. */}
						<p className="progresso rotulo">{progresso}</p>
						{/* O lugar do botão guarda a altura do texto mais alto que ele pode
						    ter: no celular, a faixa e a lista dos artigos não sobem nem
						    descem quando o texto dele troca e ganha ou perde uma linha. */}
						<LugarDoBotao textos={textosDoBotao}>
							{ondeParou ? (
								<Link
									to="/trilhas/$trilha/$artigo"
									params={{ trilha: trilha.slug, artigo: ondeParou.slug }}
									className={BOTAO_CONTINUAR}
								>
									<ComSeta>
										{quantosLidos > 0 ? continuarEm(ondeParou.titulo) : COMECAR}
									</ComSeta>
								</Link>
							) : faltaOQuiz ? (
								<Link
									to="/trilhas/$trilha/quiz"
									params={{ trilha: trilha.slug }}
									className={BOTAO_CONTINUAR}
								>
									<ComSeta>{RESPONDER_O_QUIZ}</ComSeta>
								</Link>
							) : faltaOQuizFinal ? (
								<Link
									to="/trilhas/$trilha/quiz-final"
									params={{ trilha: trilha.slug }}
									className={BOTAO_CONTINUAR}
								>
									<ComSeta>{RESPONDER_O_QUIZ_FINAL}</ComSeta>
								</Link>
							) : (
								<Link to="/trilhas" className={BOTAO_CONTINUAR}>
									<ComSeta>{VER_AS_TRILHAS}</ComSeta>
								</Link>
							)}
						</LugarDoBotao>
					</div>
				</div>
				<FaixaDeInformacoes>
					<span>{plural(total, "artigo", "artigos")}</span>
					<span>{minutos} min de leitura</span>
					<span>Fonte oficial em cada explicação</span>
				</FaixaDeInformacoes>
				<Aviso texto={aviso} />
			</section>

			<section aria-label="Artigos da trilha" className="artigos">
				<ol role="list" className="linhas">
					{trilha.artigos.map((artigo, indice) => {
						const posicao = indice + 1;
						const lido = lidos.has(idDoArtigo(artigo));
						const parouAqui =
							quantosLidos > 0 && ondeParou?.slug === artigo.slug;
						const estado = parouAqui ? "Continue daqui" : lido ? "Lido" : "";
						return (
							<li
								key={artigo.slug}
								className={classes("linha revelar", classeDaFita(posicao))}
							>
								<span aria-hidden="true" className="numeral">
									{posicao}
									{lido && <MarcaDeLido className="visto-no-numero" />}
								</span>
								<div className="linha-texto">
									{/* Com a letra grande, o título cresce até "FUNDAMENTAIS?", a
									    palavra mais larga dos títulos dos artigos, encostar nas
									    bordas da folha (o letra-com-teto do index.css). A folha
									    inteira leva ao artigo: a área do link cobre a folha. */}
									<h2 className="titulo-de-folha letra-com-teto [--palavra:6.34]">
										<Link
											to="/trilhas/$trilha/$artigo"
											params={{ trilha: trilha.slug, artigo: artigo.slug }}
										>
											{artigo.titulo}
										</Link>
									</h2>
									<p>{artigo.resumo}</p>
									{/* Cada parte fica inteira: a linha só quebra entre elas. */}
									<p className="rotulo">
										<span className="whitespace-nowrap">
											Leitura de {artigo.minutos} min ·
										</span>{" "}
										<span className="whitespace-nowrap">
											{plural(
												artigo.fontes.length,
												"fonte oficial",
												"fontes oficiais",
											)}
										</span>
									</p>
									{/* A etiqueta pende do fio de cima da folha, fora do fluxo do
									    texto: quando ela aparece, depois da hidratação, nada muda
									    de lugar. No HTML, vem depois do título. */}
									{estado && <p className="estado rotulo">{estado}</p>}
								</div>
								<AzulejoGrande
									pecas={azulejoDaPosicao(posicao)}
									className="da-linha"
								/>
							</li>
						);
					})}
				</ol>
				{trilha.quiz && (
					<ChamadaDoQuiz
						trilha={trilha.slug}
						quiz={trilha.quiz}
						className="revelar"
					/>
				)}
				{trilha.quizFinal && (
					<ChamadaDoQuiz
						trilha={trilha.slug}
						quiz={trilha.quizFinal}
						final
						className="revelar"
					/>
				)}
			</section>

			{trilha.infografico && (
				<Infografico
					infografico={trilha.infografico}
					trilha={trilha}
					className="revelar"
				/>
			)}
		</div>
	);
}
