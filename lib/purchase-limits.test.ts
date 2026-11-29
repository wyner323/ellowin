import { describe, expect, it } from "vitest"
import { MAX_PURCHASE_QUANTITY, maxSelectableQuantity, parsePurchaseQuantity } from "@/lib/purchase-limits"

describe("parsePurchaseQuantity", () => {
  it("sem quantidade é 1; de 1 até o teto passa", () => {
    expect(parsePurchaseQuantity(undefined)).toBe(1)
    for (let n = 1; n <= MAX_PURCHASE_QUANTITY; n++) expect(parsePurchaseQuantity(n)).toBe(n)
  })

  it("recusa zero, negativo, quebrado, acima do teto, texto, nulo e NaN/Infinity", () => {
    for (const bad of [0, -1, 1.5, MAX_PURCHASE_QUANTITY + 1, 1000, "2", null, NaN, Infinity, {}, [], true]) {
      expect(parsePurchaseQuantity(bad), String(bad)).toBeNull()
    }
  })
})

describe("maxSelectableQuantity", () => {
  it("é o menor entre o estoque e o teto, nunca negativo", () => {
    expect(maxSelectableQuantity(0)).toBe(0)
    expect(maxSelectableQuantity(-3)).toBe(0)
    expect(maxSelectableQuantity(1)).toBe(1)
    expect(maxSelectableQuantity(3)).toBe(3)
    expect(maxSelectableQuantity(500)).toBe(MAX_PURCHASE_QUANTITY)
    expect(maxSelectableQuantity(2.9)).toBe(2)
  })
})
