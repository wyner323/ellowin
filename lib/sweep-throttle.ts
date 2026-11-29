import "server-only"
import { isRateLimited, recordFailure } from "@/lib/rate-limit"
import { sweepAutoRelease, sweepDeliveryDeadline, sweepDisputeSla } from "@/lib/sla-sweeps"

/**
 * Varreduras de prazo disparadas pelas TELAS (pedidos, painel do vendedor, disputas).
 *
 * Sem isto, qualquer conta logada abria `/pedidos/<qualquer número>` em laço e cada abertura rodava as varreduras que movem
 * dinheiro e disputam trava no banco. Agora uma varredura por tipo roda no máximo a cada `SWEEP_INTERVAL_SECONDS` em todo o
 * site (a marca fica em `auth_attempt`, a mesma tabela dos limites de volume, sem migração); abertura que chega no meio do
 * intervalo só lê. As varreduras são idempotentes e travam o pedido primeiro, então uma corrida rara que deixe duas rodarem
 * juntas é inofensiva. O cron (`/api/cron/sla`) chama as varreduras direto, sem este freio.
 *
 * Se a marca não puder ser lida ou gravada, a varredura roda mesmo assim: prazo vencido não pode ficar sem varrer por falha do freio.
 */
export const SWEEP_INTERVAL_SECONDS = 30

async function due(key: string): Promise<boolean> {
  try {
    if (await isRateLimited(key, 1, SWEEP_INTERVAL_SECONDS)) return false
    await recordFailure(key)
  } catch (error) {
    console.error("[sweep-throttle] freio indisponível, varrendo mesmo assim:", error)
  }
  return true
}

/** Entrega vencida e liberação automática (telas de pedido e do painel do vendedor). */
export async function sweepOrdersIfDue() {
  if (!(await due("sweep:orders"))) return
  await Promise.all([sweepDeliveryDeadline(), sweepAutoRelease()])
}

/** Prazo das disputas (telas de disputa e da moderação). */
export async function sweepDisputesIfDue() {
  if (!(await due("sweep:disputes"))) return
  await sweepDisputeSla()
}
