import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createTestDb, type TestDb } from "@/lib/test-db"

const holder = vi.hoisted(() => ({ pool: null as unknown as TestDb["pool"] }))

vi.mock("@/lib/db", () => ({
  pool: {
    query: (text: string, params?: unknown[]) => holder.pool.query(text, params),
  },
}))

import { isValidIdempotencyKey, purgeIdempotencyKeys, withIdempotency } from "@/lib/idempotency"

let t: TestDb
const KEY = "chave-de-teste-0000001"

beforeAll(async () => {
  t = await createTestDb()
  holder.pool = t.pool
}, 60_000)

afterAll(async () => {
  await t.close()
})

beforeEach(async () => {
  await t.query(`TRUNCATE "idempotency_key", "user" RESTART IDENTITY CASCADE`)
  await t.query(`INSERT INTO "user" ("id", "name", "email") VALUES ('ana', 'Ana', 'ana@teste.dev'), ('bia', 'Bia', 'bia@teste.dev')`)
})

/** Uma "ação" de mentira que conta quantas vezes REALMENTE rodou. */
function action(result: { ok: boolean; error?: string; orderId?: number } = { ok: true, orderId: 1 }, delayMs = 0) {
  const fn = vi.fn(async () => {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs))
    return result
  })
  return fn
}

