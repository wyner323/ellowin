// Agente de navegador: várias sessões de um navegador de verdade (Playwright) usando o preview ao mesmo tempo.
//   $env:LOADTEST_PASSWORD = "a-senha-das-contas-sinteticas"
//   node loadtest/browser.mjs --alvo https://SEU-PREVIEW.vercel.app --sessoes 5
// Cobre o que o corredor HTTP não alcança (server actions): login, compra com dinheiro em custódia, entrega, confirmação,
// avaliação, a corrida da última unidade, a conferência da carteira e os limites de tentativa de login.
// Mesmas travas do corredor HTTP: nunca a produção, o alvo se anuncia como teste e o banco por trás é descartável.

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { BROWSER_NOTICE_SESSIONS, MAX_BROWSER_SESSIONS, SELLER } from "./accounts.mjs"
import { createRecorder, summarizeSteps } from "./browser/core.mjs"
import { conferencia, forcaBruta, jornada, stateFor, ultimaUnidade } from "./browser/scenarios.mjs"
import { deposito, disputa, disputaConcorrente, saque } from "./browser/scenarios-money.mjs"
import { makeClient } from "./client.mjs"
import { assertTargetAllowed } from "./guard.mjs"
import { verifyTargetReady } from "./target.mjs"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const SCENARIOS = ["jornada", "ultima-unidade", "disputa", "disputa-concorrente", "deposito", "saque", "conferencia", "forca-bruta"]
/** Ordem fixa: a força bruta bloqueia o login deste IP por ~10 min, então vem por último. */
export const DEFAULT_SCENARIOS = SCENARIOS.join(",")
const MIN_PASSWORD = 12

function usage(out) {
  out("Uso: node loadtest/browser.mjs --alvo <URL do preview> [--sessoes 5] [--cenarios jornada,ultima-unidade,disputa,disputa-concorrente,deposito,saque,conferencia,forca-bruta] [--canal chromium|chrome] [--avisei-vercel]")
  out(`  --sessoes   compradores ao mesmo tempo (1 a ${MAX_BROWSER_SESSIONS}); acima de ${BROWSER_NOTICE_SESSIONS} exige --avisei-vercel`)
  out("  Senha das contas sintéticas: variável LOADTEST_PASSWORD (a mesma usada em `pnpm loadtest:seed --compradores N`).")
  out("  Cenários: jornada, ultima-unidade (exige 2+ sessões), disputa, disputa-concorrente, deposito, saque, conferencia, forca-bruta (bloqueia o login deste IP por ~10 min).")
}

export function verdict(report) {
  const reasons = []
  const failedSteps = report.steps.filter((s) => !s.ok)
  if (failedSteps.length) reasons.push(`${failedSteps.length} passo(s) falharam`)
  if (report.jsErrors.length) reasons.push(`${report.jsErrors.length} erro(s) de JavaScript no navegador`)
  if (report.serverErrors.length) reasons.push(`${report.serverErrors.length} resposta(s) 5xx vistas pelo navegador`)
  const lu = report.ultimaUnidade
  if (lu && lu.disputed >= 2 && lu.winners !== 1) reasons.push(`corrida da última unidade: ${lu.winners} compradores ficaram com 1 unidade (esperado: exatamente 1)`)
  if (lu && lu.disputed >= 2 && lu.disputed - lu.winners !== lu.refusals.length) reasons.push("corrida da última unidade: houve perdedor sem recusa na tela")
  const dc = report.disputaConcorrente
  if (dc && (dc.decided !== 1 || dc.refused !== 1)) {
    reasons.push(`disputa decidida por dois moderadores ao mesmo tempo: ${dc.decided} decisão(ões) valeram e ${dc.refused} foram recusadas (esperado: 1 e 1)`)
  }
  for (const [name, race] of [["saques", report.saques], ["depósitos", report.depositos]]) {
    if (race && race.expectedWinners !== null && race.succeeded !== race.expectedWinners) {
      reasons.push(`${name} simultâneos na mesma carteira: ${race.succeeded} valeram (esperado: ${race.expectedWinners})`)
    }
  }
  return { passed: reasons.length === 0, reasons }
}

