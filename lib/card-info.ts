/**
 * Textos curtos dos cards de anúncio. Puro: o card só formata o que o banco
 * já entregou, sem inventar número.
 */

/** Abaixo disso, "% positivas" é frágil (1 avaliação seria 100%), então não aparece. */
export const MIN_REVIEWS_FOR_POSITIVE_PCT = 5

/** Estoque até aqui vira aviso de "últimas unidades". */
export const LOW_STOCK_THRESHOLD = 5

export function positivePercent(positive: number, total: number): number | null {
  if (total < MIN_REVIEWS_FOR_POSITIVE_PCT) return null
  return Math.round((Math.min(positive, total) / total) * 100)
}

/** `null` quando o estoque é folgado, desconhecido (demonstração) ou zerado. */
export function stockHint(stock: number | null): string | null {
  if (stock === null || stock <= 0 || stock > LOW_STOCK_THRESHOLD) return null
  return stock === 1 ? "Última unidade" : `Últimas ${stock} unidades`
}

/**
 * Linha de reputação do vendedor no card: "99% positivas · 12 avaliações", "3 avaliações" (poucas demais para o percentual),
 * "Vendedor novo" (sem nenhuma venda) ou "Sem avaliações ainda" (já vendeu, ninguém avaliou). Só o que o banco sabe.
 */
export function sellerReputationLine(card: { positivePct: number | null; ratingCount: number; seller: { sales: number } }): string {
  const reviews = `${card.ratingCount.toLocaleString("pt-BR")} ${card.ratingCount === 1 ? "avaliação" : "avaliações"}`
  if (card.positivePct !== null) return `${card.positivePct}% positivas · ${reviews}`
  if (card.ratingCount > 0) return reviews
  return card.seller.sales === 0 ? "Vendedor novo" : "Sem avaliações ainda"
}
