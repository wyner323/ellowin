import { describe, expect, it } from "vitest"
import { MIN_SALES_FOR_POPULAR, pickPopularVariant } from "@/lib/popular-variant"

describe("pickPopularVariant", () => {
  it("sem vendas, ou com poucas, ninguém é 'mais vendido'", () => {
    expect(pickPopularVariant([])).toBeNull()
    expect(pickPopularVariant([{ variantId: 1, sales: MIN_SALES_FOR_POPULAR - 1 }])).toBeNull()
  })

  it("o item com mais vendas concluídas leva, a partir do mínimo", () => {
    expect(pickPopularVariant([{ variantId: 7, sales: MIN_SALES_FOR_POPULAR }])).toBe(7)
    expect(pickPopularVariant([{ variantId: 1, sales: 4 }, { variantId: 2, sales: 9 }, { variantId: 3, sales: 2 }])).toBe(2)
  })

  it("empate no topo não escolhe ninguém (não inventa um vencedor)", () => {
    expect(pickPopularVariant([{ variantId: 1, sales: 5 }, { variantId: 2, sales: 5 }])).toBeNull()
    expect(pickPopularVariant([{ variantId: 1, sales: 5 }, { variantId: 2, sales: 4 }, { variantId: 3, sales: 5 }])).toBeNull()
  })

  it("não depende da ordem das linhas", () => {
    expect(pickPopularVariant([{ variantId: 2, sales: 3 }, { variantId: 1, sales: 8 }])).toBe(1)
  })
})
