import { randomBytes } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { abuso } from "./agents/abuso.mjs"
import { sondagem } from "./agents/sondagem.mjs"
import { makeClient } from "./client.mjs"
import { expectedRequests, makeBreaker, percentile, rateAt, runLoad } from "./engine.mjs"
import { LOADTEST_HEADER, NOTICE_THRESHOLD_RPS, PROFILES, assertProfileAllowed, assertSyntheticCatalog, assertTargetAllowed, peakRps, verifyTargetMarker } from "./guard.mjs"
import { main, verdict } from "./run.mjs"

// ---------------------------------------------------------------------------------------------------------------------
// Travas
// ---------------------------------------------------------------------------------------------------------------------

describe("guard: alvo permitido", () => {
  it("recusa a produção, seus subdomínios e variações de escrita", () => {
    for (const url of [
      "https://ellowin.com.br",
      "https://www.ellowin.com.br/qualquer",
      "https://app.ellowin.com.br",
      "https://ELLOWIN.COM.BR",
      "https://ellowin.com.br.",
      "https://ellowin.com.br:443",
    ]) {
      expect(() => assertTargetAllowed(url), url).toThrow(/produção/)
    }
  })

  it("nem a lista de hosts permitidos libera a produção", () => {
    expect(() => assertTargetAllowed("https://ellowin.com.br", ["ellowin.com.br"])).toThrow(/produção/)
    expect(() => assertTargetAllowed("https://www.ellowin.com.br", ["www.ellowin.com.br"])).toThrow(/produção/)
  })

  it("recusa o que não é preview nem máquina local", () => {
    for (const url of ["https://evil.com", "https://ellowin.com.br.evil.com", "https://ellowin.com", "https://example.vercel.app.evil.com", "https://vercel.app.evil.com"]) {
      expect(() => assertTargetAllowed(url), url).toThrow(/RECUSADO/)
    }
  })

  it("recusa IP direto fora da máquina local, http fora dela, usuário/senha e URL inválida", () => {
    expect(() => assertTargetAllowed("https://76.76.21.21")).toThrow(/IP direto/)
    expect(() => assertTargetAllowed("http://ellowin-git-x.vercel.app")).toThrow(/https/)
    expect(() => assertTargetAllowed("https://user:pass@ellowin-git-x.vercel.app")).toThrow(/usuário/)
    expect(() => assertTargetAllowed("não é url")).toThrow(/inválido/)
  })

  it("aceita preview da Vercel, máquina local e host da lista, devolvendo só a origem", () => {
    expect(assertTargetAllowed("https://ellowin-git-teste-time.vercel.app/algum/caminho?x=1")).toBe("https://ellowin-git-teste-time.vercel.app")
    expect(assertTargetAllowed("http://localhost:3100")).toBe("http://localhost:3100")
    expect(assertTargetAllowed("http://127.0.0.1:3100/")).toBe("http://127.0.0.1:3100")
    expect(assertTargetAllowed("https://staging.exemplo.dev", ["staging.exemplo.dev"])).toBe("https://staging.exemplo.dev")
  })
})

describe("guard: perfis", () => {
  it("perfil acima do limite exige a confirmação de que a Vercel foi avisada", () => {
    for (const name of Object.keys(PROFILES)) {
      const needs = peakRps(PROFILES[name as keyof typeof PROFILES]) > NOTICE_THRESHOLD_RPS
      if (needs) {
        expect(() => assertProfileAllowed(name), name).toThrow(/Avise a Vercel/)
        expect(assertProfileAllowed(name, { vercelNotified: true })).toBe(PROFILES[name as keyof typeof PROFILES])
      } else {
        expect(assertProfileAllowed(name)).toBe(PROFILES[name as keyof typeof PROFILES])
      }
    }
    expect(() => assertProfileAllowed("estresse")).toThrow()
    expect(() => assertProfileAllowed("pico")).toThrow()
    expect(() => assertProfileAllowed("fumaca")).not.toThrow()
    expect(() => assertProfileAllowed("rampa")).not.toThrow()
    expect(() => assertProfileAllowed("inexistente")).toThrow(/desconhecido/)
  })
})

