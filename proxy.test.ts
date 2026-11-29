import { NextRequest } from "next/server"
import { describe, expect, it } from "vitest"
import { isForeignServerAction, proxy } from "@/proxy"

const SITE = "https://ellowin.com.br"

function req(init: { method?: string; path?: string; headers?: Record<string, string> } = {}) {
  return new NextRequest(`${SITE}${init.path ?? "/"}`, { method: init.method ?? "GET", headers: { host: "ellowin.com.br", ...init.headers } })
}

describe("proxy: server actions só da própria origem", () => {
  it("ação com Origin do próprio site passa", () => {
    const r = req({ method: "POST", headers: { "next-action": "abc", origin: SITE } })
    expect(isForeignServerAction(r)).toBe(false)
    expect(proxy(r).status).toBe(200)
  })

  it("ação vinda de outro site é recusada (403)", () => {
    for (const origin of ["https://evil.example", "https://ellowin.com.br.evil.example", "https://ellowin.com", "null", "isto não é url"]) {
      const r = req({ method: "POST", headers: { "next-action": "abc", origin } })
      expect(isForeignServerAction(r), origin).toBe(true)
      expect(proxy(r).status, origin).toBe(403)
    }
  })

  it("ação SEM Origin só passa com Sec-Fetch-Site same-origin (o buraco que o Next deixa aberto)", () => {
    expect(isForeignServerAction(req({ method: "POST", headers: { "next-action": "abc" } }))).toBe(true)
    expect(isForeignServerAction(req({ method: "POST", headers: { "next-action": "abc", "sec-fetch-site": "cross-site" } }))).toBe(true)
    expect(isForeignServerAction(req({ method: "POST", headers: { "next-action": "abc", "sec-fetch-site": "same-origin" } }))).toBe(false)
  })

  it("atrás do proxy da Vercel vale o host encaminhado (x-forwarded-host)", () => {
    const r = req({ method: "POST", headers: { host: "interno.vercel", "x-forwarded-host": "ellowin.com.br", "next-action": "abc", origin: SITE } })
    expect(isForeignServerAction(r)).toBe(false)
  })

  it("só POST com Next-Action é tratado como ação: páginas e POSTs comuns não mudam", () => {
    expect(isForeignServerAction(req({ method: "GET", headers: { origin: "https://evil.example" } }))).toBe(false)
    expect(isForeignServerAction(req({ method: "POST", headers: { origin: "https://evil.example" } }))).toBe(false)
    expect(proxy(req({ path: "/catalogo" })).status).toBe(200)
  })
})

describe("proxy: mapas de código e CSP", () => {
  it("nenhum .map é servido", () => {
    expect(proxy(req({ path: "/_next/static/chunks/app.js.map" })).status).toBe(404)
    expect(proxy(req({ path: "/qualquer/coisa.map" })).status).toBe(404)
  })

  it("toda resposta normal leva a CSP com nonce e sem unsafe-eval em produção", () => {
    const csp = proxy(req({ path: "/" })).headers.get("content-security-policy") ?? ""
    expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/)
    expect(csp).not.toContain("unsafe-eval")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("base-uri 'self'")
  })
})
