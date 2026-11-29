// Núcleo do agente de navegador: gravador de passos (tempo + falha + captura de tela), login pela tela como uma pessoa faria e
// observação de erros de JavaScript e respostas 5xx de cada sessão.

import fs from "node:fs"
import path from "node:path"
import { percentile } from "../engine.mjs"

export const STEP_TIMEOUT_MS = 30_000

export function createRecorder({ screenshotsDir }) {
  /** @type {{ scenario: string, session: string, step: string, ok: boolean, ms: number, detail?: string }[]} */
  const steps = []
  const jsErrors = []
  const serverErrors = []
  /** Coisas que passaram mas merecem olhar (ex.: algo que só apareceu depois de recarregar). */
  const warnings = []

  /**
   * Roda um passo. Em falha grava a mensagem (1ª linha), tira uma captura de tela e RELANÇA (a sessão para neste passo).
   * `page` é opcional (passos sem página).
   */
  async function step(scenario, session, name, page, fn) {
    const began = performance.now()
    try {
      const value = await fn()
      steps.push({ scenario, session, step: name, ok: true, ms: performance.now() - began })
      return value
    } catch (error) {
      const detail = String(error instanceof Error ? error.message : error).split("\n")[0].slice(0, 300)
      steps.push({ scenario, session, step: name, ok: false, ms: performance.now() - began, detail })
      if (page && screenshotsDir) {
        try {
          fs.mkdirSync(screenshotsDir, { recursive: true })
          await page.screenshot({ path: path.join(screenshotsDir, `${scenario}-${session}-${name}.png`), timeout: 5000 })
        } catch {
          // sem captura: o detalhe já diz o que houve
        }
      }
      throw error
    }
  }

  /** Observa a página: erro de JavaScript não tratado e resposta 5xx do próprio site contam como falha do teste. */
  function watch(page, label) {
    page.on("pageerror", (error) => jsErrors.push({ session: label, message: String(error.message ?? error).split("\n")[0].slice(0, 200) }))
    page.on("response", (response) => {
      if (response.status() >= 500) serverErrors.push({ session: label, status: response.status(), url: new URL(response.url()).pathname })
    })
  }

  return { steps, jsErrors, serverErrors, warnings, step, watch }
}

/** Entra pela tela de login, como uma pessoa faria. Termina em /conta. */
export async function login(page, email, password) {
  await page.goto("/entrar")
  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Senha").fill(password)
  await page.getByRole("button", { name: "Entrar", exact: true }).click()

  // Entrou (vai para /conta) ou a tela mostrou um erro: o erro diz a causa em vez de um "timeout" mudo.
  const arrived = page.waitForURL(/\/conta/).then(() => "ok", () => null)
  const alerted = page
    .getByRole("alert")
    .filter({ hasText: /\S/ })
    .first()
    .waitFor()
    .then(() => "alerta", () => null)
  const outcome = await Promise.race([arrived, alerted])
  if (outcome === "alerta") {
    const text = ((await page.getByRole("alert").filter({ hasText: /\S/ }).first().textContent()) ?? "").trim()
    if (/Muitas tentativas/i.test(text)) throw new Error("login recusado pelo limite de tentativas deste IP (espere uns 10 minutos antes de repetir)")
    if (/incorretos/i.test(text)) throw new Error("e-mail ou senha incorretos (LOADTEST_PASSWORD é a mesma usada ao semear?)")
    throw new Error(`login recusado: ${text.slice(0, 120)}`)
  }
  if (outcome !== "ok") await page.waitForURL(/\/conta/)
}

/** Resumo por (cenário, passo): quantas vezes, quantas falharam, p50/p95/máximo em ms. */
export function summarizeSteps(steps) {
  const groups = new Map()
  for (const s of steps) {
    const key = `${s.scenario} / ${s.step}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(s)
  }
  return [...groups.entries()].map(([key, list]) => {
    const times = list.map((s) => s.ms).sort((a, b) => a - b)
    return {
      step: key,
      count: list.length,
      failed: list.filter((s) => !s.ok).length,
      p50: Math.round(percentile(times, 50)),
      p95: Math.round(percentile(times, 95)),
      max: Math.round(times[times.length - 1] ?? 0),
    }
  })
}
