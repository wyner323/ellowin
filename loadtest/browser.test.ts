import http from "node:http"
import type { AddressInfo } from "node:net"
import { describe, expect, it } from "vitest"
import { BROWSER_NOTICE_SESSIONS, MAX_BROWSER_SESSIONS } from "./accounts.mjs"
import fs from "node:fs"
import { DAILY_DEPOSIT_CAP_CENTS, DEPOSITOR, WITHDRAWER } from "./accounts.mjs"
import { SCENARIOS, main, renderMarkdown, verdict } from "./browser.mjs"
import { summarizeSteps } from "./browser/core.mjs"
import { makeClient } from "./client.mjs"
import { LOADTEST_HEADER } from "./guard.mjs"
import { verifyTargetReady } from "./target.mjs"

/**
 * O agente de navegador de verdade (Playwright) só roda contra um app com banco: aqui ficam as travas, o veredito, o relatório e
 * a conferência do alvo, que não precisam de navegador. O fluxo inteiro foi exercitado contra o app real em Postgres local.
 */

const PASSWORD = "uma-senha-de-teste-12345"
const run = (argv: string[], env: Record<string, string> = { LOADTEST_PASSWORD: PASSWORD }, fetchImpl?: typeof fetch) => {
  const lines: string[] = []
  return main(argv, env, { out: (l: string) => lines.push(l), resultsDir: "unused", fetchImpl }).then((r) => ({ ...r, text: lines.join(" | ") }))
}
const neverFetch = (async () => {
  throw new Error("não devia abrir conexão")
}) as unknown as typeof fetch

describe("browser: travas antes de abrir qualquer conexão", () => {
  it("recusa a produção", async () => {
    const r = await run(["--alvo", "https://ellowin.com.br"], undefined, neverFetch)
    expect(r.exitCode).toBe(2)
    expect(r.text).toMatch(/produção/)
  })

  it("recusa sessões fora do limite e acima do aviso sem --avisei-vercel", async () => {
    for (const n of ["0", "-1", String(MAX_BROWSER_SESSIONS + 1), "abc", "2.5"]) {
      const r = await run(["--alvo", "http://localhost:3100", `--sessoes=${n}`], undefined, neverFetch)
      expect(r.exitCode, n).toBe(2)
      expect(r.text, n).toMatch(/--sessoes/)
    }
    const heavy = await run(["--alvo", "http://localhost:3100", "--sessoes", String(BROWSER_NOTICE_SESSIONS + 1)], undefined, neverFetch)
    expect(heavy.exitCode).toBe(2)
    expect(heavy.text).toMatch(/Avise a Vercel/)
  })

  it("exige a senha das contas sintéticas (12+ caracteres) e cenários válidos", async () => {
    expect((await run(["--alvo", "http://localhost:3100"], {}, neverFetch)).text).toMatch(/LOADTEST_PASSWORD/)
    expect((await run(["--alvo", "http://localhost:3100"], { LOADTEST_PASSWORD: "curta" }, neverFetch)).text).toMatch(/LOADTEST_PASSWORD/)
    expect((await run(["--alvo", "http://localhost:3100", "--cenarios", "jornada,voar"], undefined, neverFetch)).text).toMatch(/desconhecido/)
    expect((await run(["--alvo", "http://localhost:3100", "--canal", "firefox"], undefined, neverFetch)).text).toMatch(/--canal/)
  })

  it("alvo que não se anuncia como teste: recusa antes de abrir o navegador", async () => {
    const notAnnounced = (async () => new Response("", { status: 200 })) as unknown as typeof fetch
    const r = await run(["--alvo", "http://localhost:3100", "--sem-espera"], undefined, notAnnounced)
    expect(r.exitCode).toBe(2)
    expect(r.text).toMatch(/não anunciou/)
  })
})

