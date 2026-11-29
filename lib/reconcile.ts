import "server-only"
import { pool } from "@/lib/db"

/**
 * Conferência da carteira e do escrow: verifica, direto no banco, que o dinheiro
 * BATE. É o alarme para o tipo de erro que já tivemos (pagar duas vezes): se um
 * saldo deixar de bater com o extrato, ou um pedido for liquidado duas vezes, isto
 * aparece aqui antes de alguém reclamar.
 *
 * Só lê — nunca corrige nada. Cada verificação devolve as linhas que violam a regra.
 */

export type Finding = { check: string; description: string; rows: Record<string, unknown>[] }

export type ReconciliationReport = {
  ok: boolean
  checkedAt: Date
  totals: { wallets: number; orders: number; ledgerEntries: number }
  findings: Finding[]
}

/** `optionalTable`: lê uma tabela de migração recente; se ela ainda não existe (42P01), a verificação é pulada em vez de falhar. */
type Check = {
  key: string
  description: string
  sql: string
  params?: unknown[]
  optionalTable?: boolean
  /** só roda com ("with") ou sem ("without") a tabela de lotes de estoque (migração 0015) */
  batches?: "with" | "without"
}

/**
 * Pedidos de demonstração (dados semeados em 2026-07/08, antes do escrow existir)
 * cujo pagamento ao vendedor foi lançado SEM o débito correspondente no comprador.
 * Não são erro do sistema, mas criam dinheiro "do nada" na conta de conservação, então
 * o valor deles entra como esperado. Um pedido novo nunca entra aqui.
 */
const LEGACY_SEED_ORDER_IDS = [1, 2, 3, 4, 5]

const ACTIVE = `'aguardando_entrega','entregue','em_disputa'`

