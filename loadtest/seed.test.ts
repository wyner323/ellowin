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
  await t.query(`TRUNCATE "wallet_transaction", "wallet", "account", "review", "order", "product_image", "product_variant", "product", "seller_application", "profile", "user" RESTART IDENTITY CASCADE`)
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

describe("loadtest/seed: contas que entram (agente de navegador)", () => {
  const PASSWORD = "senha-de-teste-12345"

  it("cria compradores com saldo e depósito correspondente, vendedor e admin com senha, anúncios das jornadas e o da última unidade", async () => {
    const done = await seedLoadtest(t.client, { sellers: 3, products: 12, buyers: 4, password: PASSWORD })
    expect(done.buyers).toBe(4)
    expect(done.accounts).toBe(1 + 1 + 4 + 2 + 1 + 1) // vendedor das jornadas + admin + compradores + 2 moderadores + sacador + depositante

    const q = async (sql: string) => (await t.query(sql)).rows
    expect(await q(`SELECT "id" FROM "user" WHERE "role" = 'admin'`)).toEqual([{ id: "lt-admin" }])
    expect((await q(`SELECT "id" FROM "user" WHERE "role" = 'moderator' ORDER BY "id"`)).map((u) => u.id)).toEqual(["lt-moderador-1", "lt-moderador-2"])
    const wallets = await q(`SELECT "userId", "availableCents", "heldCents" FROM "wallet" ORDER BY "userId"`)
    expect(wallets).toHaveLength(4 + 2) // compradores + sacador + depositante
    expect(wallets.every((w) => w.availableCents === 50_000 && w.heldCents === 0)).toBe(true)
    // o dinheiro fecha desde o começo: cada saldo tem o lançamento de depósito igual (é o que a conferência da carteira confere)
    const [ledger] = await q(`SELECT COALESCE(SUM("amountCents"), 0)::int AS total FROM "wallet_transaction" WHERE "kind" = 'deposito'`)
    expect(ledger.total).toBe(6 * 50_000)

    const journeys = await q(`SELECT "slug" FROM "product" WHERE "slug" ~ '^carga-9[0-9]{3}$' ORDER BY "slug"`)
    expect(journeys.map((j) => j.slug)).toEqual([
      ...[1, 2, 3, 4].map((n) => `carga-900${n}`), // jornadas
      ...[1, 2, 3, 4].map((n) => `carga-910${n}`), // disputas
      "carga-9900", // última unidade
      "carga-9950", // disputa decidida por dois moderadores
    ])
    const [last] = await q(`SELECT v."stock", v."priceCents" FROM "product_variant" v JOIN "product" p ON p."id" = v."productId" WHERE p."slug" = 'carga-9900'`)
    expect(last).toEqual({ stock: 1, priceCents: 5000 })

    // o sacador é vendedor aprovado com Pix (sem isso o saque nem aparece) e o depositante é uma conta comum com saldo
    const [payout] = await q(`SELECT "status", "pixKey" IS NOT NULL AS "hasPix" FROM "seller_application" WHERE "userId" = 'lt-sacador'`)
    expect(payout).toEqual({ status: "aprovado", hasPix: true })
    expect(await q(`SELECT 1 FROM "seller_application" WHERE "userId" = 'lt-depositante'`)).toHaveLength(0)

    // a senha é guardada em hash e é a mesma para todas as contas que entram
    const hashes = await q(`SELECT DISTINCT "password" FROM "account"`)
    expect(hashes).toHaveLength(1)
    expect(String(hashes[0].password)).not.toContain(PASSWORD)
  })

  it("os pedidos reais começam acima da semente antiga de demonstração (1 a 5)", async () => {
    await seedLoadtest(t.client, { sellers: 2, products: 4, buyers: 1, password: PASSWORD })
    const [next] = (await t.query(`SELECT nextval(pg_get_serial_sequence('"order"', 'id'))::int AS n`)).rows
    expect(next.n).toBeGreaterThan(1000)
  })

  it("recusa comprador sem senha, senha curta e compradores demais, sem gravar nada", async () => {
    await expect(seedLoadtest(t.client, { sellers: 2, products: 4, buyers: 2 })).rejects.toBeInstanceOf(SeedRefused)
    await expect(seedLoadtest(t.client, { sellers: 2, products: 4, buyers: 2, password: "curta" })).rejects.toBeInstanceOf(SeedRefused)
    await expect(seedLoadtest(t.client, { sellers: 2, products: 4, buyers: 26, password: PASSWORD })).rejects.toBeInstanceOf(SeedRefused)
    expect(Number((await t.query(`SELECT count(*)::int AS n FROM "user"`)).rows[0].n)).toBe(0)
  })
})
