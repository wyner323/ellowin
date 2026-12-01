import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createRealPgDb, realPgUrl, type RealPgDb } from "@/lib/test-db-pg"

/**
 * Num Postgres real e com o PROCESSO em UTC−3 (como uma máquina de desenvolvimento no Brasil): a data gravada por parâmetro
 * (`Date` do JavaScript, pelo driver `pg`, que é o que o app usa nas consultas à mão) volta como o mesmo instante. Antes da
 * migração 0017 o driver mandava a hora LOCAL e o Postgres ignorava o deslocamento numa coluna sem fuso: 12:00Z virava 09:00.
 */

const URL_ = realPgUrl()
let d: RealPgDb
let previousTz: string | undefined

describe.skipIf(!URL_)("datas em Postgres real, com o processo fora de UTC", () => {
  beforeAll(async () => {
    d = await createRealPgDb(URL_!)
    previousTz = process.env.TZ
    process.env.TZ = "America/Sao_Paulo"
  }, 120_000)

  afterAll(async () => {
    if (previousTz === undefined) delete process.env.TZ
    else process.env.TZ = previousTz
    await d?.close()
  })

  const instant = new Date("2026-11-30T12:00:00.000Z")

  it("o processo está mesmo em UTC−3 (o teste não vale em UTC)", () => {
    expect(new Date("2026-11-30T12:00:00Z").getTimezoneOffset()).toBe(180)
  })

  it("coluna COM fuso (as do app): a Date gravada volta como o mesmo instante e como o mesmo texto UTC", async () => {
    await d.query(`INSERT INTO "user" ("id", "name", "email") VALUES ('ana', 'Ana', 'ana@teste.dev')`)
    await d.query(`UPDATE "user" SET "lastActiveAt" = $1 WHERE "id" = 'ana'`, [instant])
    const { rows } = await d.query(`SELECT "lastActiveAt", to_char("lastActiveAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI') AS utc FROM "user" WHERE "id" = 'ana'`)
    expect(rows[0].utc).toBe("2026-11-30T12:00")
    expect((rows[0].lastActiveAt as Date).getTime()).toBe(instant.getTime())
  })

  it("a mesma gravação pelo Drizzle também devolve o mesmo instante", async () => {
    const { user } = await import("@/lib/db/schema")
    const { eq } = await import("drizzle-orm")
    await d.db.update(user).set({ lastActiveAt: instant }).where(eq(user.id, "ana"))
    const [row] = await d.db.select({ at: user.lastActiveAt }).from(user).where(eq(user.id, "ana"))
    expect(row.at?.getTime()).toBe(instant.getTime())
  })

  it("o buraco que a migração fechou: numa coluna SEM fuso a mesma Date voltava 3 horas deslocada", async () => {
    await d.query(`CREATE TEMP TABLE velho (at timestamp)`)
    await d.query(`INSERT INTO velho (at) VALUES ($1)`, [instant])
    const { rows } = await d.query(`SELECT to_char(at, 'YYYY-MM-DD"T"HH24:MI') AS gravado FROM velho`)
    expect(rows[0].gravado).toBe("2026-11-30T09:00") // errado: era 12:00 UTC
  })
})