describe("withIdempotency", () => {
  it("sem chave roda sempre (quem chama sem chave continua como antes)", async () => {
    const run = action()
    await withIdempotency("ana", "purchase", undefined, run)
    await withIdempotency("ana", "purchase", undefined, run)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it("chave fora do formato é recusada e a ação não roda", async () => {
    for (const bad of ["", "curta", "x".repeat(65), "tem espaço no meio!!", "com/barra/0000000000", "ação-com-acento-00000"]) {
      const run = action()
      const result = await withIdempotency("ana", "purchase", bad, run)
      expect(result.ok, bad).toBe(false)
      expect(run, bad).not.toHaveBeenCalled()
    }
    expect(isValidIdempotencyKey("a1b2c3d4-e5f6-7890-abcd-ef1234567890")).toBe(true)
    expect(isValidIdempotencyKey(123)).toBe(false)
  })

  it("a mesma chave repetida roda UMA vez e devolve o mesmo resultado", async () => {
    const run = action({ ok: true, orderId: 42 })
    const first = await withIdempotency("ana", "purchase", KEY, run)
    const second = await withIdempotency("ana", "purchase", KEY, run)
    const third = await withIdempotency("ana", "purchase", KEY, run)
    expect(run).toHaveBeenCalledTimes(1)
    expect(first).toEqual({ ok: true, orderId: 42 })
    expect(second).toEqual(first)
    expect(third).toEqual(first)
    const [row] = (await t.query(`SELECT "status", "response" FROM "idempotency_key"`)).rows
    expect(row.status).toBe("concluido")
  })

  it("rajada paralela da mesma chave (duplo clique, duas abas): uma execução, todas recebem o mesmo resultado", async () => {
    const run = action({ ok: true, orderId: 7 }, 120)
    const results = await Promise.all(Array.from({ length: 8 }, () => withIdempotency("ana", "purchase", KEY, run)))
    expect(run).toHaveBeenCalledTimes(1)
    expect(results.every((r) => r.ok && "orderId" in r && r.orderId === 7)).toBe(true)
  })

  it("a recusa também é guardada: repetir um pedido recusado devolve a recusa, sem rodar de novo", async () => {
    const run = action({ ok: false, error: "Saldo insuficiente." })
    const first = await withIdempotency("ana", "purchase", KEY, run)
    const second = await withIdempotency("ana", "purchase", KEY, run)
    expect(run).toHaveBeenCalledTimes(1)
    expect(first).toEqual({ ok: false, error: "Saldo insuficiente." })
    expect(second).toEqual(first)
  })

  it("é por usuário e por ação: a mesma chave de outra pessoa ou de outra ação não se mistura", async () => {
    const run = action()
    await withIdempotency("ana", "purchase", KEY, run)
    await withIdempotency("bia", "purchase", KEY, run) // outra pessoa
    await withIdempotency("ana", "withdraw", KEY, run) // outra ação
    expect(run).toHaveBeenCalledTimes(3)
    expect((await t.query(`SELECT count(*)::int AS n FROM "idempotency_key"`)).rows[0].n).toBe(3)
  })

  it("se a ação lança exceção, a chave é apagada e a pessoa pode tentar de novo", async () => {
    const boom = vi.fn(async () => {
      throw new Error("falhou")
    })
    await expect(withIdempotency("ana", "purchase", KEY, boom)).rejects.toThrow("falhou")
    expect((await t.query(`SELECT count(*)::int AS n FROM "idempotency_key"`)).rows[0].n).toBe(0)

    const run = action({ ok: true, orderId: 9 })
    expect(await withIdempotency("ana", "purchase", KEY, run)).toEqual({ ok: true, orderId: 9 })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it("cópias que esperavam uma execução que falhou disputam de novo: ainda assim só UMA nova execução", async () => {
    let calls = 0
    const flaky = vi.fn(async () => {
      calls++
      await new Promise((resolve) => setTimeout(resolve, 100))
      if (calls === 1) throw new Error("primeira falhou")
      return { ok: true as const, orderId: 5 }
    })
    const settled = await Promise.allSettled(Array.from({ length: 5 }, () => withIdempotency("ana", "purchase", KEY, flaky)))
    expect(settled.filter((s) => s.status === "rejected")).toHaveLength(1) // só quem rodou a primeira recebe a exceção
    expect(flaky).toHaveBeenCalledTimes(2) // a primeira (falhou) + UMA segunda, não uma por cópia
    const fulfilled = settled.filter((s): s is PromiseFulfilledResult<{ ok: true; orderId: number }> => s.status === "fulfilled")
    expect(fulfilled).toHaveLength(4)
    expect(fulfilled.every((s) => s.value.orderId === 5)).toBe(true)
  })

  it("execução que demora mais que a espera: a cópia recebe 'em andamento' e NÃO executa", async () => {
    const slow = action({ ok: true, orderId: 3 }, 600)
    const first = withIdempotency("ana", "purchase", KEY, slow)
    await new Promise((resolve) => setTimeout(resolve, 50))
    const copy = action()
    const copyResult = await withIdempotency("ana", "purchase", KEY, copy, { waitMs: 200 })
    expect(copyResult.ok).toBe(false)
    expect("error" in copyResult && copyResult.error).toMatch(/em andamento/)
    expect(copy).not.toHaveBeenCalled()
    expect(await first).toEqual({ ok: true, orderId: 3 })
  })

  it("faxina: só apaga chaves com mais de um dia", async () => {
    await t.query(`INSERT INTO "idempotency_key" ("userId", "action", "key", "createdAt") VALUES ('ana', 'purchase', 'chave-velha-0000000001', now() - interval '2 days'), ('ana', 'purchase', 'chave-nova-00000000001', now())`)
    expect(await purgeIdempotencyKeys()).toBe(1)
    expect((await t.query(`SELECT "key" FROM "idempotency_key"`)).rows.map((r) => r.key)).toEqual(["chave-nova-00000000001"])
  })

  it("sem a tabela (migração pendente) a ação roda como antes, sem proteção e sem quebrar", async () => {
    await t.query(`DROP TABLE "idempotency_key"`)
    const run = action({ ok: true, orderId: 11 })
    expect(await withIdempotency("ana", "purchase", KEY, run)).toEqual({ ok: true, orderId: 11 })
    expect(await withIdempotency("ana", "purchase", KEY, run)).toEqual({ ok: true, orderId: 11 })
    expect(run).toHaveBeenCalledTimes(2) // sem a tabela não há como lembrar
    expect(await purgeIdempotencyKeys()).toBe(0)
  })
})