describe("target: banco descartável provado pelo sitemap", () => {
  const serve = (sitemap: string | null) =>
    new Promise<{ origin: string; close: () => Promise<void> }>((resolve) => {
      const server = http.createServer((req, res) => {
        if (req.url === "/sitemap.xml") {
          if (sitemap === null) return void res.writeHead(500).end("erro")
          return void res.writeHead(200, { "content-type": "application/xml" }).end(sitemap)
        }
        res.writeHead(200, { [LOADTEST_HEADER]: "ready" }).end("<html></html>")
      })
      server.listen(0, "127.0.0.1", () =>
        resolve({
          origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          close: () => new Promise<void>((done) => {
            server.closeAllConnections()
            server.close(() => done())
          }),
        }),
      )
    })
  const xml = (...paths: string[]) => `<urlset>${paths.map((p) => `<url><loc>https://ellowin.com.br${p}</loc></url>`).join("")}</urlset>`

  it("aceita catálogo sintético (inclui os anúncios das jornadas e o da última unidade)", async () => {
    const site = await serve(xml("/produtos/carga-1", "/produtos/carga-9001", "/produtos/carga-9900", "/jogos/valorant"))
    try {
      expect(await verifyTargetReady(site.origin, makeClient(site.origin))).toBe(3)
    } finally {
      await site.close()
    }
  })

  it("recusa anúncio real e sitemap que não responde", async () => {
    const real = await serve(xml("/produtos/carga-1", "/produtos/conta-valorant-radiante"))
    const down = await serve(null)
    try {
      await expect(verifyTargetReady(real.origin, makeClient(real.origin))).rejects.toThrow(/não são sintéticos/)
      await expect(verifyTargetReady(down.origin, makeClient(down.origin))).rejects.toThrow(/não consegui conferir o catálogo/)
    } finally {
      await real.close()
      await down.close()
    }
  })
})

describe("browser: veredito e relatório", () => {
  const base = () => ({
    target: "http://localhost:3100",
    startedAt: "2026-11-29T00:00:00.000Z",
    sessions: 3,
    scenarios: ["jornada"],
    channel: "chromium",
    steps: [{ scenario: "jornada", session: "comprador-1", step: "login", ok: true, ms: 100 }],
    jsErrors: [] as { session: string; message: string }[],
    serverErrors: [] as { session: string; status: number; url: string }[],
    warnings: [] as string[],
    summary: [] as unknown[],
    ultimaUnidade: null as null | { disputed: number; winners: number; refusals: string[] },
    disputas: null as null | { ok: boolean; outcome?: string }[],
    disputaConcorrente: null as null | { decided: number; refused: number; refusals: string[]; winner: string | null },
    saques: null as null | { attempted: number; succeeded: number; refusals: string[]; before: number; after: number; expectedWinners: number },
    depositos: null as null | { attempted: number; succeeded: number; refusals: string[]; before: number; after: number; expectedWinners: number },
    forcaBruta: null,
    verdict: { passed: true, reasons: [] as string[] },
  })

  it("aprova quando tudo deu certo e a última unidade teve exatamente um vencedor", () => {
    const r = base()
    r.ultimaUnidade = { disputed: 4, winners: 1, refusals: ["Item esgotado.", "Item esgotado.", "Item esgotado."] }
    expect(verdict(r).passed).toBe(true)
  })

  it("reprova: passo falho, erro de JavaScript, 5xx, duas unidades vendidas, nenhuma vendida e perdedor sem recusa", () => {
    const failedStep = { ...base(), steps: [{ scenario: "jornada", session: "c", step: "compra", ok: false, ms: 1, detail: "x" }] }
    expect(verdict(failedStep).passed).toBe(false)
    expect(verdict({ ...base(), jsErrors: [{ session: "c", message: "x" }] }).passed).toBe(false)
    expect(verdict({ ...base(), serverErrors: [{ session: "c", status: 500, url: "/" }] }).passed).toBe(false)

    const sold2 = { ...base(), ultimaUnidade: { disputed: 5, winners: 2, refusals: ["a", "b", "c"] } }
    expect(verdict(sold2).reasons.join()).toMatch(/2 compradores ficaram com 1 unidade/)
    const sold0 = { ...base(), ultimaUnidade: { disputed: 5, winners: 0, refusals: ["a", "b", "c", "d", "e"] } }
    expect(verdict(sold0).passed).toBe(false)
    const silent = { ...base(), ultimaUnidade: { disputed: 5, winners: 1, refusals: ["a"] } }
    expect(verdict(silent).reasons.join()).toMatch(/sem recusa/)
  })

  it("um comprador só não faz corrida: sem veredito de última unidade", () => {
    expect(verdict({ ...base(), ultimaUnidade: { disputed: 1, winners: 0, refusals: [] } }).passed).toBe(true)
  })

  it("duas decisões valendo na mesma disputa, ou nenhuma, reprovam; uma e uma aprova", () => {
    const race = (decided: number, refused: number) => ({ ...base(), disputaConcorrente: { decided, refused, refusals: [], winner: "comprador" } })
    expect(verdict(race(1, 1)).passed).toBe(true)
    expect(verdict(race(2, 0)).reasons.join()).toMatch(/2 decisão\(ões\) valeram/)
    expect(verdict(race(0, 2)).passed).toBe(false)
  })

  it("saques e depósitos simultâneos: o número que valeu tem que ser o esperado (nem mais, nem menos)", () => {
    const wallet = (succeeded: number, expectedWinners: number) => ({ attempted: 4, succeeded, refusals: [], before: 0, after: 0, expectedWinners })
    expect(verdict({ ...base(), saques: wallet(1, 1), depositos: wallet(3, 3) }).passed).toBe(true)
    expect(verdict({ ...base(), saques: wallet(2, 1) }).reasons.join()).toMatch(/saques simultâneos.*2 valeram \(esperado: 1\)/)
    expect(verdict({ ...base(), depositos: wallet(4, 3) }).passed).toBe(false)
    expect(verdict({ ...base(), depositos: wallet(2, 3) }).passed).toBe(false)
  })

  it("o relatório mostra disputas, a decisão simultânea e as corridas de carteira", () => {
    const r = {
      ...base(),
      disputas: [{ ok: true, outcome: "comprador" }, { ok: true, outcome: "vendedor" }, { ok: false }],
      disputaConcorrente: { decided: 1, refused: 1, refusals: ["Esta disputa já foi encerrada por outra decisão."], winner: "vendedor" },
      saques: { attempted: 4, succeeded: 1, refusals: ["Saldo disponível insuficiente."], before: 50000, after: 20000, expectedWinners: 1 },
      depositos: { attempted: 4, succeeded: 3, refusals: ["limite"], before: 50000, after: 950000, expectedWinners: 3 },
    }
    const md = renderMarkdown({ ...r, summary: [] })
    for (const piece of ["## Disputas", "2 de 3", "dois moderadores", "Saques simultâneos", "Depósitos simultâneos", "valeram: 3 (esperado: 3)"]) expect(md, piece).toContain(piece)
  })

  it("aviso não reprova, mas aparece no relatório", () => {
    const r = { ...base(), warnings: ["comprador-3: o visitante só viu a avaliação na tentativa 2"] }
    expect(verdict(r).passed).toBe(true)
    expect(renderMarkdown({ ...r, summary: summarizeSteps(r.steps) })).toContain("Avisos (passaram, mas olhe)")
  })

  it("resume os passos por cenário e passo, com percentis", () => {
    const steps = [10, 20, 30, 40, 1000].map((ms, k) => ({ scenario: "jornada", session: `c${k}`, step: "compra", ok: k !== 4, ms }))
    const [s] = summarizeSteps(steps)
    expect(s).toMatchObject({ step: "jornada / compra", count: 5, failed: 1, p50: 30, p95: 1000, max: 1000 })
  })
})

