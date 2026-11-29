// Agente de leitura: o visitante que navega. Vitrine, categorias, jogos, página de anúncio, loja e ajuda.
// Descobre os anúncios pelo sitemap do PRÓPRIO alvo (só o caminho; o host vem sempre do alvo).

import { sitemapPaths } from "../client.mjs"

const FALLBACK_CATEGORIES = ["contas", "moedas", "itens", "gift-cards", "recargas", "assinaturas", "keys", "redes-sociais", "cursos", "boosting"]
const FALLBACK_GAMES = ["valorant", "counter-strike-2", "free-fire", "roblox", "fortnite", "league-of-legends", "grand-theft-auto-v"]

export const leitura = {
  name: "leitura",
  description: "Visitante navegando: home, categorias, jogos, anúncios, lojas e ajuda.",
  weight: 70,

  async prepare(client) {
    let paths = []
    try {
      paths = await sitemapPaths(client)
    } catch {
      // sem sitemap: usa só os caminhos fixos
    }
    const under = (prefix) => [...new Set(paths.filter((p) => p.startsWith(prefix) && p.length > prefix.length))].slice(0, 200)
    return {
      products: under("/produtos/"),
      stores: under("/loja/"),
      games: under("/jogos/").length ? under("/jogos/") : FALLBACK_GAMES.map((g) => `/jogos/${g}`),
      categories: under("/catalogo/").length ? under("/catalogo/") : FALLBACK_CATEGORIES.map((c) => `/catalogo/${c}`),
    }
  },

  /** Devolve `{ label, path }` ou null. `rnd` devolve [0,1). */
  next(state, rnd) {
    const choose = (list) => list[Math.floor(rnd() * list.length)]
    const options = [
      { weight: 25, label: "home", path: () => "/" },
      { weight: 10, label: "catalogo", path: () => "/catalogo" },
      { weight: 10, label: "catalogo/categoria", path: () => choose(state.categories) },
      { weight: 8, label: "jogos", path: () => "/jogos" },
      { weight: 12, label: "jogos/jogo", path: () => choose(state.games) },
      { weight: state.products.length ? 25 : 0, label: "produto", path: () => choose(state.products) },
      { weight: state.stores.length ? 5 : 0, label: "loja", path: () => choose(state.stores) },
      { weight: 3, label: "ajuda", path: () => "/ajuda" },
      { weight: 2, label: "vender", path: () => "/vender" },
    ].filter((o) => o.weight > 0)
    const total = options.reduce((sum, o) => sum + o.weight, 0)
    let r = rnd() * total
    for (const option of options) {
      r -= option.weight
      if (r < 0) return { label: option.label, path: option.path() }
    }
    const last = options[options.length - 1]
    return { label: last.label, path: last.path() }
  },
}
