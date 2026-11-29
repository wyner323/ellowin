// Corredor do teste de carga e de segurança. Uso (veja loadtest/README.md):
//   node loadtest/run.mjs --alvo https://SEU-PREVIEW.vercel.app --perfil fumaca
// Recusa a produção, exige que o alvo prove ser um deploy de teste e para sozinho se o alvo começar a cair.

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { abuso } from "./agents/abuso.mjs"
import { busca } from "./agents/busca.mjs"
import { leitura } from "./agents/leitura.mjs"
import { sondagem } from "./agents/sondagem.mjs"
import { makeClient, sitemapPaths } from "./client.mjs"
import { expectedRequests, runLoad, summarize, weightedPick } from "./engine.mjs"
import { PROFILES, assertProfileAllowed, assertSyntheticCatalog, assertTargetAllowed, peakRps, totalSeconds, verifyTargetMarker } from "./guard.mjs"

export const LOAD_AGENTS = { leitura, busca }
export const CHECK_AGENTS = { sondagem, abuso }
export const DEFAULT_AGENTS = ["sondagem", "abuso", "leitura", "busca"]

/** Limites do veredito. Passou de qualquer um: o relatório marca como reprovado. */
export const THRESHOLDS = { errorRate: 0.01, p95Ms: 3000 }

const HERE = path.dirname(fileURLToPath(import.meta.url))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function parseCli(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      alvo: { type: "string" },
      perfil: { type: "string", default: "fumaca" },
      agentes: { type: "string", default: DEFAULT_AGENTS.join(",") },
      "avisei-vercel": { type: "boolean", default: false },
      "sem-espera": { type: "boolean", default: false },
      ajuda: { type: "boolean", default: false },
    },
  })
  return values
}

function usage(out) {
  out("Uso: node loadtest/run.mjs --alvo <URL do preview> [--perfil fumaca|rampa|estresse|pico] [--agentes sondagem,abuso,leitura,busca] [--avisei-vercel]")
  out("")
  for (const [name, profile] of Object.entries(PROFILES)) out(`  ${name.padEnd(9)} ${profile.description}`)
  out("")
  out("O alvo nunca pode ser a produção; precisa ser um deploy de preview preparado (loadtest/README.md).")
}

export function verdict(report) {
  const reasons = []
  const failedChecks = report.checks.filter((c) => !c.ok)
  if (failedChecks.length) reasons.push(`${failedChecks.length} verificação(ões) de segurança falharam`)
  if (report.load) {
    if (report.load.aborted) reasons.push(`carga interrompida: ${report.load.aborted}`)
    if (report.load.overall.errorRate > THRESHOLDS.errorRate) {
      reasons.push(`taxa de erro ${(report.load.overall.errorRate * 100).toFixed(1)}% (limite ${THRESHOLDS.errorRate * 100}%)`)
    }
    if (report.load.overall.p95 > THRESHOLDS.p95Ms) reasons.push(`p95 ${report.load.overall.p95} ms (limite ${THRESHOLDS.p95Ms} ms)`)
    if (report.load.dropped > 0) reasons.push(`${report.load.dropped} pedidos não saíram (o limite de simultâneos do corredor foi atingido: o alvo não acompanhou o ritmo)`)
  }
  return { passed: reasons.length === 0, reasons }
}

