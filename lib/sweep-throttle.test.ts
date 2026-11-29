import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createTestDb, type TestDb } from "@/lib/test-db"

/**
 * Freio das varreduras disparadas pelas telas: no máximo uma por tipo a cada 30 s em todo o site, para que uma conta logada
 * abrindo pedidos em laço não dispare, a cada abertura, varreduras que movem dinheiro e disputam trava no banco.
 */

const holder = vi.hoisted(() => ({
  db: null as unknown as TestDb["db"],
  pool: null as unknown as TestDb["pool"],
  calls: { delivery: 0, release: 0, dispute: 0 },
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

vi.mock("@/lib/sla-sweeps", () => ({
  sweepDeliveryDeadline: async () => void holder.calls.delivery++,
  sweepAutoRelease: async () => void holder.calls.release++,
  sweepDisputeSla: async () => void holder.calls.dispute++,
}))

import { SWEEP_INTERVAL_SECONDS, sweepDisputesIfDue, sweepOrdersIfDue } from "@/lib/sweep-throttle"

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
  await t.query(`TRUNCATE "auth_attempt" RESTART IDENTITY`)
  holder.calls.delivery = holder.calls.release = holder.calls.dispute = 0
})

describe("varreduras das telas", () => {
  it("rodam na primeira abertura e as seguintes, dentro do intervalo, só leem", async () => {
    await sweepOrdersIfDue()
    expect(holder.calls).toMatchObject({ delivery: 1, release: 1 })

    for (let i = 0; i < 50; i++) await sweepOrdersIfDue()
    expect(holder.calls).toMatchObject({ delivery: 1, release: 1 })
  })

  it("o freio de pedidos e o de disputas são independentes", async () => {
    await sweepOrdersIfDue()
    await sweepDisputesIfDue()
    expect(holder.calls).toEqual({ delivery: 1, release: 1, dispute: 1 })
    await sweepDisputesIfDue()
    expect(holder.calls.dispute).toBe(1)
  })

  it("passado o intervalo, a próxima abertura varre de novo", async () => {
    await sweepOrdersIfDue()
    await t.query(`UPDATE "auth_attempt" SET "createdAt" = now() - make_interval(secs => $1)`, [SWEEP_INTERVAL_SECONDS + 5])
    await sweepOrdersIfDue()
    expect(holder.calls).toMatchObject({ delivery: 2, release: 2 })
  })

  it("se o freio falhar, a varredura roda mesmo assim (prazo vencido não fica sem varrer)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    await t.query(`ALTER TABLE "auth_attempt" RENAME TO "auth_attempt_off"`)
    try {
      await sweepOrdersIfDue()
      await sweepOrdersIfDue()
      expect(holder.calls).toMatchObject({ delivery: 2, release: 2 })
    } finally {
      await t.query(`ALTER TABLE "auth_attempt_off" RENAME TO "auth_attempt"`)
      vi.restoreAllMocks()
    }
  })
})
