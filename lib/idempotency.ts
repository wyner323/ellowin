import "server-only"
import { pool } from "@/lib/db"
import { isUndefinedTable } from "@/lib/db-errors"

/**
 * Chave de idempotência: a mesma tentativa, repetida, vale UMA vez.
 *
 * Um duplo clique, um "tentar de novo" depois de a rede cair ou a mesma tela aberta em duas abas mandam a mesma ação duas
 * vezes. Sem isto, cada cópia cria um pedido, debita um saque ou credita um depósito. O navegador gera uma chave por TENTATIVA
 * (e troca por outra quando a tentativa termina); o servidor guarda o resultado da primeira execução e devolve o mesmo
 * resultado às cópias, sem executar de novo.
 *
 * A chave é por (usuário, ação, chave): uma pessoa nunca enxerga nem reaproveita a chave de outra, e a mesma chave em ações
 * diferentes não se mistura. Os dois resultados (deu certo / foi recusado) são guardados: repetir um pedido recusado também
 * devolve a recusa. Se a ação LANÇA uma exceção, a chave é apagada para a pessoa poder tentar de novo.
 *
 * Sem a tabela (migração 0016 ainda não aplicada) a ação roda como antes, sem proteção, em vez de falhar.
 */

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/

/** Quanto uma cópia espera a primeira execução terminar antes de desistir com "em andamento". */
const WAIT_MS = 10_000
const POLL_MS = 150

type Outcome = { ok: boolean; error?: string }

const IN_PROGRESS = { ok: false as const, error: "Esta operação já está em andamento. Aguarde alguns segundos e confira o resultado antes de repetir." }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function isValidIdempotencyKey(key: unknown): key is string {
  return typeof key === "string" && IDEMPOTENCY_KEY_PATTERN.test(key)
}

/**
 * Roda `run` uma vez por (usuário, ação, chave). Sem chave, roda direto (compatível com quem chama sem ela). Chave fora do
 * formato é recusada: a tela própria sempre manda uma válida.
 */
export async function withIdempotency<T extends Outcome>(
  userId: string,
  action: string,
  key: string | undefined,
  run: () => Promise<T>,
  { waitMs = WAIT_MS }: { waitMs?: number } = {},
): Promise<T | { ok: false; error: string }> {
  if (key === undefined || key === null) return run()
  if (!isValidIdempotencyKey(key)) return { ok: false, error: "Requisição inválida. Atualize a página e tente de novo." }

  const deadline = Date.now() + waitMs
  // Várias rodadas: se a primeira execução FALHOU com exceção e apagou a chave, as cópias que esperavam disputam a chave de novo
  // (a inserção é atômica: só uma ganha e roda; as outras esperam por ela).
  for (let round = 0; round < 4; round++) {
    let claimed: boolean
    try {
      const inserted = await pool.query(
        `INSERT INTO "idempotency_key" ("userId", "action", "key") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING 1`,
        [userId, action, key],
      )
      claimed = (inserted.rowCount ?? 0) > 0
    } catch (error) {
      if (isUndefinedTable(error)) return run() // migração pendente: sem proteção, mas sem quebrar a ação
      throw error
    }

    if (claimed) {
      let result: T
      try {
        result = await run()
      } catch (error) {
        await pool.query(`DELETE FROM "idempotency_key" WHERE "userId" = $1 AND "action" = $2 AND "key" = $3`, [userId, action, key]).catch(() => undefined)
        throw error
      }
      // Se guardar o resultado falhar, a chave fica "pendente": as cópias esperam e depois recebem "em andamento". Nunca repete.
      await pool
        .query(
          `UPDATE "idempotency_key" SET "status" = 'concluido', "response" = $4::jsonb WHERE "userId" = $1 AND "action" = $2 AND "key" = $3`,
          [userId, action, key, JSON.stringify(result)],
        )
        .catch(() => undefined)
      return result
    }

    // Uma cópia: espera a primeira terminar e devolve o MESMO resultado.
    for (;;) {
      const { rows } = await pool.query<{ status: string; response: T | null }>(
        `SELECT "status", "response" FROM "idempotency_key" WHERE "userId" = $1 AND "action" = $2 AND "key" = $3`,
        [userId, action, key],
      )
      const row = rows[0]
      if (!row) break // a primeira falhou e apagou a chave: volta ao começo e disputa de novo
      if (row.status === "concluido" && row.response) return row.response
      if (Date.now() >= deadline) return IN_PROGRESS
      await sleep(POLL_MS)
    }
  }
  return IN_PROGRESS
}

/**
 * Faxina: chaves com mais de um dia não servem mais (a tentativa já acabou). Devolve quantas apagou. É limpeza de melhor esforço
 * (como a do limitador de taxa): sem a tabela, ou com qualquer falha, devolve 0 e a rotina que a chamou segue.
 */
export async function purgeIdempotencyKeys(): Promise<number> {
  try {
    const result = await pool.query(`DELETE FROM "idempotency_key" WHERE "createdAt" < now() - interval '1 day'`)
    return result.rowCount ?? 0
  } catch {
    return 0
  }
}
