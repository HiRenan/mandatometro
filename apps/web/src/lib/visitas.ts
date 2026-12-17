import type { AnyRouter } from "@tanstack/react-router";
import { ENV } from "@/env";
import { sinalComPrazo } from "./prazo";

// A contagem das páginas vistas (a #298). A primeira página de uma visita avisa a
// API ao abrir, e as seguintes seguem juntas, anotadas só na memória da página (a
// #409). O primeiro aviso também deixa aberta a conexão com a API: sem ela, fechar o
// navegador inteiro pelo X perdia a visita, porque ele encerrava antes de abrir uma.
// Cada página continua somando 1 no dia e no caminho. O pedido vai sem o cookie e
// leva só os caminhos: nada aqui diz quem visitou. Sem JavaScript, a visita não
// conta, e a página continua igual. O aviso não espera a resposta, e uma falha não
// aparece para quem visita.

/** Quanto o aviso espera a API antes de desistir. */
const PRAZO = 10_000;

/** Quantas páginas seguem, no máximo, num aviso. A API ignora uma lista maior. */
const PAGINAS_POR_AVISO = 10;

/**
 * Quanto a lista espera depois do último aviso. A Vercel derruba a conexão parada
 * aos 5 minutos: é o que medimos em produção, 300,2 s em quatro conexões, e não uma
 * regra tirada da documentação. Aos 4, a lista ainda sai pela conexão aberta.
 */
const ESPERA_DA_LISTA = 4 * 60_000;

/** O painel e as telas da conta, que não contam. A API também os ignora. */
const FORA_DA_CONTAGEM =
	/^\/(?:painel|perfil|login|cadastro|newsletter\/sair)(?:\/|$)/;

/**
 * O formato dos caminhos que a API conta. Um endereço inventado, longo ou com
 * acento, fica fora da lista: com ele, o corpo do pedido poderia passar do que a
 * API lê, e as outras páginas se perderiam junto.
 */
const FORMATO = /^\/[a-z0-9/-]{0,159}$/;

/**
 * O caminho que a visita manda, ou nulo no painel, nas telas da conta e num
 * endereço que a API não aceita. O caminho do router já vem sem a busca e sem o
 * trecho, e a API só aceita assim.
 */
export function caminhoQueConta(caminho: string): string | null {
	return FORMATO.test(caminho) && !FORA_DA_CONTAGEM.test(caminho)
		? caminho
		: null;
}

/** Avisa a API das páginas vistas. Só onde o site tem o API_URL. */
export async function avisarVisitas(caminhos: string[]): Promise<void> {
	if (!ENV.API_URL) {
		return;
	}
	try {
		// O fetch direto, e não o cliente da API: o cliente chega por um import(), e
		// a página que fecha não espera por ele. O sendBeacon levaria o cookie. O
		// corpo em texto sai como text/plain, e aí o navegador dispensa o OPTIONS.
		await fetch(`${ENV.API_URL}/visitas`, {
			method: "POST",
			body: JSON.stringify({ caminhos }),
			credentials: "omit",
			keepalive: true,
			signal: sinalComPrazo(PRAZO),
		});
	} catch {
		// A visita é um complemento: sem rede ou sem API, a página segue igual.
	}
}

/** O que o contador guarda de uma visita, só na memória da página. */
interface Visita {
	/** As páginas vistas que ainda não seguiram. */
	lista: string[];
	/** A hora do último aviso. */
	ultimoAviso: number;
	/** O relógio da lista. Só corre com página nela. */
	relogio?: ReturnType<typeof setTimeout>;
}

/**
 * A visita de cada router. O router que está aqui já contou a página da primeira
 * carga: no dev, o React em modo estrito monta o efeito do contador, desmonta e
 * monta de novo, e ela contava duas vezes.
 */
const visitas = new WeakMap<object, Visita>();

/**
 * Conta a página aberta agora e, depois, cada página nova do router. A página segue
 * na hora quando faz 4 minutos ou mais que nada foi mandado, como a primeira da
 * visita. Senão, espera na lista, que segue no que vier primeiro: 4 minutos depois
 * do último aviso, na décima página, quando a aba sai da frente ou quando a página
 * fecha. A troca que muda só a busca ou o trecho do endereço não conta de novo, nem
 * ligar o contador outra vez no mesmo router. Devolve a função que para de contar.
 */
export function acompanharVisitas(
	router: Pick<AnyRouter, "state" | "subscribe">,
	avisar: (caminhos: string[]) => unknown = avisarVisitas,
): () => void {
	const daPrimeiraVez = !visitas.has(router);
	const visita: Visita = visitas.get(router) ?? {
		lista: [],
		ultimoAviso: Number.NEGATIVE_INFINITY,
	};
	visitas.set(router, visita);
	const { lista } = visita;

	const mandar = () => {
		clearTimeout(visita.relogio);
		if (lista.length > 0) {
			visita.ultimoAviso = Date.now();
			// A lista esvazia antes do pedido: o que já seguiu não segue de novo, nem
			// depois de uma falha. Em ordem alfabética, ela não revela a da visita.
			avisar(lista.splice(0).sort());
		}
	};
	const mandarOuEsperar = () => {
		const falta = visita.ultimoAviso + ESPERA_DA_LISTA - Date.now();
		if (lista.length === PAGINAS_POR_AVISO || falta <= 0) {
			mandar();
		} else if (lista.length > 0) {
			clearTimeout(visita.relogio);
			visita.relogio = setTimeout(mandar, falta);
		}
	};
	const anotar = (pathname: string) => {
		const caminho = caminhoQueConta(pathname);
		if (caminho === null) {
			return;
		}
		lista.push(caminho);
		mandarOuEsperar();
	};
	const aoTrocarDeAba = () => {
		if (document.visibilityState === "hidden") {
			mandar();
		}
	};

	if (daPrimeiraVez) {
		anotar(router.state.location.pathname);
	} else {
		// A lista que ficou de antes volta a ter hora para seguir.
		mandarOuEsperar();
	}
	document.addEventListener("visibilitychange", aoTrocarDeAba);
	// A reserva, para quando a página fecha sem o visibilitychange.
	window.addEventListener("pagehide", mandar);
	const pararDeAnotar = router.subscribe(
		"onResolved",
		({ fromLocation, pathChanged, toLocation }) => {
			if (fromLocation && pathChanged) {
				anotar(toLocation.pathname);
			}
		},
	);
	return () => {
		clearTimeout(visita.relogio);
		document.removeEventListener("visibilitychange", aoTrocarDeAba);
		window.removeEventListener("pagehide", mandar);
		pararDeAnotar();
	};
}