const CHECKS: Check[] = [
  {
    key: "saldo_vs_extrato",
    description: "Saldo disponível diferente da soma do extrato (a carteira não bate com o histórico)",
    sql: `SELECT w."userId", w."availableCents" AS "saldo", coalesce(s.total, 0)::int AS "somaExtrato"
            FROM "wallet" w
            LEFT JOIN (SELECT "userId", sum("amountCents") AS total FROM "wallet_transaction" GROUP BY "userId") s
              ON s."userId" = w."userId"
           WHERE w."availableCents" <> coalesce(s.total, 0)
           LIMIT 20`,
  },
  {
    // A última linha do extrato guarda o saldo depois dela; tem que ser o saldo atual.
    key: "ultimo_saldo_do_extrato",
    description: "O saldo gravado na última linha do extrato não é o saldo atual da carteira",
    sql: `SELECT w."userId", w."availableCents" AS "saldo", t."balanceAfterCents" AS "saldoNoExtrato"
            FROM "wallet" w
            JOIN LATERAL (
              SELECT "balanceAfterCents" FROM "wallet_transaction"
               WHERE "userId" = w."userId" ORDER BY "id" DESC LIMIT 1
            ) t ON true
           WHERE t."balanceAfterCents" <> w."availableCents"
           LIMIT 20`,
  },
  {
    key: "custodia_vs_pedidos",
    description: "Dinheiro em custódia do comprador diferente da soma dos pedidos ainda em andamento",
    sql: `SELECT w."userId", w."heldCents" AS "custodia", coalesce(o.total, 0)::int AS "somaPedidosAtivos"
            FROM "wallet" w
            LEFT JOIN (
              SELECT "buyerId", sum("amountCents") AS total FROM "order"
               WHERE "status" IN (${ACTIVE}) GROUP BY "buyerId"
            ) o ON o."buyerId" = w."userId"
           WHERE w."heldCents" <> coalesce(o.total, 0)
           LIMIT 20`,
  },
  {
    // Todo dinheiro do sistema = depósitos − saques − taxas. Se sobrar ou faltar, algo foi criado ou perdido.
    key: "conservacao_do_dinheiro",
    description: "Dinheiro total na plataforma (saldos + custódia) diferente de depósitos − saques − taxas",
    params: [LEGACY_SEED_ORDER_IDS],
    sql: `WITH esperado AS (
             SELECT (SELECT coalesce(sum(CASE "kind" WHEN 'deposito' THEN "amountCents" WHEN 'saque' THEN "amountCents" WHEN 'taxa' THEN "amountCents" ELSE 0 END), 0)
                       FROM "wallet_transaction")
                    + (SELECT coalesce(sum("amountCents"), 0) FROM "wallet_transaction"
                        WHERE "kind" = 'venda' AND "orderId" = ANY($1::int[])) AS total
           ), atual AS (
             SELECT coalesce(sum("availableCents" + "heldCents"), 0) AS total FROM "wallet"
           )
           SELECT atual.total::bigint AS "noSistema", esperado.total::bigint AS "esperado"
             FROM atual, esperado WHERE atual.total <> esperado.total`,
  },
  {
    key: "pedido_liquidado_duas_vezes",
    description: "Pedido com mais de um pagamento ao vendedor, mais de um reembolso, ou pago E reembolsado",
    sql: `SELECT "orderId",
                count(*) FILTER (WHERE "kind" = 'venda') AS "pagamentos",
                count(*) FILTER (WHERE "kind" = 'reembolso') AS "reembolsos"
            FROM "wallet_transaction"
           WHERE "orderId" IS NOT NULL
           GROUP BY "orderId"
          HAVING count(*) FILTER (WHERE "kind" = 'venda') > 1
              OR count(*) FILTER (WHERE "kind" = 'reembolso') > 1
              OR (count(*) FILTER (WHERE "kind" = 'venda') >= 1 AND count(*) FILTER (WHERE "kind" = 'reembolso') >= 1)
           LIMIT 20`,
  },
  {
    key: "pedido_concluido_sem_pagamento",
    description: "Pedido concluído sem exatamente um pagamento ao vendedor no extrato",
    sql: `SELECT o."id" AS "pedido", (SELECT count(*) FROM "wallet_transaction" t WHERE t."orderId" = o."id" AND t."kind" = 'venda') AS "pagamentos"
            FROM "order" o
           WHERE o."status" = 'concluido'
             AND (SELECT count(*) FROM "wallet_transaction" t WHERE t."orderId" = o."id" AND t."kind" = 'venda') <> 1
           LIMIT 20`,
  },
  {
    key: "pedido_reembolsado_sem_reembolso",
    description: "Pedido cancelado/reembolsado sem exatamente um reembolso no extrato",
    sql: `SELECT o."id" AS "pedido", o."status", (SELECT count(*) FROM "wallet_transaction" t WHERE t."orderId" = o."id" AND t."kind" = 'reembolso') AS "reembolsos"
            FROM "order" o
           WHERE o."status" IN ('reembolsado','cancelado')
             AND (SELECT count(*) FROM "wallet_transaction" t WHERE t."orderId" = o."id" AND t."kind" = 'reembolso') <> 1
           LIMIT 20`,
  },
  {
    key: "pedido_ativo_sem_custodia",
    description: "Pedido em andamento sem exatamente uma entrada em custódia no extrato",
    sql: `SELECT o."id" AS "pedido", o."status", (SELECT count(*) FROM "wallet_transaction" t WHERE t."orderId" = o."id" AND t."kind" = 'custodia') AS "custodias"
            FROM "order" o
           WHERE o."status" IN (${ACTIVE})
             AND (SELECT count(*) FROM "wallet_transaction" t WHERE t."orderId" = o."id" AND t."kind" = 'custodia') <> 1
           LIMIT 20`,
  },
  {
    key: "taxa_inconsistente",
    description: "Pedido em que valor − taxa não é o líquido do vendedor",
    sql: `SELECT "id" AS "pedido", "amountCents", "feeCents", "sellerNetCents"
            FROM "order" WHERE "amountCents" - "feeCents" <> "sellerNetCents" LIMIT 20`,
  },
  {
    key: "saldo_negativo",
    description: "Carteira com saldo ou custódia negativos",
    sql: `SELECT "userId", "availableCents", "heldCents" FROM "wallet" WHERE "availableCents" < 0 OR "heldCents" < 0 LIMIT 20`,
  },
  {
    // Entrega automática: um item vendido tem de apontar para um pedido que existe, já entregue e do mesmo item do anúncio.
    key: "estoque_vendido_sem_pedido_valido",
    description: "Item de entrega automática marcado como vendido sem um pedido entregue do mesmo item do anúncio",
    optionalTable: true,
    sql: `SELECT i."id" AS "itemDoEstoque", i."orderId" AS "pedido", o."status"
            FROM "delivery_stock_item" i LEFT JOIN "order" o ON o."id" = i."orderId"
           WHERE i."orderId" IS NOT NULL
             AND (o."id" IS NULL OR o."status" = 'aguardando_entrega' OR o."variantId" <> i."variantId")
           LIMIT 20`,
  },
  {
    // Entrega automática: o estoque do item do anúncio é derivado; se divergir dos itens disponíveis, a vitrine mente.
    // Antes da migração 0015 (sem lotes) todo item não vendido está disponível.
    key: "estoque_automatico_divergente",
    description: "Item de anúncio de entrega automática com estoque diferente do número de itens disponíveis",
    optionalTable: true,
    batches: "without",
    sql: `SELECT v."id" AS "itemDoAnuncio", v."stock" AS "estoque", d.n AS "disponiveis"
            FROM "product_variant" v
            JOIN "product" p ON p."id" = v."productId"
            CROSS JOIN LATERAL (
              SELECT count(*)::int AS n FROM "delivery_stock_item" i WHERE i."variantId" = v."id" AND i."orderId" IS NULL
            ) d
           WHERE p."deliveryType" = 'automatica' AND v."stock" <> d.n
           LIMIT 20`,
  },
  {
    // Com lotes: só vende o item de um lote aprovado (ou antigo, sem lote); pendente, em quarentena e recusado não contam.
    key: "estoque_automatico_divergente",
    description: "Item de anúncio de entrega automática com estoque diferente do número de itens disponíveis",
    optionalTable: true,
    batches: "with",
    sql: `SELECT v."id" AS "itemDoAnuncio", v."stock" AS "estoque", d.n AS "disponiveis"
            FROM "product_variant" v
            JOIN "product" p ON p."id" = v."productId"
            CROSS JOIN LATERAL (
              SELECT count(*)::int AS n FROM "delivery_stock_item" i
               WHERE i."variantId" = v."id" AND i."orderId" IS NULL
                 AND (i."batchId" IS NULL OR EXISTS (SELECT 1 FROM "stock_batch" b WHERE b."id" = i."batchId" AND b."status" = 'aprovado'))
            ) d
           WHERE p."deliveryType" = 'automatica' AND v."stock" <> d.n
           LIMIT 20`,
  },
  {
    // Um item vendido depois de o lote ter sido recusado seria entrega de algo reprovado pela moderação: precisa aparecer.
    key: "estoque_vendido_de_lote_recusado",
    description: "Item de estoque vendido depois de o lote ter sido recusado pela moderação",
    optionalTable: true,
    batches: "with",
    sql: `SELECT i."id" AS "itemDoEstoque", i."batchId" AS "lote", i."orderId" AS "pedido"
            FROM "delivery_stock_item" i JOIN "stock_batch" b ON b."id" = i."batchId"
           WHERE i."orderId" IS NOT NULL AND b."status" = 'recusado' AND i."soldAt" > b."reviewedAt"
           LIMIT 20`,
  },
]