describe("guard: o alvo precisa se anunciar como deploy de teste", () => {
  const reply = (status: number, headers: Record<string, string> = {}) => (async () => new Response("", { status, headers })) as unknown as typeof fetch

  it("aceita só com o cabeçalho certo", async () => {
    await expect(verifyTargetMarker("https://x.vercel.app", { fetchImpl: reply(200, { [LOADTEST_HEADER]: "ready" }) })).resolves.toBeUndefined()
  })

  it("recusa sem o cabeçalho (é assim que a produção responde), com valor errado e em redirecionamento", async () => {
    await expect(verifyTargetMarker("https://x.vercel.app", { fetchImpl: reply(200) })).rejects.toThrow(/não anunciou/)
    await expect(verifyTargetMarker("https://x.vercel.app", { fetchImpl: reply(200, { [LOADTEST_HEADER]: "yes" }) })).rejects.toThrow(/não anunciou/)
    await expect(verifyTargetMarker("https://x.vercel.app", { fetchImpl: reply(307, { location: "https://ellowin.com.br/", [LOADTEST_HEADER]: "ready" }) })).rejects.toThrow(/redirecionou/)
  })

  it("explica a Proteção de Deploy da Vercel quando o alvo responde 401/403", async () => {
    await expect(verifyTargetMarker("https://x.vercel.app", { fetchImpl: reply(401) })).rejects.toThrow(/Proteção de Deploy/)
  })

  it("alvo fora do ar vira erro claro", async () => {
    const down = (async () => {
      throw new Error("ECONNREFUSED")
    }) as unknown as typeof fetch
    await expect(verifyTargetMarker("http://localhost:1", { fetchImpl: down })).rejects.toThrow(/ECONNREFUSED/)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Motor
// ---------------------------------------------------------------------------------------------------------------------

describe("guard: o banco por trás do alvo tem que ser descartável", () => {
  it("aceita só anúncios sintéticos (semeador e semente do E2E)", () => {
    expect(assertSyntheticCatalog(["/produtos/carga-1", "/produtos/carga-300", "/produtos/conta-valorant-e2e", "/jogos/valorant", "/loja/loja-carga-1"])).toBe(3)
    expect(assertSyntheticCatalog([])).toBe(0)
    expect(assertSyntheticCatalog(["/jogos/valorant", "/ajuda"])).toBe(0)
  })

  it("recusa qualquer anúncio que pareça dado real", () => {
    for (const real of ["/produtos/conta-valorant-radiante-79", "/produtos/carga", "/produtos/carga-1-real", "/produtos/e2e", "/produtos/Carga-1", "/produtos/x-e2e-y", "/produtos/outra-e2e", "/produtos/carga-de-moedas"]) {
      expect(() => assertSyntheticCatalog(["/produtos/carga-1", real]), real).toThrow(/não são sintéticos/)
    }
  })
})

describe("engine: matemática", () => {
  it("percentil", () => {
    expect(percentile([], 95)).toBe(0)
    expect(percentile([5], 99)).toBe(5)
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1)
    expect(percentile(hundred, 50)).toBe(50)
    expect(percentile(hundred, 95)).toBe(95)
    expect(percentile(hundred, 99)).toBe(99)
  })

  it("taxa por instante e total previsto", () => {
    const stages = [
      { seconds: 10, rps: 10 },
      { seconds: 10, rps: 30 },
      { seconds: 10, rps: 0 },
    ]
    expect(rateAt(stages, 0)).toBe(10)
    expect(rateAt(stages, 10)).toBe(10)
    expect(rateAt(stages, 15)).toBe(20)
    expect(rateAt(stages, 20)).toBe(30)
    expect(rateAt(stages, 25)).toBe(15)
    expect(rateAt(stages, 30)).toBe(0)
    // 10 s a 10 + (10→30 em 10 s = 200) + (30→0 em 10 s = 150)
    expect(expectedRequests(stages)).toBe(100 + 200 + 150)
  })

  it("disjuntor: dispara com muitos erros ou p95 alto e fica quieto com tráfego saudável", () => {
    const calm = makeBreaker({ window: 10, maxErrorRate: 0.25, maxP95Ms: 1000 })
    for (let i = 0; i < 30; i++) expect(calm.record({ status: 200, ms: 50 })).toBeNull()

    const errors = makeBreaker({ window: 10, maxErrorRate: 0.25, maxP95Ms: 1000 })
    let reason: string | null = null
    for (let i = 0; i < 10; i++) reason = errors.record({ status: i < 4 ? 503 : 200, ms: 10 })
    expect(reason).toMatch(/erros/)

    const slow = makeBreaker({ window: 10, maxErrorRate: 0.25, maxP95Ms: 1000 })
    for (let i = 0; i < 10; i++) reason = slow.record({ status: 200, ms: 5000 })
    expect(reason).toMatch(/p95/)

    const network = makeBreaker({ window: 10, maxErrorRate: 0.25, maxP95Ms: 1000 })
    for (let i = 0; i < 10; i++) reason = network.record({ status: 0, ms: 5 })
    expect(reason).toMatch(/erros/)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Site de mentira: uma versão correta e uma com falhas plantadas
// ---------------------------------------------------------------------------------------------------------------------

type Fake = { origin: string; close: () => Promise<void>; hits: { path: string; method: string }[] }

function startFake(mode: "seguro" | "falhas" | "lento" | "quebrado", opts: { announce?: boolean; sitemap?: string[] | null } = {}): Promise<Fake> {
  const announce = opts.announce ?? true
  const sitemap = opts.sitemap === undefined ? ["/produtos/carga-1", "/produtos/carga-2", "/jogos/valorant", "/loja/loja-carga-1"] : opts.sitemap
  const hits: Fake["hits"] = []
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://fake")
    const pathname = url.pathname
    hits.push({ path: pathname, method: req.method ?? "GET" })
    for await (const chunk of req) void chunk // consome o corpo

    const send = (status: number, body = "", extra: Record<string, string> = {}) => {
      const nonce = randomBytes(9).toString("base64")
      const headers: Record<string, string> = { "content-type": "text/html; charset=utf-8", ...extra }
      if (mode !== "falhas") {
        Object.assign(headers, {
          "x-content-type-options": "nosniff",
          "x-frame-options": "DENY",
          "referrer-policy": "strict-origin-when-cross-origin",
          "cross-origin-opener-policy": "same-origin",
          "x-permitted-cross-domain-policies": "none",
          "permissions-policy": "camera=()",
          "content-security-policy": `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`,
        })
      } else {
        headers["content-security-policy"] = "default-src *; script-src 'unsafe-inline' 'unsafe-eval'"
        headers["x-powered-by"] = "Next.js"
        headers["access-control-allow-origin"] = "*"
      }
      if (announce && pathname === "/") headers[LOADTEST_HEADER] = "ready"
      res.writeHead(status, headers)
      res.end(body)
    }

    if (mode === "quebrado" && pathname !== "/" && pathname !== "/sitemap.xml") return send(500, "erro")
    if (mode === "lento") await new Promise((resolve) => setTimeout(resolve, 300))

    const origin = req.headers.origin
    const host = req.headers.host
    if (req.method === "POST" && req.headers["next-action"]) {
      if (mode === "falhas") return send(200, "ok")
      if (!origin || new URL(origin).host !== host) return send(403, "Origem não permitida.")
      return send(404, "")
    }

    if (["PUT", "DELETE", "PATCH"].includes(req.method ?? "")) return send(mode === "falhas" ? 200 : 405, "")
    if (pathname === "/sitemap.xml") {
      if (!sitemap) return send(500, "erro")
      return send(200, `<urlset>${sitemap.map((p) => `<url><loc>https://ellowin.com.br${p}</loc></url>`).join("")}</urlset>`, { "content-type": "application/xml" })
    }
    if (pathname === "/") return send(200, `<html><script src="/_next/static/chunks/app.js"></script></html>`)
    if (pathname.endsWith(".map")) return send(mode === "falhas" ? 200 : 404, "{}")
    if (pathname === "/.env") return send(mode === "falhas" ? 200 : 404, mode === "falhas" ? "DATABASE_URL=postgres://u:p@h/db" : "")
    if (pathname === "/api/cron/sla") return send(mode === "falhas" ? 200 : 401, "{}")
    if (["/api/produtos/upload", "/api/perfil/avatar", "/api/perfil/banner"].includes(pathname)) return send(mode === "falhas" ? 200 : 401, "{}")
    if (pathname === "/api/auth/get-session") return send(200, "null")
    if (pathname.startsWith("/api/auth/")) return send(mode === "falhas" ? 200 : 404, "")
    if (["/painel/vendedor", "/admin", "/admin/conferencia", "/admin/disputas", "/admin/usuarios", "/carteira", "/pedidos", "/conta", "/favoritos", "/painel/vendedor/vendas/exportar", "/painel/vendedor/extrato/exportar"].includes(pathname)) {
      if (mode === "falhas") return send(200, "Saldo disponível R$ 10,00 Dados da entrega")
      // o que o app de verdade faz: staff anônimo vai para a home; páginas com loading redirecionam no streaming (status 200)
      if (pathname.startsWith("/admin")) return send(307, "", { location: "/" })
      if (pathname === "/carteira" || pathname === "/pedidos") return send(200, "<html>NEXT_REDIRECT;replace;/entrar;307;</html>")
      return send(307, "", { location: "/entrar?next=" + pathname })
    }
    if (pathname === "/busca") return send(200, mode === "falhas" ? `<p>${url.searchParams.get("q") ?? ""}</p>` : "<p>resultado</p>")
    if (pathname === "/api/busca/sugestoes") return send(200, `{"suggestions":[]}`, { "content-type": "application/json" })
    if (pathname === "/.well-known/security.txt") return send(200, "Contact: mailto:x@y.z\nExpires: 2099-01-01T00:00:00Z", { "content-type": "text/plain" })
    if (pathname === "/robots.txt") return send(200, "User-agent: *", { "content-type": "text/plain" })
    if (req.method === "OPTIONS") return send(204, "")
    if (/^\/(catalogo|jogos|ajuda|vender)/.test(pathname)) return send(200, "<html>pagina</html>")
    return send(404, "<html>nao encontrado</html>")
  })

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        origin: `http://127.0.0.1:${port}`,
        hits,
        close: () => new Promise<void>((done) => {
          server.closeAllConnections()
          server.close(() => done())
        }),
      })
    })
  })
}

