"use server"

import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { product, productQuestion } from "@/lib/db/schema"
import { notifyQuestion } from "@/lib/notify"
import { hitRateLimit } from "@/lib/rate-limit"
import { getUserId } from "@/lib/session"
import { MAX_QUESTION, MAX_QUESTION_ANSWER } from "@/lib/text-limits"
import type { ActionResult } from "@/app/actions/auth"

const MAX_QUESTIONS_PER_HOUR = 20
const MAX_QUESTIONS_PER_LISTING_PER_HOUR = 5

/** Qualquer visitante logado pode perguntar num anúncio que não é o próprio. */
export async function askProductQuestion(
  productId: number,
  question: string,
): Promise<ActionResult> {
  const userId = await getUserId()

  const trimmed = question.trim()
  if (trimmed.length < 5) {
    return { ok: false, error: "Escreva a pergunta com pelo menos 5 caracteres." }
  }
  if (trimmed.length > MAX_QUESTION) {
    return { ok: false, error: "A pergunta pode ter no máximo 500 caracteres." }
  }

  const [item] = await db
    .select({ id: product.id, sellerId: product.sellerId, slug: product.slug })
    .from(product)
    .where(eq(product.id, productId))
    .limit(1)

  if (!item) return { ok: false, error: "Anúncio não encontrado." }
  if (item.sellerId === userId) {
    return { ok: false, error: "Você não pode perguntar no seu próprio anúncio." }
  }

  // Perguntas são públicas e geram e-mail ao vendedor: sem teto, uma conta enche a página de um anúncio
  // (ou a caixa do vendedor) de lixo. Há um teto geral e outro, menor, por anúncio contra a mesma pergunta repetida.
  const [overall, perListing] = await Promise.all([
    hitRateLimit(`question:${userId}`, MAX_QUESTIONS_PER_HOUR, 60 * 60),
    hitRateLimit(`question:${userId}:${item.id}`, MAX_QUESTIONS_PER_LISTING_PER_HOUR, 60 * 60),
  ])
  if (!overall || !perListing)
    return { ok: false, error: "Muitas perguntas em pouco tempo. Tente novamente mais tarde." }

  const [created] = await db
    .insert(productQuestion)
    .values({
      productId: item.id,
      askerId: userId,
      question: trimmed,
    })
    .returning({ id: productQuestion.id })

  notifyQuestion("question_asked", created.id)

  revalidatePath(`/produtos/${item.slug}`)
  return { ok: true, message: "Pergunta enviada." }
}

/** Só o dono do anúncio responde — ownership é sempre re-checado aqui, nunca confiado do client. */
export async function answerProductQuestion(
  questionId: number,
  answer: string,
): Promise<ActionResult> {
  const userId = await getUserId()

  const trimmed = answer.trim()
  if (trimmed.length < 2) {
    return { ok: false, error: "Escreva uma resposta." }
  }
  if (trimmed.length > MAX_QUESTION_ANSWER) {
    return { ok: false, error: "A resposta pode ter no máximo 1000 caracteres." }
  }

  const [row] = await db
    .select({
      id: productQuestion.id,
      sellerId: product.sellerId,
      slug: product.slug,
    })
    .from(productQuestion)
    .innerJoin(product, eq(product.id, productQuestion.productId))
    .where(eq(productQuestion.id, questionId))
    .limit(1)

  if (!row || row.sellerId !== userId) {
    return { ok: false, error: "Pergunta não encontrada." }
  }

  await db
    .update(productQuestion)
    .set({ answer: trimmed, answeredAt: new Date() })
    .where(eq(productQuestion.id, questionId))

  notifyQuestion("question_answered", questionId)

  revalidatePath(`/produtos/${row.slug}`)
  return { ok: true, message: "Resposta publicada." }
}