export async function runWalletReconciliation(): Promise<ReconciliationReport> {
  const findings: Finding[] = []
  const hasBatches = (await pool.query<{ ok: boolean }>(`SELECT to_regclass('public.stock_batch') IS NOT NULL AS ok`)).rows[0]?.ok === true

  for (const check of CHECKS) {
    if (check.batches === "with" && !hasBatches) continue
    if (check.batches === "without" && hasBatches) continue
    let rows: Record<string, unknown>[]
    try {
      rows = (await pool.query(check.sql, check.params)).rows
    } catch (error) {
      if (check.optionalTable && (error as { code?: string }).code === "42P01") continue
      throw error
    }
    if (rows.length > 0) findings.push({ check: check.key, description: check.description, rows })
  }

  const [counts] = (
    await pool.query(
      `SELECT (SELECT count(*) FROM "wallet")::int AS wallets,
              (SELECT count(*) FROM "order")::int AS orders,
              (SELECT count(*) FROM "wallet_transaction")::int AS "ledgerEntries"`,
    )
  ).rows

  return { ok: findings.length === 0, checkedAt: new Date(), totals: counts, findings }
}

/** Impressão digital dos achados: o alerta por email sai uma vez por conjunto de problemas por dia, não a cada 15 minutos. */
export function findingsFingerprint(findings: Finding[]) {
  return findings.map((f) => `${f.check}:${f.rows.length}`).sort().join("|")
}
