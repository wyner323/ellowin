/**
 * "Mais vendido" de um anúncio com vários itens (pacotes). Só aparece com número que o banco sustenta: o item com mais vendas
 * CONCLUÍDAS, desde que tenha pelo menos `MIN_SALES_FOR_POPULAR` e passe o segundo colocado (empate não escolhe ninguém).
 * Puro: a leitura no banco fica em `getPopularVariantId` (`lib/marketplace.ts`).
 */
export const MIN_SALES_FOR_POPULAR = 3

export function pickPopularVariant(rows: { variantId: number; sales: number }[]): number | null {
  if (rows.length === 0) return null
  const sorted = [...rows].sort((a, b) => b.sales - a.sales || a.variantId - b.variantId)
  const [top, second] = sorted
  if (top.sales < MIN_SALES_FOR_POPULAR) return null
  if (second && second.sales === top.sales) return null
  return top.variantId
}
