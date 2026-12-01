import fs from "node:fs"
import { describe, expect, it } from "vitest"
import { MAX_CHAT_MESSAGE, MAX_DELIVERY_PAYLOAD, MAX_DISPUTE_DESCRIPTION, MAX_DISPUTE_NOTE, MAX_FULL_NAME, MAX_PASSWORD, MAX_QUESTION, MAX_QUESTION_ANSWER, MAX_REVIEW_COMMENT } from "@/lib/text-limits"
import { isValidFullName, isValidPassword } from "@/lib/validation"

/**
 * Cada texto que a pessoa digita tem o MESMO teto no servidor (que recusa) e no navegador (que não deixa passar): o número vive em
 * lib/text-limits.ts e este teste confere que cada ação e cada campo o usam, para um campo novo ou um número solto não escapar.
 */

const read = (file: string) => fs.readFileSync(file, "utf8")

describe("limites de texto: o servidor recusa acima do teto", () => {
  const server: [string, string][] = [
    ["app/actions/orders.ts", "MAX_CHAT_MESSAGE"],
    ["app/actions/orders.ts", "MAX_DELIVERY_PAYLOAD"],
    ["app/actions/disputes.ts", "MAX_CHAT_MESSAGE"],
    ["app/actions/disputes.ts", "MAX_DISPUTE_DESCRIPTION"],
    ["app/actions/disputes.ts", "MAX_DISPUTE_NOTE"],
    ["app/actions/reviews.ts", "MAX_REVIEW_COMMENT"],
    ["app/actions/product-questions.ts", "MAX_QUESTION"],
    ["app/actions/product-questions.ts", "MAX_QUESTION_ANSWER"],
    ["app/actions/auth.ts", "MAX_PASSWORD"],
    ["lib/validation.ts", "MAX_FULL_NAME"],
    ["lib/validation.ts", "MAX_PASSWORD"],
  ]
  it.each(server)("%s usa %s", (file, constant) => {
    expect(read(file)).toContain(constant)
  })

  it("nenhuma ação volta a usar um número solto no lugar do teto", () => {
    expect(read("app/actions/orders.ts")).not.toMatch(/body\.length > 2000|payload\.trim\(\)\.length > 5000/)
    expect(read("app/actions/disputes.ts")).not.toMatch(/(description|note)\.length > 2000/)
    expect(read("app/actions/reviews.ts")).not.toMatch(/comment\.length > 1000/)
    expect(read("app/actions/product-questions.ts")).not.toMatch(/trimmed\.length > (500|1000)\b/)
  })
})

describe("limites de texto: o navegador não deixa digitar além do teto", () => {
  const client: [string, string][] = [
    ["components/orders/order-chat.tsx", "MAX_LENGTH"], // já cortava em 2000 (MAX_LENGTH local, igual a MAX_CHAT_MESSAGE)
    ["components/disputes/dispute-chat.tsx", "maxLength={MAX_CHAT_MESSAGE}"],
    ["components/orders/open-dispute-form.tsx", "maxLength={MAX_DISPUTE_DESCRIPTION}"],
    ["components/disputes/resolve-dispute.tsx", "maxLength={MAX_DISPUTE_NOTE}"],
    ["components/orders/review-form.tsx", "maxLength={MAX_REVIEW_COMMENT}"],
    ["components/product/product-questions.tsx", "maxLength={MAX_QUESTION}"],
    ["components/product/product-questions.tsx", "maxLength={MAX_QUESTION_ANSWER}"],
    ["components/orders/order-actions.tsx", "maxLength={MAX_DELIVERY_PAYLOAD}"],
    ["components/auth/login-form.tsx", "maxLength={MAX_PASSWORD}"],
    ["components/auth/reset-password-form.tsx", "maxLength={MAX_PASSWORD}"],
    ["components/auth/complete-profile-form.tsx", "maxLength={MAX_FULL_NAME}"],
    ["components/auth/register-wizard.tsx", "slice(0, MAX_FULL_NAME)"],
    ["components/auth/register-wizard.tsx", "slice(0, MAX_PASSWORD)"],
  ]
  it.each(client)("%s tem %s", (file, needle) => {
    expect(read(file)).toContain(needle)
  })

  it("o corte local do chat do pedido é o mesmo teto do servidor", () => {
    expect(read("components/orders/order-chat.tsx")).toContain(`const MAX_LENGTH = ${MAX_CHAT_MESSAGE}`)
  })

  it("a resposta do vendedor a perguntas usa o teto compartilhado", () => {
    expect(read("components/seller/seller-questions-list.tsx")).toContain(`const MAX_ANSWER = ${MAX_QUESTION_ANSWER}`)
  })
})

describe("limites de texto: nome e senha", () => {
  it("nome completo aceita até o teto e recusa 1 a mais", () => {
    const name = (n: number) => `Maria ${"a".repeat(n - 6)}`
    expect(isValidFullName(name(MAX_FULL_NAME))).toBe(true)
    expect(isValidFullName(name(MAX_FULL_NAME + 1))).toBe(false)
    expect(isValidFullName("Maria da Silva")).toBe(true)
    expect(isValidFullName(`Maria ${"a".repeat(5000)}`)).toBe(false)
  })

  it("senha aceita até o teto e recusa 1 a mais (e o mínimo continua 8, com letra e número)", () => {
    const pw = (n: number) => `a1${"x".repeat(n - 2)}`
    expect(isValidPassword(pw(MAX_PASSWORD))).toBe(true)
    expect(isValidPassword(pw(MAX_PASSWORD + 1))).toBe(false)
    expect(isValidPassword("a".repeat(2000) + "1")).toBe(false)
    expect(isValidPassword("senha1234")).toBe(true)
    expect(isValidPassword("curta1")).toBe(false)
  })
})
