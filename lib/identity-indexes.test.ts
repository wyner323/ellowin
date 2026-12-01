import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createTestDb, type TestDb } from "@/lib/test-db"

/**
 * Identidade única no banco (migração 0018): um e-mail (sem diferenciar caixa) e um CPF por conta. O app já recusa os dois antes
 * de gravar, mas só o índice segura duas inscrições simultâneas e qualquer caminho que não passe pelo app (Google, script).
 */

let t: TestDb
beforeAll(async () => {
  t = await createTestDb()
}, 60_000)
afterAll(async () => {
  await t.close()
})
beforeEach(async () => {
  await t.query(`TRUNCATE "profile", "user" RESTART IDENTITY CASCADE`)
})

const addUser = (id: string, email: string) => t.query(`INSERT INTO "user" ("id", "name", "email") VALUES ($1, $1, $2)`, [id, email])
const addProfile = (userId: string, cpf: string | null) =>
  t.query(`INSERT INTO "profile" ("userId", "fullName", "cpf") VALUES ($1, $1, $2)`, [userId, cpf])

describe("e-mail único sem diferenciar caixa", () => {
  it("recusa 'ANA@teste.dev' quando 'ana@teste.dev' já existe (a coluna unique sozinha deixava passar)", async () => {
    await addUser("a", "ana@teste.dev")
    await expect(addUser("b", "ANA@teste.dev")).rejects.toThrow(/user_email_lower_unique_idx|duplicate/i)
    await expect(addUser("c", "Ana@Teste.Dev")).rejects.toThrow()
    expect((await t.query(`SELECT count(*)::int AS n FROM "user"`)).rows[0].n).toBe(1)
  })

  it("e-mails diferentes continuam livres", async () => {
    await addUser("a", "ana@teste.dev")
    await addUser("b", "ana2@teste.dev")
    await addUser("c", "ana+1@teste.dev") // alias com '+' é outro endereço para o banco (a barreira de aliases é o CPF)
    expect((await t.query(`SELECT count(*)::int AS n FROM "user"`)).rows[0].n).toBe(3)
  })
})

describe("CPF único", () => {
  it("recusa o mesmo CPF em duas contas", async () => {
    await addUser("a", "a@teste.dev")
    await addUser("b", "b@teste.dev")
    await addProfile("a", "52998224725")
    await expect(addProfile("b", "52998224725")).rejects.toThrow(/profile_cpf_unique_idx|duplicate/i)
  })

  it("quem ainda não informou o CPF (login com Google, antes de completar o cadastro) não conta: vários NULL convivem", async () => {
    for (const id of ["a", "b", "c"]) {
      await addUser(id, `${id}@teste.dev`)
      await addProfile(id, null)
    }
    expect((await t.query(`SELECT count(*)::int AS n FROM "profile" WHERE "cpf" IS NULL`)).rows[0].n).toBe(3)
  })

  it("a conta excluída (anonimizada) continua com o CPF pelo prazo legal, então o CPF dela segue ocupado", async () => {
    await addUser("a", "a@teste.dev")
    await addProfile("a", "52998224725")
    await t.query(`UPDATE "user" SET "deletedAt" = now(), "email" = 'excluido+a@ellowin.invalid' WHERE "id" = 'a'`)
    await addUser("b", "b@teste.dev")
    await expect(addProfile("b", "52998224725")).rejects.toThrow()
  })
})

describe("migração 0018 tolerante a duplicata antiga", () => {
  const file = fs.readdirSync(path.resolve("drizzle")).find((f) => f.startsWith("0018_"))!
  const statements = fs.readFileSync(path.resolve("drizzle", file), "utf8").split("--> statement-breakpoint").filter((s) => s.trim())
  const indexes = async () =>
    (await t.query(`SELECT indexname FROM pg_indexes WHERE indexname IN ('profile_cpf_unique_idx', 'user_email_lower_unique_idx') ORDER BY 1`)).rows.map((r) => r.indexname)

  it("com duplicata já gravada a migração NÃO falha (não derruba as outras): pula o índice; sem duplicata, cria", async () => {
    await t.query(`DROP INDEX "profile_cpf_unique_idx"`)
    await t.query(`DROP INDEX "user_email_lower_unique_idx"`)
    await addUser("a", "ana@teste.dev")
    await addUser("b", "ANA@teste.dev") // e-mail repetido sem diferenciar caixa
    await addUser("c", "c@teste.dev")
    await addProfile("a", "52998224725")
    await addProfile("c", "52998224725") // CPF repetido

    for (const statement of statements) await t.query(statement) // não lança
    expect(await indexes()).toEqual([]) // nenhum dos dois foi criado, e a migração seguiu

    await t.query(`DELETE FROM "profile" WHERE "userId" = 'c'`)
    await t.query(`DELETE FROM "user" WHERE "id" = 'b'`)
    for (const statement of statements) await t.query(statement) // com o banco limpo, cria
    expect(await indexes()).toEqual(["profile_cpf_unique_idx", "user_email_lower_unique_idx"])
    for (const statement of statements) await t.query(statement) // e rodar de novo não quebra
  })
})