describe("browser: cenários e constantes que espelham o app", () => {
  it("lista os cenários na ordem em que rodam, com a força bruta por último (ela bloqueia o login do IP)", () => {
    expect(SCENARIOS).toEqual(["jornada", "ultima-unidade", "disputa", "disputa-concorrente", "deposito", "saque", "conferencia", "forca-bruta"])
  })

  it("o teto diário de depósito do agente é o do app (se o app mudar, a corrida de depósito precisa mudar junto)", () => {
    const wallet = fs.readFileSync("app/actions/wallet.ts", "utf8")
    const cap = /MAX_DAILY_DEPOSIT_CENTS\s*=\s*([0-9_]+)/.exec(wallet)?.[1]
    expect(Number((cap ?? "").replace(/_/g, ""))).toBe(DAILY_DEPOSIT_CAP_CENTS)
    // o saque do agente (R$ 300,00) tem que passar do mínimo do app
    const min = /cents === null \|\| cents < ([0-9]+)\)[\s\S]{0,80}O saque mínimo/.exec(wallet)?.[1]
    expect(Number(min)).toBeGreaterThan(0)
    expect(WITHDRAWER.requestCents).toBeGreaterThanOrEqual(Number(min))
  })

  it("os pedidos das corridas são compatíveis com o que o semeador deixa na carteira", () => {
    // saque: R$ 300 de R$ 500 => cabe um só; depósito: R$ 3.000 em teto de R$ 10.000 com R$ 500 já depositados => cabem três
    expect(Math.floor(WITHDRAWER.fundsCents / WITHDRAWER.requestCents)).toBe(1)
    expect(Math.floor((DAILY_DEPOSIT_CAP_CENTS - DEPOSITOR.fundsCents) / DEPOSITOR.requestCents)).toBe(3)
  })
})
