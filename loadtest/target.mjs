// Conferência do alvo, compartilhada pelo corredor de carga HTTP (run.mjs) e pelo agente de navegador (browser.mjs).
// Só devolve quando o alvo provou DUAS coisas: é um deploy preparado para teste (selo) e o banco por trás dele é descartável (catálogo).

import { sitemapPaths } from "./client.mjs"
import { assertSyntheticCatalog, verifyTargetMarker } from "./guard.mjs"

/**
 * Lança `Error` com a mensagem pronta para o usuário (sempre começando por RECUSADO quando é uma trava, não uma falha de rede).
 * Devolve quantos anúncios sintéticos o catálogo do alvo tem.
 */
export async function verifyTargetReady(origin, client, { fetchImpl = fetch } = {}) {
  await verifyTargetMarker(origin, { fetchImpl, headers: client.headers })
  try {
    return assertSyntheticCatalog(await sitemapPaths(client))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(message.startsWith("RECUSADO") ? message : `RECUSADO: não consegui conferir o catálogo do alvo (${message}). Sem essa prova de que o banco é descartável, o teste não roda.`)
  }
}
