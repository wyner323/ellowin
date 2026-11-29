import { describe, expect, it } from "vitest"
import { positivePercent, sellerReputationLine, stockHint } from "@/lib/card-info"

describe("positivePercent", () => {
  it("esconde com poucas avaliações", () => {
    expect(positivePercent(1, 1)).toBeNull()
    expect(positivePercent(4, 4)).toBeNull()
  })

  it("arredonda a partir de 5 avaliações", () => {
    expect(positivePercent(5, 5)).toBe(100)
    expect(positivePercent(4, 5)).toBe(80)
    expect(positivePercent(2, 3 + 3)).toBe(33)
  })

  it("nunca passa de 100%", () => {
    expect(positivePercent(9, 5)).toBe(100)
  })
})

describe("stockHint", () => {
  it("avisa só quando falta pouco", () => {
    expect(stockHint(1)).toBe("Última unidade")
    expect(stockHint(3)).toBe("Últimas 3 unidades")
    expect(stockHint(5)).toBe("Últimas 5 unidades")
  })

  it("silêncio para estoque folgado, zerado ou desconhecido", () => {
    expect(stockHint(6)).toBeNull()
    expect(stockHint(0)).toBeNull()
    expect(stockHint(null)).toBeNull()
  })
})

describe("sellerReputationLine", () => {
  const seller = (sales: number) => ({ sales })
  it("mostra o percentual só com avaliações suficientes e sempre com a contagem", () => {
    expect(sellerReputationLine({ positivePct: 99, ratingCount: 2210, seller: seller(2380) })).toBe("99% positivas · 2.210 avaliações")
    expect(sellerReputationLine({ positivePct: 100, ratingCount: 5, seller: seller(9) })).toBe("100% positivas · 5 avaliações")
  })
  it("poucas avaliações: só a contagem, no singular quando é uma", () => {
    expect(sellerReputationLine({ positivePct: null, ratingCount: 1, seller: seller(3) })).toBe("1 avaliação")
    expect(sellerReputationLine({ positivePct: null, ratingCount: 4, seller: seller(8) })).toBe("4 avaliações")
  })
  it("sem avaliação: vendedor novo (nenhuma venda) ou ainda sem avaliações (já vendeu)", () => {
    expect(sellerReputationLine({ positivePct: null, ratingCount: 0, seller: seller(0) })).toBe("Vendedor novo")
    expect(sellerReputationLine({ positivePct: null, ratingCount: 0, seller: seller(2) })).toBe("Sem avaliações ainda")
  })
})
