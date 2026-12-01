import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createTestDb, type TestDb } from "@/lib/test-db"

/**
 * Datas sempre com fuso (migração 0017). Antes, as 60+ colunas eram `timestamp` SEM fuso: o valor só estava certo enquanto
 * TODO processo que lia ou gravava estivesse em UTC (a Vercel e o Neon estão; uma máquina em UTC−3 ligada ao banco gravava e
 * lia deslocado em 3 h). Com `timestamptz` o instante é inequívoco em qualquer máquina.
 */

let t: TestDb
beforeAll(async () => {
  t = await createTestDb()
}, 60_000)
afterAll(async () => {
  await t.close()
})

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next") continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(full)
  }
  return out
}

describe("datas com fuso", () => {
  it("o banco migrado não tem NENHUMA coluna 'timestamp without time zone'", async () => {
    const { rows } = await t.query(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND data_type = 'timestamp without time zone' ORDER BY 1, 2`,
    )
    expect(rows.map((r) => `${r.table_name}.${r.column_name}`)).toEqual([])
    const { rows: aware } = await t.query(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public' AND data_type = 'timestamp with time zone'`)
    expect(aware[0].n).toBeGreaterThanOrEqual(60)
  })

  it("o schema não declara nenhuma coluna de data sem { withTimezone: true } (uma coluna nova não volta ao problema)", () => {
    const schema = fs.readFileSync("lib/db/schema.ts", "utf8")
    const naive = [...schema.matchAll(/timestamp\("([A-Za-z]+)"\s*(,[^)]*)?\)/g)].filter((m) => !/withTimezone:\s*true/.test(m[2] ?? "")).map((m) => m[1])
    expect(naive).toEqual([])
  })

  it("nenhum SQL à mão usa o idioma antigo '(col AT TIME ZONE 'UTC') AT TIME ZONE ...', que erra o dia em colunas com fuso", () => {
    const offenders: string[] = []
    for (const file of [...walk("app"), ...walk("lib"), ...walk("components")]) {
      const text = fs.readFileSync(file, "utf8")
      if (/AT TIME ZONE 'UTC'\)\)?\s*AT TIME ZONE/i.test(text)) offenders.push(file)
    }
    expect(offenders).toEqual([])
  })

  it("as colunas gravam e devolvem o MESMO instante com a sessão do banco em outro fuso", async () => {
    await t.query(`INSERT INTO "user" ("id", "name", "email") VALUES ('ana', 'Ana', 'ana@teste.dev')`)
    await t.query(`SET TIME ZONE 'America/Sao_Paulo'`)
    try {
      await t.query(`UPDATE "user" SET "lastActiveAt" = '2026-11-30T12:00:00Z'::timestamptz WHERE "id" = 'ana'`)
      const { rows } = await t.query(`SELECT to_char("lastActiveAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI') AS utc FROM "user" WHERE "id" = 'ana'`)
      expect(rows[0].utc).toBe("2026-11-30T12:00")
    } finally {
      await t.query(`SET TIME ZONE 'UTC'`)
    }
  })

  it("a conversão da migração preserva o instante, qualquer que seja o fuso da sessão (USING ... AT TIME ZONE 'UTC')", async () => {
    await t.query(`CREATE TEMP TABLE conv (at timestamp NOT NULL DEFAULT now())`)
    await t.query(`INSERT INTO conv (at) VALUES ('2026-11-30 12:00:00'), ('2026-07-01 00:00:00'), ('2026-03-08 06:30:00.123456')`)
    for (const zone of ["UTC", "America/Sao_Paulo", "Asia/Tokyo"]) {
      await t.query(`SET TIME ZONE '${zone}'`)
      try {
        await t.query(`DROP TABLE IF EXISTS conv2`)
        await t.query(`CREATE TEMP TABLE conv2 AS SELECT * FROM conv`)
        await t.query(`ALTER TABLE conv2 ALTER COLUMN "at" SET DATA TYPE timestamp with time zone USING "at" AT TIME ZONE 'UTC'`)
        const { rows } = await t.query(`SELECT to_char("at" AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') AS utc FROM conv2 ORDER BY 1`)
        expect(rows.map((r) => r.utc), zone).toEqual(["2026-03-08 06:30:00.123456", "2026-07-01 00:00:00.000000", "2026-11-30 12:00:00.000000"])
      } finally {
        await t.query(`SET TIME ZONE 'UTC'`)
      }
    }
  })
})