export function renderMarkdown(report) {
  const lines = []
  lines.push(`# Agente de navegador: ${report.target}`)
  lines.push("")
  lines.push(`- Início: ${report.startedAt}`)
  lines.push(`- Sessões: ${report.sessions}; cenários: ${report.scenarios.join(", ")}; navegador: ${report.channel}`)
  lines.push(`- Resultado: **${report.verdict.passed ? "APROVADO" : "REPROVADO"}**`)
  for (const reason of report.verdict.reasons) lines.push(`  - ${reason}`)
  lines.push("")
  lines.push("## Passos (tempo de tela, em ms)")
  lines.push("")
  lines.push("| Passo | Vezes | Falhas | p50 | p95 | Máx |")
  lines.push("|---|---|---|---|---|---|")
  for (const s of report.summary) lines.push(`| ${s.step} | ${s.count} | ${s.failed} | ${s.p50} | ${s.p95} | ${s.max} |`)
  lines.push("")
  const failed = report.steps.filter((s) => !s.ok)
  if (failed.length) {
    lines.push("## Falhas")
    lines.push("")
    for (const s of failed) lines.push(`- ${s.scenario} / ${s.session} / ${s.step}: ${s.detail}`)
    lines.push("")
  }
  if (report.ultimaUnidade) {
    const lu = report.ultimaUnidade
    lines.push("## Corrida da última unidade")
    lines.push("")
    lines.push(`- Disputaram: ${lu.disputed}; ficaram com a unidade: ${lu.winners}; recusados: ${lu.refusals.length}`)
    lines.push(`- Mensagens de recusa: ${[...new Set(lu.refusals)].join(" | ") || "(nenhuma)"}`)
    lines.push("")
  }
  if (report.disputas?.length) {
    const done = report.disputas.filter((d) => d.ok)
    lines.push("## Disputas")
    lines.push("")
    lines.push(`- Completas (compra, disputa, mensagens, decisão, saldo): ${done.length} de ${report.disputas.length}; a favor do comprador: ${done.filter((d) => d.outcome === "comprador").length}, do vendedor: ${done.filter((d) => d.outcome === "vendedor").length}`)
    lines.push("")
  }
  if (report.disputaConcorrente) {
    const dc = report.disputaConcorrente
    lines.push("## Disputa decidida por dois moderadores ao mesmo tempo")
    lines.push("")
    lines.push(`- Decisões que valeram: ${dc.decided}; recusadas: ${dc.refused}; decisão que ficou: ${dc.winner ?? "(não lida)"}`)
    lines.push(`- Mensagem da recusa: ${[...new Set(dc.refusals)].join(" | ") || "(nenhuma)"}`)
    lines.push("")
  }
  for (const [title, race] of [["Saques simultâneos na mesma carteira", report.saques], ["Depósitos simultâneos na mesma carteira", report.depositos]]) {
    if (!race) continue
    lines.push(`## ${title}`)
    lines.push("")
    lines.push(`- Pedidos: ${race.attempted}; valeram: ${race.succeeded} (esperado: ${race.expectedWinners}); saldo antes ${race.before} e depois ${race.after} (centavos)`)
    lines.push(`- Mensagens de recusa: ${[...new Set(race.refusals)].join(" | ") || "(nenhuma)"}`)
    lines.push("")
  }
  if (report.forcaBruta) {
    lines.push("## Limites de tentativa de login")
    lines.push("")
    lines.push(`- Mesma conta com senha errada: bloqueio na tentativa ${report.forcaBruta.sameAccountBlockedAt ?? "(não bloqueou)"}`)
    lines.push(`- Várias contas inexistentes do mesmo IP: bloqueio na tentativa ${report.forcaBruta.sprayBlockedAt ?? "(não bloqueou)"}${report.forcaBruta.sprayBlockedAt === 1 ? " (o IP já tinha gasto o limite com os logins das rodadas anteriores)" : ""}`)
    lines.push("- O login deste IP fica bloqueado por cerca de 10 minutos depois deste cenário.")
    lines.push("")
  }
  if (report.jsErrors.length) {
    lines.push("## Erros de JavaScript")
    lines.push("")
    for (const e of report.jsErrors.slice(0, 20)) lines.push(`- ${e.session}: ${e.message}`)
    lines.push("")
  }
  if (report.serverErrors.length) {
    lines.push("## Respostas 5xx")
    lines.push("")
    for (const e of report.serverErrors.slice(0, 20)) lines.push(`- ${e.session}: ${e.status} ${e.url}`)
    lines.push("")
  }
  if (report.warnings.length) {
    lines.push("## Avisos (passaram, mas olhe)")
    lines.push("")
    for (const w of report.warnings) lines.push(`- ${w}`)
    lines.push("")
  }
  lines.push("O resultado é do deploy de preview testado, com o IP de quem rodou; números servem de comparação entre rodadas.")
  return lines.join("\n")
}