describe("engine: carga de verdade contra um servidor local", () => {
  it("segue a taxa pedida (±) e mede status e latência", async () => {
    const site = await startFake("seguro")
    try {
      const client = makeClient(site.origin)
      const { samples, dropped, aborted } = await runLoad({
        stages: [{ seconds: 1, rps: 40 }],
        maxInFlight: 50,
        pick: () => ({ label: "api", send: (signal: AbortSignal) => client.send("/api/busca/sugestoes?q=v", { signal }) }),
      })
      expect(aborted).toBeNull()
      expect(dropped).toBe(0)
      expect(samples.length).toBeGreaterThan(25)
      expect(samples.length).toBeLessThan(55)
      expect(samples.every((s: { status: number }) => s.status === 200)).toBe(true)
    } finally {
      await site.close()
    }
  })

  it("aborta sozinho quando o alvo começa a devolver 5xx", async () => {
    const site = await startFake("quebrado")
    try {
      const client = makeClient(site.origin)
      const { samples, aborted, elapsedSeconds } = await runLoad({
        stages: [{ seconds: 10, rps: 60 }],
        maxInFlight: 100,
        breaker: makeBreaker({ window: 20, maxErrorRate: 0.25, maxP95Ms: 15_000 }),
        pick: () => ({ label: "x", send: (signal: AbortSignal) => client.send("/qualquer", { signal }) }),
      })
      expect(aborted).toMatch(/erros/)
      expect(elapsedSeconds).toBeLessThan(5)
      expect(samples.length).toBeLessThan(300)
    } finally {
      await site.close()
    }
  })

  it("não acumula fila: acima do limite de simultâneos o excesso é contado como descartado", async () => {
    const site = await startFake("lento")
    try {
      const client = makeClient(site.origin)
      const { samples, dropped } = await runLoad({
        stages: [{ seconds: 1, rps: 60 }],
        maxInFlight: 3,
        pick: () => ({ label: "x", send: (signal: AbortSignal) => client.send("/api/busca/sugestoes?q=v", { signal }) }),
      })
      expect(dropped).toBeGreaterThan(10)
      expect(samples.length).toBeLessThan(20)
    } finally {
      await site.close()
    }
  })
})

