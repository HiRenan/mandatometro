import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { AcaoDeTexto, LinkDeAcao } from "@/components/acao-de-texto";
import type { PaginaInicial as Dados } from "@/lib/conteudo";
import { fraseDoProgresso, tamanhoDaTrilha } from "@/lib/formatar";
import { contarLidos, primeiroNaoLido, useArtigosLidos } from "@/lib/progresso";
import { Painel } from "./azulejo";
import { BOTAO_CONTINUAR, SETA_DO_BOTAO } from "./botao-continuar";
import { InfograficoEmLinha } from "./infografico-em-linha";
import { InscricaoNaNewsletter } from "./inscricao-na-newsletter";
import { Palavras } from "./palavras";
import { QuemRepresenta } from "./parlamentares/quem-representa";
import { SimuladorDeVotacao } from "./simulador-de-votacao";

// O título em duas linhas: a de cima, na letra do cartaz; a de baixo, em letra de
// máquina, com a tira das cinco fitas riscada embaixo.
const TITULO = "Entenda a política brasileira,";
const FRASE = "um passo de cada vez.";

/**
 * A página inicial: o cartaz, com o título gigante, o painel de azulejos, o que
 * é o Mandatômetro, para quem ele é e os caminhos para a trilha e os jogos;
 * depois, o simulador, o caminho de um projeto de lei, o bloco "Quem representa
 * o seu estado" e a folha da inscrição na newsletter, com o link das edições. A partir do lg, o painel fica à
 * direita, de cima a baixo; antes disso, é uma faixa de duas fileiras no alto.
 */
export function PaginaInicial({
	pagina,
	newsletter = false,
	parlamentares = false,
}: {
	pagina: Dados;
	/**
	 * Se a folha da newsletter aparece: só onde o site tem o endereço da API (o
	 * API_URL do build). Na Vercel, ele fica vazio até a API ter casa (#23).
	 */
	newsletter?: boolean;
	/** Se o bloco dos parlamentares aparece: também só onde o site tem a API. */
	parlamentares?: boolean;
}) {
	const { trilha, caminho } = pagina;
	const lidos = useArtigosLidos();
	const quantosLidos = contarLidos(trilha.artigos, lidos);
	const ondeParou = primeiroNaoLido(trilha.artigos, lidos);
	// O espaço antes da seta, e não uma margem: com a letra grande, quando ela desce
	// sozinha para a linha de baixo, começa alinhada com o texto (o SETA_DO_BOTAO).
	const seta = (
		<>
			{" "}
			<ArrowRight
				aria-hidden="true"
				className={SETA_DO_BOTAO}
				strokeWidth={2.5}
			/>
		</>
	);

	return (
		<>
			<section className="cartaz">
				{/* Quatro colunas de azulejos, com fileiras de sobra para cobrir o cartaz
				    em qualquer janela: a parte que não cabe fica cortada. */}
				<Painel
					semente={7}
					colunas={4}
					quantas={96}
					className="mural"
					sozinho
				/>
				{/* Com a letra grande, o título cresce até "BRASILEIRA," encostar nas
				    margens (o letra-com-teto do index.css). As palavras tombam no lugar
				    uma a uma: o leitor de tela lê o título corrido, pelo aria-label. */}
				<h1
					aria-label={`${TITULO} ${FRASE}`}
					className="titulo-condensado letra-com-teto [--palavra:4.72]"
				>
					<span aria-hidden="true" className="caixa">
						<Palavras texto={TITULO} />
					</span>{" "}
					<em aria-hidden="true">
						<Palavras texto={FRASE} de={4} />
					</em>
				</h1>
				<div className="cartaz-pe">
					<p className="abertura">
						O Mandatômetro é um site gratuito de educação política para quem
						vota. Aprenda como uma ideia vira lei e tome decisões em jogos sobre
						casos reais.
					</p>
					<div className="cartaz-acao">
						{/* A linha acima do botão diz o tamanho da trilha e, depois que a
						    pessoa lê um artigo, o progresso. Ela tem a altura reservada desde
						    o HTML do servidor: quando o progresso aparece, depois da
						    hidratação, o botão fica no lugar, e só os textos e o destino dele
						    mudam. */}
						<p className="progresso rotulo">
							{fraseDoProgresso(quantosLidos, trilha.artigos.length) ||
								tamanhoDaTrilha(trilha.artigos)}
						</p>
						<p>
							{ondeParou ? (
								<Link
									to="/trilhas/$trilha/$artigo"
									params={{ trilha: trilha.slug, artigo: ondeParou.slug }}
									className={BOTAO_CONTINUAR}
								>
									{quantosLidos > 0 ? "Continuar a trilha" : "Começar a trilha"}
									{seta}
								</Link>
							) : (
								<Link
									to="/trilhas/$trilha"
									params={{ trilha: trilha.slug }}
									className={BOTAO_CONTINUAR}
								>
									Ver a trilha
									{seta}
								</Link>
							)}
						</p>
						<div className="praticar-na-inicial">
							<AcaoDeTexto href="#simulador" texto="Simular votação" />
							<LinkDeAcao to="/jogos" texto="Explorar os jogos" />
						</div>
					</div>
					<p className="para-quem">
						{parlamentares &&
							newsletter &&
							"Veja como cada parlamentar votou e acompanhe o Congresso no jornal semanal. "}
						Tudo com fontes oficiais, sem criar conta.
					</p>
				</div>
			</section>
			<SimuladorDeVotacao parlamentares={parlamentares} />
			{caminho && <InfograficoEmLinha caminho={caminho} trilha={trilha} />}
			{parlamentares && <QuemRepresenta className="revelar" />}
			{newsletter && (
				<InscricaoNaNewsletter className="revelar">
					{/* As edições aparecem onde a folha aparece: onde o site tem a API. */}
					<p>
						<LinkDeAcao to="/edicoes" texto="Ler as edições" />
					</p>
				</InscricaoNaNewsletter>
			)}
		</>
	);
}
