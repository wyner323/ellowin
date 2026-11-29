import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_LISTING_FILTERS } from "@/lib/listing-filters"
import { createTestDb, type TestDb } from "@/lib/test-db"
import { SeedRefused, seedLoadtest } from "./seed.mjs"

/**
 * O semeador do banco descartável do teste de carga: grava dados que as páginas públicas de verdade conseguem ler, e recusa
 * qualquer banco que já tenha usuário (a produção nunca está vazia).
 */

const holder = vi.hoisted(() => ({
  db: null as unknown as TestDb["db"],
  pool: null as unknown as TestDb["pool"],
}))

vi.mock("@/lib/db", () => ({
  get db() {
    return holder.db
  },
  pool: {
    query: (text: string, params?: unknown[]) => holder.pool.query(text, params),
    connect: () => holder.pool.connect(),
  },
}))

import { searchListings } from "@/lib/marketplace"

let t: TestDb

beforeAll(async () => {
  t = await createTestDb()
  holder.db = t.db
  holder.pool = t.pool
}, 60_000)

afterAll(async () => {
  await t.close()
})

beforeEach(async () => {
  await t.query(`TRUNCATE "review", "order", "product_image", "product_variant", "product", "seller_application", "profile", "user" RESTART IDENTITY CASCADE`)
})

describe("loadtest/seed", () => {
  it("cria vendedores, anúncios e itens; a busca pública os enxerga", async () => {
    const done = await seedLoadtest(t.client, { sellers: 5, products: 40 })
    expect(done.sellers).toBe(5)
    expect(done.products).toBe(40)
    expect(done.variants).toBeGreaterThanOrEqual(40)

    const count = async (sql: string) => Number((await t.query(sql)).rows[0].n)
    expect(await count(`SELECT count(*)::int AS n FROM "user"`)).toBe(5)
    expect(await count(`SELECT count(*)::int AS n FROM "seller_application" WHERE "status" = 'aprovado'`)).toBe(5)
    expect(await count(`SELECT count(*)::int AS n FROM "product" WHERE "status" = 'ativo'`)).toBe(40)
    expect(await count(`SELECT count(*)::int AS n FROM "product_variant" WHERE "stock" > 0 AND "priceCents" > 0`)).toBe(done.variants)

    const page = await searchListings({}, { ...DEFAULT_LISTING_FILTERS }, 1)
    expect(page.realTotal).toBe(40)
    expect(page.cards.length).toBeGreaterThan(0)

    const contas = await searchListings({ categorySlug: "contas" }, { ...DEFAULT_LISTING_FILTERS }, 1)
    expect(contas.realTotal).toBeGreaterThan(0)
    expect(contas.realTotal).toBeLessThan(40)
  })

  it("não usa categoria restrita, não cria senha nem dinheiro", async () => {
    await seedLoadtest(t.client, { sellers: 3, products: 30 })
    const restricted = await t.query(`SELECT count(*)::int AS n FROM "product" WHERE "categorySlug" IN ('gift-cards','recargas','assinaturas','keys','redes-sociais')`)
    expect(Number(restricted.rows[0].n)).toBe(0)
    expect(Number((await t.query(`SELECT count(*)::int AS n FROM "account"`)).rows[0].n)).toBe(0)
    expect(Number((await t.query(`SELECT count(*)::int AS n FROM "wallet"`)).rows[0].n)).toBe(0)
    expect(Number((await t.query(`SELECT count(*)::int AS n FROM "order"`)).rows[0].n)).toBe(0)
    // e-mails de um domínio que não existe (.invalid): nada que possa receber mensagem
    const emails = await t.query(`SELECT "email" FROM "user"`)
    expect(emails.rows.every((r) => String(r.email).endsWith("@loadtest.invalid"))).toBe(true)
  })

  it("recusa um banco que já tem usuário (é assim que a produção se apresenta) e não grava nada", async () => {
    await t.query(`INSERT INTO "user" ("id", "name", "email", "emailVerified", "displayName", "role") VALUES ('real-1', 'Pessoa Real', 'pessoa@exemplo.com', true, 'PessoaReal', 'user')`)
    await expect(seedLoadtest(t.client, { sellers: 2, products: 5 })).rejects.toBeInstanceOf(SeedRefused)
    expect(Number((await t.query(`SELECT count(*)::int AS n FROM "user"`)).rows[0].n)).toBe(1)
    expect(Number((await t.query(`SELECT count(*)::int AS n FROM "product"`)).rows[0].n)).toBe(0)
  })

  it("rodar duas vezes seguidas recusa a segunda (nada de duplicar)", async () => {
    await seedLoadtest(t.client, { sellers: 2, products: 6 })
    await expect(seedLoadtest(t.client, { sellers: 2, products: 6 })).rejects.toBeInstanceOf(SeedRefused)
  })
})