describe("agentes de segurança contra o site de mentira", () => {
  let secure: Fake
  let flawed: Fake
  beforeAll(async () => {
    secure = await startFake("seguro")
    flawed = await startFake("falhas")
  })
  afterAll(async () => {
    await secure.close()
    await flawed.close()
  })

  it("sondagem: o site correto passa em todas as verificações", async () => {
    const results = await sondagem.run(makeClient(secure.origin))
    const failed = results.filter((r: { ok: boolean }) => !r.ok)
    expect(failed, JSON.stringify(failed)).toEqual([])
    expect(results.length).toBeGreaterThanOrEqual(16)
  })

  it("sondagem: o site com falhas plantadas é pego em cada uma delas", async () => {
    const results = await sondagem.run(makeClient(flawed.origin))
    const failedIds = results.filter((r: { ok: boolean }) => !r.ok).map((r: { id: string }) => r.id)
    for (const id of ["cabecalhos", "csp", "mapas", "arquivos", "acao-origem-estranha", "acao-sem-origem", "auth-desativado", "cron", "uploads", "paineis", "reflexao", "metodos", "cors"]) {
      expect(failedIds, id).toContain(id)
    }
  })

  it("abuso: o site correto passa e o com falhas reprova (cron e upload deixam de dar 401)", async () => {
    const good = await abuso.run(makeClient(secure.origin))
    expect(good.filter((r: { ok: boolean }) => !r.ok)).toEqual([])
    const bad = await abuso.run(makeClient(flawed.origin))
    const failedIds = bad.filter((r: { ok: boolean }) => !r.ok).map((r: { id: string }) => r.id)
    expect(failedIds).toContain("rajada-cron")
    expect(failedIds).toContain("rajada-upload")
  })

  it("o cliente nunca troca de host por causa do caminho", async () => {
    const client = makeClient(secure.origin)
    await expect(client.request("//evil.example/x")).rejects.toThrow(/inválido/)
    await expect(client.request("http://evil.example/x")).rejects.toThrow(/inválido/)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Corredor inteiro
// ---------------------------------------------------------------------------------------------------------------------

describe("run: ponta a ponta", () => {
  const dirs: string[] = []
  const tmp = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ellowin-loadtest-"))
    dirs.push(dir)
    return dir
  }
  afterAll(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
  })

  it("alvo de produção: recusa antes de abrir qualquer conexão", async () => {
    const lines: string[] = []
    const { exitCode } = await main(["--alvo", "https://ellowin.com.br", "--perfil", "fumaca"], {}, {
      out: (l: string) => lines.push(l),
      fetchImpl: (async () => {
        throw new Error("não devia abrir conexão")
      }) as unknown as typeof fetch,
    })
    expect(exitCode).toBe(2)
    expect(lines.join("\n")).toMatch(/produção/)
  })

  it("alvo que não se anuncia como teste: recusa (o caso de um alias de produção)", async () => {
    const site = await startFake("seguro", { announce: false })
    try {
      const lines: string[] = []
      const { exitCode } = await main(["--alvo", site.origin], {}, { out: (l: string) => lines.push(l), resultsDir: tmp() })
      expect(exitCode).toBe(2)
      expect(lines.join("\n")).toMatch(/não anunciou/)
      expect(site.hits.length).toBe(1) // só a conferência da página inicial; nada de carga
    } finally {
      await site.close()
    }
  })

  it("preview ligado ao banco real (anúncios que não são sintéticos): recusa antes de qualquer teste", async () => {
    const site = await startFake("seguro", { sitemap: ["/produtos/carga-1", "/produtos/conta-valorant-radiante-79"] })
    try {
      const lines: string[] = []
      const { exitCode } = await main(["--alvo", site.origin, "--sem-espera"], {}, { out: (l: string) => lines.push(l), resultsDir: tmp() })
      expect(exitCode).toBe(2)
      expect(lines.join(" | ")).toMatch(/não são sintéticos/)
      expect(site.hits.map((h) => h.path)).toEqual(["/", "/sitemap.xml"]) // só as duas conferências; nenhuma sondagem nem carga
    } finally {
      await site.close()
    }
  })

  it("sitemap que não responde: sem prova de banco descartável, recusa", async () => {
    const site = await startFake("seguro", { sitemap: null })
    try {
      const lines: string[] = []
      const { exitCode } = await main(["--alvo", site.origin, "--sem-espera"], {}, { out: (l: string) => lines.push(l), resultsDir: tmp() })
      expect(exitCode).toBe(2)
      expect(lines.join(" | ")).toMatch(/não consegui conferir o catálogo/)
    } finally {
      await site.close()
    }
  })

  it("perfil pesado sem o aviso à Vercel: recusa", async () => {
    const lines: string[] = []
    const { exitCode } = await main(["--alvo", "http://localhost:3100", "--perfil", "estresse"], {}, { out: (l: string) => lines.push(l) })
    expect(exitCode).toBe(2)
    expect(lines.join("\n")).toMatch(/Avise a Vercel/)
  })

  it("site correto: aprovado, com relatório em JSON e Markdown", async () => {
    const site = await startFake("seguro")
    const resultsDir = tmp()
    try {
      const lines: string[] = []
      const { exitCode, report } = await main(["--alvo", site.origin, "--perfil", "fumaca", "--sem-espera"], {}, {
        out: (l: string) => lines.push(l),
        resultsDir,
        stages: [{ seconds: 1, rps: 15 }],
      })
      expect(exitCode, lines.join("\n")).toBe(0)
      expect(report.verdict.passed).toBe(true)
      expect(report.load.overall.count).toBeGreaterThan(5)
      const files = fs.readdirSync(resultsDir)
      expect(files.some((f) => f.endsWith(".json"))).toBe(true)
      const md = fs.readFileSync(path.join(resultsDir, files.find((f) => f.endsWith(".md"))!), "utf8")
      expect(md).toContain("APROVADO")
      expect(md).toContain("Verificações de segurança")
    } finally {
      await site.close()
    }
  })

  it("site com falhas: reprovado e código de saída 1", async () => {
    const site = await startFake("falhas")
    try {
      const { exitCode, report } = await main(["--alvo", site.origin, "--agentes", "sondagem,abuso", "--sem-espera"], {}, { out: () => undefined, resultsDir: tmp() })
      expect(exitCode).toBe(1)
      expect(report.verdict.passed).toBe(false)
      expect(report.checks.filter((c: { ok: boolean }) => !c.ok).length).toBeGreaterThan(8)
    } finally {
      await site.close()
    }
  })

  it("veredito: carga interrompida, erro alto, p95 alto e descartes reprovam", () => {
    const load = (over: object) => ({ overall: { errorRate: 0, p95: 100 }, aborted: null, dropped: 0, ...over })
    const base = { checks: [] as { ok: boolean }[], load: load({}) }
    expect(verdict(base).passed).toBe(true)
    expect(verdict({ ...base, load: load({ aborted: "x" }) }).passed).toBe(false)
    expect(verdict({ ...base, load: load({ overall: { errorRate: 0.05, p95: 100 } }) }).passed).toBe(false)
    expect(verdict({ ...base, load: load({ overall: { errorRate: 0, p95: 4000 } }) }).passed).toBe(false)
    expect(verdict({ ...base, load: load({ dropped: 3 }) }).passed).toBe(false)
    expect(verdict({ checks: [{ ok: false }], load: null }).passed).toBe(false)
  })
})