export function renderMarkdown(report) {
  const lines = []
  lines.push(`# Teste de carga e segurança: ${report.target}`)
  lines.push("")
  lines.push(`- Início: ${report.startedAt}`)
  lines.push(`- Perfil: ${report.profile} (pico de ${report.peakRps} req/s, ${report.plannedSeconds} s planejados)`)
  lines.push(`- Agentes: ${report.agents.join(", ")}`)
  lines.push(`- Resultado: **${report.verdict.passed ? "APROVADO" : "REPROVADO"}**`)
  for (const reason of report.verdict.reasons) lines.push(`  - ${reason}`)
  lines.push("")
  if (report.checks.length) {
    lines.push("## Verificações de segurança")
    lines.push("")
    lines.push("| Resultado | Gravidade | Verificação | Detalhe |")
    lines.push("|---|---|---|---|")
    for (const c of report.checks) lines.push(`| ${c.ok ? "ok" : "FALHOU"} | ${c.gravidade} | ${c.titulo} | ${String(c.detalhe).replace(/\|/g, "/")} |`)
    lines.push("")
  }
  if (report.load) {
    const o = report.load.overall
    lines.push("## Carga")
    lines.push("")
    lines.push(`- Pedidos: ${o.count} em ${report.load.elapsedSeconds.toFixed(0)} s; descartados no corredor: ${report.load.dropped}`)
    lines.push(`- Erros (5xx/rede): ${o.serverErrors + o.networkErrors} (${(o.errorRate * 100).toFixed(2)}%)`)
    lines.push(`- Latência: média ${o.avgMs} ms, p50 ${o.p50} ms, p95 ${o.p95} ms, p99 ${o.p99} ms, máximo ${o.maxMs} ms`)
    lines.push(`- Status: ${JSON.stringify(o.statuses)}`)
    lines.push("")
    lines.push("| Rota | Pedidos | p50 | p95 | p99 | Erros | Status |")
    lines.push("|---|---|---|---|---|---|---|")
    for (const [label, s] of Object.entries(report.load.byLabel)) {
      lines.push(`| ${label} | ${s.count} | ${s.p50} ms | ${s.p95} ms | ${s.p99} ms | ${s.serverErrors + s.networkErrors} | ${JSON.stringify(s.statuses)} |`)
    }
    lines.push("")
  }
  lines.push("O resultado é do deploy de preview testado; produção tem outra rede, cache de CDN e banco, então os números servem de comparação entre rodadas, não de promessa.")
  return lines.join("\n")
}

/**
 * Executa uma rodada. Devolve `{ exitCode, report }`. `deps` existe para os testes (saída, pasta de resultados, espera).
 *
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [env]
 * @param {{ out?: (line: string) => void, resultsDir?: string, fetchImpl?: typeof fetch, stages?: { seconds: number, rps: number }[] }} [deps]
 * @returns {Promise<{ exitCode: number, report?: any }>}
 */
