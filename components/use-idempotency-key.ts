"use client"

import { useRef } from "react"

function newKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID()
  // Contexto sem randomUUID (http fora de localhost): 128 bits do gerador seguro, em hexadecimal.
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

/**
 * Uma chave de idempotência por TENTATIVA (lib/idempotency.ts). `current()` devolve a mesma chave enquanto a tentativa não
 * terminou: um duplo clique manda duas vezes a MESMA chave, e o servidor executa uma só. Quando o resultado chega (deu certo ou
 * foi recusado), `reset()` descarta a chave: a próxima tentativa, deliberada, usa outra.
 */
export function useIdempotencyKey() {
  const ref = useRef<string | null>(null)
  return {
    current(): string {
      if (ref.current === null) ref.current = newKey()
      return ref.current
    },
    reset() {
      ref.current = null
    },
  }
}
