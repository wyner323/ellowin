import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createTestDb, type TestDb } from "@/lib/test-db"

const holder = vi.hoisted(() => ({ db: null as unknown as TestDb["db"], pool: null as unknown as TestDb["pool"] }))

vi.mock("@/lib/db", () => ({
  get db() {
    return holder.db
  },
  pool: { query: (text: string, params?: unknown[]) => holder.pool.query(text, params) },
}))

import { purgeExpiredRows } from "@/lib/housekeeping"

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
  await t.query(`TRUNCATE "idempotency_key", "otp_code", "verification", "session", "user" RESTART IDENTITY CASCADE`)
  await t.query(`INSERT INTO "user" ("id", "name", "email") VALUES ('ana', 'Ana', 'ana@teste.dev')`)
})

const count = async (table: string) => (await t.query(`SELECT count(*)::int AS n FROM "${table}"`)).rows[0].n as number

describe("purgeExpiredRows", () => {
  it("apaga sessões, tokens e códigos vencidos há mais de um dia e mantém o resto", async () => {
    for (const [id, delta] of [["velha", "- interval '3 days'"], ["recem-vencida", "- interval '2 hours'"], ["valida", "+ interval '2 days'"]]) {
      await t.query(`INSERT INTO "session" ("id", "userId", "token", "expiresAt") VALUES ($1, 'ana', $1, now() ${delta})`, [id])
      await t.query(`INSERT INTO "verification" ("id", "identifier", "value", "expiresAt") VALUES ($1, $1, 'x', now() ${delta})`, [id])
      await t.query(`INSERT INTO "otp_code" ("userId", "channel", "code", "destination", "expiresAt") VALUES ('ana', 'email', $1, 'ana@teste.dev', now() ${delta})`, [id.slice(0, 6)])
    }

    expect(await purgeExpiredRows()).toEqual({ sessions: 1, verifications: 1, otps: 1, idempotencyKeys: 0 })
    expect(await count("session")).toBe(2)
    expect(await count("verification")).toBe(2)
    expect(await count("otp_code")).toBe(2)
    expect((await t.query(`SELECT "id" FROM "session" ORDER BY "id"`)).rows.map((r) => r.id)).toEqual(["recem-vencida", "valida"])
  })

  it("apaga chaves de idempotência com mais de um dia e mantém as recentes", async () => {
    await t.query(`INSERT INTO "idempotency_key" ("userId", "action", "key", "createdAt") VALUES ('ana', 'purchase', 'chave-velha-0000000001', now() - interval '2 days'), ('ana', 'purchase', 'chave-nova-00000000001', now())`)
    expect((await purgeExpiredRows()).idempotencyKeys).toBe(1)
    expect((await t.query(`SELECT "key" FROM "idempotency_key"`)).rows.map((r) => r.key)).toEqual(["chave-nova-00000000001"])
  })

  it("sem nada vencido não apaga nada", async () => {
    expect(await purgeExpiredRows()).toEqual({ sessions: 0, verifications: 0, otps: 0, idempotencyKeys: 0 })
  })
})