/**
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [env]
 * @param {{ out?: (line: string) => void, resultsDir?: string, fetchImpl?: typeof fetch, headless?: boolean }} [deps]
 * @returns {Promise<{ exitCode: number, report?: any }>}
 */
export async function main(argv, env = process.env, deps = {}) {
  const out = deps.out ?? ((line) => console.log(line))
  const resultsDir = deps.resultsDir ?? path.join(HERE, "results")

  let cli
  try {
    cli = parseArgs({
      args: argv,
      options: {
        alvo: { type: "string" },
        sessoes: { type: "string", default: "5" },
        cenarios: { type: "string", default: DEFAULT_SCENARIOS },
        canal: { type: "string", default: "chromium" },
        "avisei-vercel": { type: "boolean", default: false },
        "sem-espera": { type: "boolean", default: false },
        ajuda: { type: "boolean", default: false },
      },
    }).values
  } catch (error) {
    out(`Argumento inválido: ${error instanceof Error ? error.message : String(error)}`)
    usage(out)
    return { exitCode: 2 }
  }
  if (cli.ajuda || !cli.alvo) {
    usage(out)
    return { exitCode: cli.ajuda ? 0 : 2 }
  }

  const sessions = Number(cli.sessoes)
  const scenarios = SCENARIOS.filter((s) => cli.cenarios.split(",").map((x) => x.trim()).includes(s))
  const unknown = cli.cenarios.split(",").map((x) => x.trim()).filter((x) => x && !SCENARIOS.includes(x))
  const password = env.LOADTEST_PASSWORD ?? ""

  let origin
  try {
    origin = assertTargetAllowed(cli.alvo, (env.LOADTEST_ALLOW_HOSTS ?? "").split(","))
    if (!Number.isInteger(sessions) || sessions < 1 || sessions > MAX_BROWSER_SESSIONS) {
      throw new Error(`RECUSADO: --sessoes precisa ser de 1 a ${MAX_BROWSER_SESSIONS} (o login tem limite por IP; cada sessão, o vendedor e o admin gastam uma entrada).`)
    }
    if (sessions > BROWSER_NOTICE_SESSIONS && !cli["avisei-vercel"]) {
      throw new Error(`RECUSADO: ${sessions} sessões passam de ${BROWSER_NOTICE_SESSIONS}. Avise a Vercel antes (loadtest/README.md) e repita com --avisei-vercel.`)
    }
    if (unknown.length) throw new Error(`Cenário(s) desconhecido(s): ${unknown.join(", ")}. Opções: ${SCENARIOS.join(", ")}.`)
    if (scenarios.length === 0) throw new Error("Nenhum cenário escolhido.")
    if (!["chromium", "chrome", "msedge"].includes(cli.canal)) throw new Error("--canal precisa ser chromium, chrome ou msedge.")
    if (password.length < MIN_PASSWORD) throw new Error(`Defina LOADTEST_PASSWORD (a senha das contas sintéticas, ${MIN_PASSWORD}+ caracteres), a mesma usada ao semear.`)
  } catch (error) {
    out(error instanceof Error ? error.message : String(error))
    return { exitCode: 2 }
  }

  const bypass = env.VERCEL_AUTOMATION_BYPASS_SECRET ?? ""
  const client = makeClient(origin, { bypassSecret: bypass })
  let syntheticListings
  try {
    syntheticListings = await verifyTargetReady(origin, client, { fetchImpl: deps.fetchImpl ?? fetch })
  } catch (error) {
    out(error instanceof Error ? error.message : String(error))
    return { exitCode: 2 }
  }

  out(`Alvo: ${origin} (confirmado como deploy de teste; ${syntheticListings} anúncio(s) sintéticos)`)
  out(`${sessions} sessão(ões) de navegador; cenários: ${scenarios.join(", ")}`)
  if (scenarios.includes("forca-bruta")) out("Atenção: o cenário forca-bruta bloqueia o login deste IP por cerca de 10 minutos.")
  if (!cli["sem-espera"] && origin.startsWith("https:")) {
    out("Começando em 5 s. Ctrl+C cancela.")
    await sleep(5000)
  }

  const { chromium } = await import("@playwright/test")
  const startedAt = new Date().toISOString()
  const stamp = startedAt.replace(/[:.]/g, "-")
  const base = path.join(resultsDir, `${stamp}-navegador`)
  const rec = createRecorder({ screenshotsDir: `${base}-capturas` })

  // Fora da máquina local o IP de quem testa é visto pela Vercel; na local, o corredor informa um IP para os limites de login enxergarem alguém.
  const loopback = new URL(origin).hostname === "localhost" || new URL(origin).hostname === "127.0.0.1"
  const headers = { "x-ellowin-loadtest-agent": "browser" }
  if (bypass) headers["x-vercel-protection-bypass"] = bypass
  if (loopback) headers["x-forwarded-for"] = "203.0.113.50"

  const browser = await chromium.launch({ headless: deps.headless ?? true, ...(cli.canal !== "chromium" ? { channel: cli.canal } : {}) })
  // `runId` deixa o texto de cada rodada único: repetir a jornada no mesmo banco não confunde as buscas por texto.
  const ctx = { browser, origin, password, rec, headers, states: new Map(), statePromises: new Map(), sellerState: null, runId: Date.now().toString(36) }
  const buyers = Array.from({ length: sessions }, (_, k) => k + 1)
  const report = {
    target: origin,
    startedAt,
    sessions,
    scenarios,
    channel: cli.canal,
    steps: rec.steps,
    jsErrors: rec.jsErrors,
    serverErrors: rec.serverErrors,
    warnings: rec.warnings,
    summary: [],
    ultimaUnidade: null,
    disputas: null,
    disputaConcorrente: null,
    saques: null,
    depositos: null,
    forcaBruta: null,
    verdict: null,
  }

  try {
    if (scenarios.includes("jornada")) {
      out("> jornada: compra completa com todos os compradores ao mesmo tempo")
      try {
        ctx.sellerState = await stateFor(ctx, "jornada", "vendedor", SELLER.email, "vendedor")
      } catch {
        out("  o vendedor não conseguiu entrar: as jornadas foram puladas (veja a falha no relatório)")
      }
      if (ctx.sellerState) await Promise.all(buyers.map((i) => jornada(ctx, i)))
    }
    if (scenarios.includes("ultima-unidade")) {
      if (sessions < 2) out("> ultima-unidade: pulado (precisa de 2+ sessões)")
      else {
        out("> ultima-unidade: todos disputam a única unidade ao mesmo tempo")
        report.ultimaUnidade = await ultimaUnidade(ctx, buyers)
      }
    }
    if (scenarios.includes("disputa")) {
      out("> disputa: do pedido à decisão da moderação, todos ao mesmo tempo")
      report.disputas = await Promise.all(buyers.map((i) => disputa(ctx, i)))
    }
    if (scenarios.includes("disputa-concorrente")) {
      out("> disputa-concorrente: dois moderadores decidem a mesma disputa no mesmo instante")
      report.disputaConcorrente = await disputaConcorrente(ctx)
    }
    if (scenarios.includes("deposito")) {
      out("> deposito: depósitos simultâneos na mesma carteira (teto diário)")
      report.depositos = await deposito(ctx)
    }
    if (scenarios.includes("saque")) {
      out("> saque: saques simultâneos na mesma carteira")
      report.saques = await saque(ctx)
    }
    if (scenarios.includes("conferencia")) {
      out("> conferencia: a carteira fecha depois de tudo?")
      await conferencia(ctx)
    }
    if (scenarios.includes("forca-bruta")) {
      out("> forca-bruta: limites de tentativa de login")
      report.forcaBruta = await forcaBruta(ctx)
    }
  } finally {
    await browser.close().catch(() => undefined)
  }

  report.summary = summarizeSteps(rec.steps)
  report.verdict = verdict(report)

  fs.mkdirSync(resultsDir, { recursive: true })
  fs.writeFileSync(`${base}.json`, JSON.stringify(report, null, 2))
  fs.writeFileSync(`${base}.md`, renderMarkdown(report))
  for (const s of report.summary) out(`  ${s.failed ? "FALHOU" : "ok    "} ${s.step}: ${s.count}x, p95 ${s.p95} ms${s.failed ? `, ${s.failed} falha(s)` : ""}`)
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