export async function main(argv, env = process.env, deps = {}) {
  const out = deps.out ?? ((line) => console.log(line))
  const resultsDir = deps.resultsDir ?? path.join(HERE, "results")
  const cli = parseCli(argv)

  if (cli.ajuda || !cli.alvo) {
    usage(out)
    return { exitCode: cli.ajuda ? 0 : 2 }
  }

  let origin
  let profile
  try {
    origin = assertTargetAllowed(cli.alvo, (env.LOADTEST_ALLOW_HOSTS ?? "").split(","))
    profile = assertProfileAllowed(cli.perfil, { vercelNotified: cli["avisei-vercel"] })
  } catch (error) {
    out(error instanceof Error ? error.message : String(error))
    return { exitCode: 2 }
  }

  const agentNames = cli.agentes.split(",").map((a) => a.trim()).filter(Boolean)
  const unknown = agentNames.filter((a) => !(a in LOAD_AGENTS) && !(a in CHECK_AGENTS))
  if (unknown.length) {
    out(`Agente(s) desconhecido(s): ${unknown.join(", ")}. Opções: ${[...Object.keys(CHECK_AGENTS), ...Object.keys(LOAD_AGENTS)].join(", ")}.`)
    return { exitCode: 2 }
  }

  const client = makeClient(origin, { bypassSecret: env.VERCEL_AUTOMATION_BYPASS_SECRET ?? "" })

  try {
    await verifyTargetMarker(origin, { fetchImpl: deps.fetchImpl ?? fetch, headers: client.headers })
  } catch (error) {
    out(error instanceof Error ? error.message : String(error))
    return { exitCode: 2 }
  }

  // O banco por trás do alvo: todo anúncio listado tem que ser sintético. Sem conseguir ler o sitemap, não há prova: recusa.
  let syntheticListings = 0
  try {
    syntheticListings = assertSyntheticCatalog(await sitemapPaths(client))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    out(message.startsWith("RECUSADO") ? message : `RECUSADO: não consegui conferir o catálogo do alvo (${message}). Sem essa prova de que o banco é descartável, o teste não roda.`)
    return { exitCode: 2 }
  }

  const loadAgents = agentNames.filter((a) => a in LOAD_AGENTS).map((a) => LOAD_AGENTS[a])
  const checkAgents = agentNames.filter((a) => a in CHECK_AGENTS).map((a) => CHECK_AGENTS[a])

  out(`Alvo: ${origin} (confirmado como deploy de teste; ${syntheticListings} anúncio(s) no catálogo, todos sintéticos)`)
  out(`Perfil ${cli.perfil}: pico ${peakRps(profile)} req/s, ${totalSeconds(profile)} s, cerca de ${Math.round(expectedRequests(profile.stages))} pedidos${loadAgents.length ? "" : " (sem agentes de carga: só verificações)"}`)
  out(`Agentes: ${agentNames.join(", ")}`)
  if (!cli["sem-espera"] && origin.startsWith("https:")) {
    out("Começando em 5 s. Ctrl+C cancela.")
    await sleep(5000)
  }

  const startedAt = new Date().toISOString()
  const report = {
    target: origin,
    startedAt,
    profile: cli.perfil,
    peakRps: peakRps(profile),
    plannedSeconds: totalSeconds(profile),
    agents: agentNames,
    checks: [],
    load: null,
    verdict: null,
  }

  for (const agent of checkAgents) {
    out(`> ${agent.name}: ${agent.description}`)
    const results = await agent.run(client)
    for (const r of results) out(`  [${r.ok ? "ok" : "FALHOU"}] ${r.titulo}${r.ok ? "" : ` — ${r.detalhe}`}`)
    report.checks.push(...results.map((r) => ({ agente: agent.name, ...r })))
  }

  if (loadAgents.length) {
    const prepared = []
    for (const agent of loadAgents) prepared.push({ agent, state: await agent.prepare(client), weight: agent.weight })
    out(`> carga: ${loadAgents.map((a) => a.name).join(" + ")}`)

    let lastPrint = 0
    const result = await runLoad({
      stages: deps.stages ?? profile.stages,
      maxInFlight: profile.maxInFlight,
      pick: () => {
        const { agent, state } = weightedPick(prepared)
        const spec = agent.next(state, Math.random)
        return { label: `${agent.name}:${spec.label}`, send: (signal) => client.send(spec.path, { signal }) }
      },
      onTick: ({ t, total, inFlight, done, dropped }) => {
        if (t - lastPrint >= 5) {
          lastPrint = t
          out(`  ${t.toFixed(0)}/${total}s  respondidos ${done}  em andamento ${inFlight}  descartados ${dropped}`)
        }
      },
    })

    const byLabel = {}
    for (const label of [...new Set(result.samples.map((s) => s.label))].sort()) {
      byLabel[label] = summarize(result.samples.filter((s) => s.label === label))
    }
    report.load = {
      overall: summarize(result.samples),
      byLabel,
      dropped: result.dropped,
      aborted: result.aborted,
      elapsedSeconds: result.elapsedSeconds,
    }
  }

  report.verdict = verdict(report)

  fs.mkdirSync(resultsDir, { recursive: true })
  const stamp = startedAt.replace(/[:.]/g, "-")
  const base = path.join(resultsDir, `${stamp}-${cli.perfil}`)
  fs.writeFileSync(`${base}.json`, JSON.stringify(report, null, 2))
  fs.writeFileSync(`${base}.md`, renderMarkdown(report))

  out("")
  out(report.verdict.passed ? "APROVADO" : `REPROVADO: ${report.verdict.reasons.join("; ")}`)
  out(`Relatório: ${base}.md`)
  return { exitCode: report.verdict.passed ? 0 : 1, report }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    ({ exitCode }) => process.exit(exitCode),
    (error) => {
      console.error(error)
      process.exit(1)
    },
  )
}
