"use server"

import { eq, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { sellerApplication } from "@/lib/db/schema"
import { DEMO_DEPOSIT_OFF_MESSAGE, demoDepositEnabled } from "@/lib/demo-deposit"
import { withIdempotency } from "@/lib/idempotency"
import { formatCents, parseToCents } from "@/lib/money"
import { maskPixKey } from "@/lib/pix"
import { hitRateLimit } from "@/lib/rate-limit"
import { accountBlock, getUserId } from "@/lib/session"
import { creditAvailable, debitAvailable, lockWallet, withTransaction } from "@/lib/wallet"
import type { ActionResult } from "@/app/actions/auth"

class DepositLimitError extends Error {}

const MAX_DEPOSIT_CENTS = 500_000 // R$ 5.000 por depósito de demonstração
const MAX_DAILY_DEPOSIT_CENTS = 1_000_000 // R$ 10.000 acumulados a cada 24h

/**
 * Depósito de demonstração.
 *
 * A carteira do Ellowin é interna: enquanto não há gateway conectado, o saldo
 * é creditado aqui para que os fluxos de custódia, disputa e reembolso possam
 * ser exercitados de ponta a ponta.
 */
export async function addFunds(amount: string, idempotencyKey?: string): Promise<ActionResult> {
  const userId = await getUserId()
  // Interruptor do depósito de demonstração (lib/demo-deposit.ts): desligado, a ação nem chega ao saldo.
  if (!demoDepositEnabled()) return { ok: false, error: DEMO_DEPOSIT_OFF_MESSAGE }
  // Mesma tentativa repetida (duplo clique, nova tentativa de rede) credita UMA vez: ver lib/idempotency.ts.
  return withIdempotency(userId, "deposit", idempotencyKey, () => addFundsOnce(userId, amount))
}

async function addFundsOnce(userId: string, amount: string): Promise<ActionResult> {

  const cents = parseToCents(amount)
  if (cents === null || cents < 500)
    return { ok: false, field: "amount", error: "O depósito mínimo é R$ 5,00." }
  if (cents > MAX_DEPOSIT_CENTS)
    return {
      ok: false,
      field: "amount",
      error: `O depósito máximo é ${formatCents(MAX_DEPOSIT_CENTS)}.`,
    }

  // Sem gateway, este crédito é dinheiro de mentira: sem teto, uma conta gerava
  // saldo infinito em laço e, no dia em que houver saque real, sacava. Limite
  // de frequência + teto acumulado das últimas 24h.
  if (!(await hitRateLimit(`deposit:${userId}`, 10, 60 * 60)))
    return { ok: false, field: "amount", error: "Muitos depósitos seguidos. Tente novamente mais tarde." }

  try {
    await withTransaction(async (client) => {
      // A soma das últimas 24h é lida DENTRO da transação, com a carteira travada: duas requisições
      // paralelas esperam uma pela outra, em vez de ambas lerem o mesmo total e passarem do teto.
      await lockWallet(client, userId)
      const { rows } = await client.query<{ total: number }>(
        `SELECT coalesce(sum("amountCents"), 0)::int AS "total" FROM "wallet_transaction"
          WHERE "userId" = $1 AND "kind" = 'deposito' AND "createdAt" > now() - interval '24 hours'`,
        [userId],
      )
      if ((rows[0]?.total ?? 0) + cents > MAX_DAILY_DEPOSIT_CENTS) throw new DepositLimitError()

      await creditAvailable(client, userId, cents, "deposito", "Depósito na carteira")
    })
  } catch (error) {
    if (error instanceof DepositLimitError)
      return {
        ok: false,
        field: "amount",
        error: `O limite de depósitos é ${formatCents(MAX_DAILY_DEPOSIT_CENTS)} a cada 24 horas.`,
      }
    throw error
  }

  revalidatePath("/carteira")
  return { ok: true, message: `${formatCents(cents)} adicionados à sua carteira.` }
}

/** Saque para a chave Pix cadastrada, limitado ao saldo disponível. */
export async function requestWithdrawal(amount: string, idempotencyKey?: string): Promise<ActionResult> {
  const userId = await getUserId()
  // Mesma tentativa repetida (duplo clique, nova tentativa de rede) debita UMA vez: ver lib/idempotency.ts.
  return withIdempotency(userId, "withdraw", idempotencyKey, () => requestWithdrawalOnce(userId, amount))
}

async function requestWithdrawalOnce(userId: string, amount: string): Promise<ActionResult> {

  const cents = parseToCents(amount)
  if (cents === null || cents < 1000)
    return { ok: false, field: "amount", error: "O saque mínimo é R$ 10,00." }

  {
    const blocked = await accountBlock(userId, "sacar")
    if (blocked) return blocked
  }

  const [seller] = await db
    .select({
      pixKey: sellerApplication.pixKey,
      pixKeyType: sellerApplication.pixKeyType,
      status: sellerApplication.status,
      // Comparação no relógio do banco (evita defasagem de fuso do servidor).
      pixKeyRecentlyChanged: sql<boolean>`coalesce(${sellerApplication.pixKeyChangedAt} > now() - interval '24 hours', false)`,
    })
    .from(sellerApplication)
    .where(eq(sellerApplication.userId, userId))
    .limit(1)

  if (!seller?.pixKey || seller.status !== "aprovado")
    return {
      ok: false,
      error: "Conclua o cadastro de vendedor e cadastre uma chave Pix antes de sacar.",
    }

  // Trocar a chave Pix trava saques por 24h: é o que impede quem tomou uma
  // sessão de trocar a chave e esvaziar a carteira no mesmo minuto.
  if (seller.pixKeyRecentlyChanged)
    return {
      ok: false,
      error: "Por segurança, saques ficam bloqueados por 24 horas depois de trocar a chave Pix.",
    }

  if (!(await hitRateLimit(`withdraw:${userId}`, 5, 60 * 60)))
    return { ok: false, field: "amount", error: "Muitos pedidos de saque seguidos. Tente novamente mais tarde." }

  try {
    await withTransaction((client) =>
      debitAvailable(
        client,
        userId,
        cents,
        "saque",
        // O extrato aparece em telas e em e-mails de conferência: só a chave mascarada, nunca a completa.
        `Saque via Pix para ${maskPixKey(seller.pixKeyType, seller.pixKey)}`,
      ),
    )
  } catch {
    return { ok: false, field: "amount", error: "Saldo disponível insuficiente." }
  }

  revalidatePath("/carteira")
  return {
    ok: true,
    message: `Saque de ${formatCents(cents)} registrado (simulado — nenhum Pix real foi enviado).`,
  }
}
