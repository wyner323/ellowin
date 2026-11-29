// Motor de carga: agendador de chegadas (modelo aberto), coleta de métricas e disjuntor.
// Modelo aberto = os pedidos chegam na taxa combinada, mesmo que o servidor fique lento (é o que acontece com visitantes de
// verdade). O modelo fechado (N usuários esperando a resposta) esconde a lentidão porque o teste desacelera junto.

export function percentile(sortedAsc, p) {
  if (sortedAsc.length === 0) return 0
  const index = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1))
  return sortedAsc[index]
}

/** Taxa (req/s) no instante `t` (segundos desde o início): linha reta entre o fim da etapa anterior e o da atual. */
export function rateAt(stages, t) {
  let start = 0
  let previous = stages[0]?.rps ?? 0
  for (const stage of stages) {
    const end = start + stage.seconds
    if (t < end) return previous + ((stage.rps - previous) * (t - start)) / stage.seconds
    previous = stage.rps
    start = end
  }
  return 0
}

/** Quantos pedidos o perfil prevê no total (área sob a curva da taxa). */
export function expectedRequests(stages) {
  let total = 0
  let previous = stages[0]?.rps ?? 0
  for (const stage of stages) {
    total += ((previous + stage.rps) / 2) * stage.seconds
    previous = stage.rps
  }
  return total
}

export function summarize(samples) {
  const durations = samples.map((s) => s.ms).sort((a, b) => a - b)
  const statuses = {}
  let serverErrors = 0
  let networkErrors = 0
  for (const s of samples) {
    statuses[s.status] = (statuses[s.status] ?? 0) + 1
    if (s.status === 0) networkErrors++
    else if (s.status >= 500) serverErrors++
  }
  const sum = durations.reduce((a, b) => a + b, 0)
  return {
    count: samples.length,
    statuses,
    serverErrors,
    networkErrors,
    errorRate: samples.length ? (serverErrors + networkErrors) / samples.length : 0,
    avgMs: samples.length ? Math.round(sum / samples.length) : 0,
    p50: Math.round(percentile(durations, 50)),
    p95: Math.round(percentile(durations, 95)),
    p99: Math.round(percentile(durations, 99)),
    maxMs: Math.round(durations[durations.length - 1] ?? 0),
  }
}

/**
 * Disjuntor: olha as últimas `window` respostas; se mais de `maxErrorRate` forem erro de servidor/rede, ou o p95 passar de
 * `maxP95Ms`, manda parar. Carga contra um servidor que já caiu não ensina nada e só o atrapalha.
 */
export function makeBreaker({ window = 50, maxErrorRate = 0.25, maxP95Ms = 15_000 } = {}) {
  const recent = []
  return {
    record(sample) {
      recent.push(sample)
      if (recent.length > window) recent.shift()
      if (recent.length < window) return null
      const bad = recent.filter((s) => s.status === 0 || s.status >= 500).length
      if (bad / recent.length > maxErrorRate) {
        return `mais de ${Math.round(maxErrorRate * 100)}% de erros nas últimas ${window} respostas (${bad})`
      }
      const sorted = recent.map((s) => s.ms).sort((a, b) => a - b)
      if (percentile(sorted, 95) > maxP95Ms) return `p95 acima de ${maxP95Ms} ms nas últimas ${window} respostas`
      return null
    },
  }
}

/**
 * Roda as etapas. `fire()` devolve `{ label, send }` (um pedido pronto); `send(signal)` faz o pedido e devolve `{ status }`.
 * Resolve com `{ samples, dropped, aborted, elapsedSeconds }`.
 *
 * @param {{
 *   stages: { seconds: number, rps: number }[],
 *   maxInFlight: number,
 *   pick: () => { label: string, send: (signal: AbortSignal) => Promise<{ status: number }> },
 *   breaker?: { record: (sample: { status: number, ms: number }) => string | null },
 *   tickMs?: number,
 *   requestTimeoutMs?: number,
 *   onTick?: (info: { t: number, total: number, inFlight: number, done: number, dropped: number }) => void,
 * }} options
 * @returns {Promise<{ samples: { label: string, status: number, ms: number }[], dropped: number, aborted: string | null, elapsedSeconds: number }>}
 */
export async function runLoad({ stages, maxInFlight, pick, breaker = makeBreaker(), tickMs = 50, requestTimeoutMs = 20_000, onTick }) {
  const total = stages.reduce((sum, s) => sum + s.seconds, 0)
  const samples = []
  const pending = new Set()
  let dropped = 0
  let aborted = null
  let owed = 0

  const startedAt = performance.now()
  let last = startedAt

  const launch = () => {
    const { label, send } = pick()
    const began = performance.now()
    const job = (async () => {
      let status = 0
      try {
        const res = await send(AbortSignal.timeout(requestTimeoutMs))
        status = res.status
      } catch {
        status = 0
      }
      const sample = { label, status, ms: performance.now() - began }
      samples.push(sample)
      const reason = breaker.record(sample)
      if (reason && !aborted) aborted = reason
    })()
    pending.add(job)
    job.finally(() => pending.delete(job))
  }

  while (!aborted) {
    const now = performance.now()
    const t = (now - startedAt) / 1000
    if (t >= total) break
    owed += rateAt(stages, t) * ((now - last) / 1000)
    last = now
    while (owed >= 1) {
      owed -= 1
      if (pending.size >= maxInFlight) dropped++
      else launch()
    }
    onTick?.({ t, total, inFlight: pending.size, done: samples.length, dropped })
    await new Promise((resolve) => setTimeout(resolve, tickMs))
  }

  await Promise.allSettled([...pending])
  return { samples, dropped, aborted, elapsedSeconds: (performance.now() - startedAt) / 1000 }
}

/** Escolhe um item por peso. `rnd` devolve [0, 1). */
export function weightedPick(items, rnd = Math.random) {
  const total = items.reduce((sum, i) => sum + i.weight, 0)
  let r = rnd() * total
  for (const item of items) {
    r -= item.weight
    if (r < 0) return item
  }
  return items[items.length - 1]
}
