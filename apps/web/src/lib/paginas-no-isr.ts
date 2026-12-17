// As páginas com dados da API que o ISR da Vercel guarda por um dia: a lista dos
// parlamentares, a página de cada um e a da votação. O nitroDaVercel
// (paginas-no-build.ts) liga isto no build da Vercel com o API_URL. Os prazos, o
// que fica de fora e como pedir a página nova antes da hora estão no
// docs/hospedagem.md.

const UM_DIA = 24 * 60 * 60;

const ESTADOS =
	"AC|AL|AM|AP|BA|CE|DF|ES|GO|MA|MG|MS|MT|PA|PB|PE|PI|PR|RJ|RN|RO|RR|RS|SC|SE|SP|TO";

// As siglas como a Câmara e o Senado escrevem nos votos. O filtro de um partido
// que falte aqui funciona igual, só que sem cópia guardada.
const PARTIDOS =
	"AVANTE|CIDADANIA|MDB|MISSÃO|NOVO|PCdoB|PDT|PL|PODE|PP|PRD|PSB|PSD|PSDB|PSOL|PT|PV|REDE|REPUBLICANOS|S/Partido|SOLIDARIEDADE|UNIÃO|sem-partido";

const DE_2_A_99 = "[2-9]|[1-9][0-9]";

/**
 * Cada página e os parâmetros do endereço que mudam o HTML dela, com os valores
 * aceitos. Cada combinação é uma cópia. Os outros parâmetros, como o utm_source,
 * não entram na chave nem chegam à função.
 */
const PAGINAS: Record<string, Record<string, string>> = {
	"/parlamentares": { uf: ESTADOS },
	"/parlamentares/:id": { pagina: DE_2_A_99 },
	"/votacoes/:id": { uf: ESTADOS, partido: PARTIDOS },
};

const ID = "[1-9][0-9]{0,9}";

/** Os endereços que entram no ISR, sem a primeira barra. */
const NA_FORMA = `parlamentares(?:/${ID}(?:-[a-z0-9-]+)?)?|votacoes/${ID}`;

type Condicao = { type: "query" | "header"; key: string; value?: string };

/** Uma rota da Build Output API, com as condições que o tipo do Nitro não tem. */
type Rota = {
	src: string;
	dest: string;
	methods?: string[];
	caseSensitive?: boolean;
	has?: Condicao[];
	missing?: Condicao[];
};

/** A função do site na saída do Nitro, a mesma das páginas que o ISR não guarda. */
const FUNCAO = "/__server";

const emQualquerCaixa = (nome: string) =>
	[...nome].map((letra) => `[${letra.toUpperCase()}${letra}]`).join("");

/**
 * As regras do ISR para o Nitro e as rotas que vêm antes delas. As rotas mandam
 * à função, que responde como antes, o que não pode virar cópia:
 * - o endereço que criaria cópias sem fim: o valor fora da lista (?uf=ZZ) e o
 *   caminho fora da forma (/votacoes/abc). O "&" no caminho também fica de fora,
 *   porque poderia passar pelo filtro de outra página, e a maiúscula
 *   (/Parlamentares), que o Nitro não acha nas regras dele. O que só começa igual
 *   (/parlamentaresx) também: a regra do Nitro não marca o fim do endereço, e a
 *   Vercel não documenta se o exige;
 * - o HEAD, que volta sem corpo: guardado, deixaria a página em branco para todo
 *   mundo. A Vercel não documenta o que faz com ele;
 * - o endereço interno do Nitro, que escolhe a página a montar pelo __isr_route:
 *   vindo de fora, poderia guardar uma página no lugar de outra;
 * - o x-now-route-matches, o cabeçalho com que a Vercel passa essa mesma escolha.
 *   O Nitro obedece a ele antes do endereço, e nenhum cabeçalho entra na chave da
 *   cópia. A Vercel não documenta se apaga o que vem de fora;
 * - o caminho escrito de outro jeito: com %, com a barra invertida ou com um trecho
 *   que é só . ou .. (/./parlamentares-isr). A Vercel compara as rotas com o caminho
 *   como ele veio, mas, com o % e com a barra invertida, acha o arquivo assim mesmo:
 *   /%70arlamentares-isr poderia chegar à função do ISR por fora das outras regras.
 *   O que ela faz com o . e o .., ela não documenta, e nós não testamos.
 */
export function paginasNoIsr() {
	const paginas = Object.entries(PAGINAS);
	const escritoDeOutroJeito: Rota = {
		src: "^/(?:.*[%\\\\].*|(?:.*/)?\\.{1,2}(?:/.*)?)$",
		dest: FUNCAO,
	};
	const foraDaForma: Rota = {
		src: `^/(?!(?:${NA_FORMA})$)(?:${emQualquerCaixa("parlamentares")}|${emQualquerCaixa("votacoes")}).*$`,
		caseSensitive: true,
		dest: FUNCAO,
	};
	const nasPaginas = { src: `^/(?:${NA_FORMA})$`, dest: FUNCAO };
	const semSerGet: Rota = {
		...nasPaginas,
		methods: ["HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
	};
	const comOParametroInterno: Rota = {
		...nasPaginas,
		has: [{ type: "query", key: "__isr_route" }],
	};
	const comOCabecalhoInterno: Rota = {
		...nasPaginas,
		has: [{ type: "header", key: "x-now-route-matches" }],
	};
	const foraDaLista = paginas.flatMap(([pagina, filtros]) =>
		Object.entries(filtros).map(
			([key, valores]): Rota => ({
				src: `^${pagina.replace(":id", "[^/]+")}$`,
				has: [{ type: "query", key }],
				missing: [{ type: "query", key, value: `^(?:${valores})$` }],
				dest: FUNCAO,
			}),
		),
	);
	return {
		routeRules: Object.fromEntries(
			paginas.map(([pagina, filtros]) => [
				pagina,
				{
					isr: {
						expiration: UM_DIA,
						allowQuery: Object.keys(filtros),
						passQuery: true,
						// Sem isto, a Vercel esconde o HTML de toda resposta de erro,
						// inclusive o da página de erro do site.
						exposeErrBody: true,
					},
				},
			]),
		),
		routes: [
			escritoDeOutroJeito,
			foraDaForma,
			semSerGet,
			comOParametroInterno,
			comOCabecalhoInterno,
			...foraDaLista,
		],
	};
}
