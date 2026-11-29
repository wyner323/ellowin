/**
 * Quantidade por compra. Comprar N unidades do mesmo item cria N pedidos comuns (um por unidade), todos na mesma transação:
 * cada um tem a própria custódia, entrega, confirmação e disputa, então nada do que já protege o dinheiro muda. Puro: a caixa de
 * compra (cliente) e a ação `purchase` (servidor) leem o mesmo teto.
 */
export const MAX_PURCHASE_QUANTITY = 5

/** `undefined` vira 1; qualquer coisa que não seja um inteiro de 1 até o teto é recusada (null). */
export function parsePurchaseQuantity(raw: unknown): number | null {
  if (raw === undefined) return 1
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > MAX_PURCHASE_QUANTITY) return null
  return raw
}

/** Maior quantidade que a pessoa pode escolher para um item com este estoque (0 = nenhuma). */
export function maxSelectableQuantity(stock: number): number {
  return Math.max(0, Math.min(MAX_PURCHASE_QUANTITY, Math.floor(stock)))
}
