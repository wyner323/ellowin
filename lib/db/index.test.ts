import { afterEach, describe, expect, it, vi } from "vitest"

/**
 * `ELLOWIN_DB_WSPROXY` redireciona o tráfego do banco para outro endereço (só o E2E usa). O módulo recusa subir se ela aparecer
 * num ambiente de produção ou de preview da Vercel.
 */
// Cada teste importa o módulo do banco do zero (driver Neon incluído): com a máquina ocupada passa dos 5 s padrão.
describe("lib/db: trava do proxy de testes", { timeout: 30_000 }, () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  async function load(env: Record<string, string>) {
    vi.resetModules()
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
    return import("@/lib/db")
  }

  it("recusa o proxy em produção e em preview", async () => {
    await expect(load({ ELLOWIN_DB_WSPROXY: "localhost:1/v1", VERCEL_ENV: "production" })).rejects.toThrow("ELLOWIN_DB_WSPROXY")
    await expect(load({ ELLOWIN_DB_WSPROXY: "localhost:1/v1", VERCEL_ENV: "preview" })).rejects.toThrow("ELLOWIN_DB_WSPROXY")
  })

  it("aceita o proxy no E2E (VERCEL_ENV=development) e sem variável não muda nada", async () => {
    expect((await load({ ELLOWIN_DB_WSPROXY: "localhost:1/v1", VERCEL_ENV: "development", DATABASE_URL: "postgresql://x:y@localhost:5432/z" })).pool).toBeDefined()
    expect((await load({ ELLOWIN_DB_WSPROXY: "", VERCEL_ENV: "production", DATABASE_URL: "postgresql://x:y@localhost:5432/z" })).pool).toBeDefined()
  })
})
