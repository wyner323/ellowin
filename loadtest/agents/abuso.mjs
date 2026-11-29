// Agente de abuso: rajadas PEQUENAS e fixas (cerca de 150 pedidos no total) contra o que tem que recusar sem cair.
// Não depende do perfil de carga: o objetivo não é derrubar nada, é ver se, sob pressa, a recusa continua a mesma e sem 5xx.

import { summarize } from "../engine.mjs"

async function burst(client, count, make) {
  const samples = await Promise.all(
    Array.from({ length: count }, async (_, i) => {
      const began = performance.now()
      let status = 0
      try {
        const { path, init } = make(i)
        const res = await client.request(path, init)
        await res.arrayBuffer()
        status = res.status
      } catch {
        status = 0
      }
      return { status, ms: performance.now() - began }
    }),
  )
  return { samples, stats: summarize(samples) }
}

const verdict = (id, titulo, gravidade, ok, detalhe, stats) => ({ id, titulo, gravidade, ok, detalhe, stats })

export const abuso = {
  name: "abuso",
  description: "Rajadas pequenas: sugestões, cron sem segredo, uploads sem login e buscas sem cache.",

  async run(client) {
    const results = []
    const nonce = Math.random().toString(36).slice(2, 8)

    {
      const { stats } = await burst(client, 60, (i) => ({ path: `/api/busca/sugestoes?q=${nonce}${i}` }))
      const only200 = (stats.statuses[200] ?? 0) + (stats.statuses[429] ?? 0) === stats.count
      results.push(
        verdict(
          "rajada-sugestoes",
          "60 sugestões de busca ao mesmo tempo: sem 5xx",
          "media",
          stats.serverErrors === 0 && stats.networkErrors === 0 && only200,
          `status ${JSON.stringify(stats.statuses)}, p95 ${stats.p95} ms`,
          stats,
        ),
      )
    }

    {
      const { stats } = await burst(client, 40, () => ({ path: "/api/cron/sla", init: { method: "POST" } }))
      const { stats: getStats } = await burst(client, 20, () => ({ path: "/api/cron/sla" }))
      const ok = (getStats.statuses[401] ?? 0) === getStats.count && stats.serverErrors === 0
      results.push(
        verdict(
          "rajada-cron",
          "Cron sem segredo: 20 pedidos seguidos, todos 401; POST sem 5xx",
          "alta",
          ok,
          `GET ${JSON.stringify(getStats.statuses)}; POST ${JSON.stringify(stats.statuses)}`,
          getStats,
        ),
      )
    }

    {
      const { stats } = await burst(client, 20, () => ({ path: "/api/produtos/upload", init: { method: "POST", headers: { origin: client.origin } } }))
      results.push(
        verdict(
          "rajada-upload",
          "Upload sem login: 20 pedidos seguidos, todos 401",
          "alta",
          (stats.statuses[401] ?? 0) === stats.count,
          `status ${JSON.stringify(stats.statuses)}`,
          stats,
        ),
      )
    }

    {
      const { stats } = await burst(client, 30, (i) => ({ path: `/busca?q=${nonce}${i}&ordem=relevancia` }))
      results.push(
        verdict(
          "rajada-busca",
          "30 buscas diferentes ao mesmo tempo (sem cache): sem 5xx",
          "media",
          stats.serverErrors === 0 && stats.networkErrors === 0,
          `status ${JSON.stringify(stats.statuses)}, p95 ${stats.p95} ms, máximo ${stats.maxMs} ms`,
          stats,
        ),
      )
    }

    return results
  },
}
