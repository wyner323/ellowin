// Agente de busca: quem pesquisa e filtra. É a leitura mais pesada do banco (SQL de relevância, filtros, paginação),
// então mede à parte. Mistura termos, ordens, faixas de preço, páginas e as sugestões do campo de busca.

const TERMS = ["valorant", "free fire", "conta", "robux", "cs2", "fortnite", "gift card", "boost", "league of legends", "gta", "skin", "recarga", "minecraft", "steam", "netflix"]
const SORTS = ["relevancia", "recentes", "menor-preco", "maior-preco", "avaliados", "vendidos"]
const PRICE_RANGES = [
  ["", ""],
  ["", "5000"],
  ["5000", "20000"],
  ["20000", "100000"],
  ["100000", ""],
]
const CATEGORIES = ["", "contas", "moedas", "itens", "gift-cards", "recargas", "boosting"]
const SUGGEST_PREFIXES = ["v", "va", "val", "fr", "fre", "ro", "rob", "cs", "gt", "lea", "min", "ste"]

export const busca = {
  name: "busca",
  description: "Busca por texto com ordem, faixa de preço, categoria, página e sugestões do campo de busca.",
  weight: 30,

  async prepare() {
    return {}
  },

  next(_state, rnd) {
    const choose = (list) => list[Math.floor(rnd() * list.length)]

    if (rnd() < 0.35) {
      return { label: "sugestoes", path: `/api/busca/sugestoes?q=${encodeURIComponent(choose(SUGGEST_PREFIXES))}` }
    }

    const params = new URLSearchParams()
    const term = rnd() < 0.85 ? choose(TERMS) : ""
    if (term) params.set("q", term)
    const category = choose(CATEGORIES)
    if (category) params.set("categoria", category)
    const sort = choose(SORTS)
    // "relevancia" só vale com termo; sem termo a página a trata como a ordem padrão (também é um caso a exercitar).
    if (rnd() < 0.5) params.set("ordem", sort)
    const [min, max] = choose(PRICE_RANGES)
    if (min) params.set("min", min)
    if (max) params.set("max", max)
    if (rnd() < 0.2) params.set("entrega", "imediata")
    if (rnd() < 0.15) params.set("avaliados", "1")
    if (rnd() < 0.25) params.set("pagina", String(1 + Math.floor(rnd() * 4)))
    const query = params.toString()
    return { label: "busca", path: query ? `/busca?${query}` : "/busca" }
  },
}
