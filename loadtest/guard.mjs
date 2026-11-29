// Travas do teste de carga: o que pode ser alvo, quanto pode apertar e como o alvo prova que é um deploy de teste.
// Tudo aqui FALHA FECHADO: na dúvida, recusa. Nada daqui depende do app (só do que o alvo responde).

/** Domínio de produção: ele e qualquer subdomínio dele são recusados, sem exceção e sem variável que libere. */
export const PRODUCTION_DOMAINS = ["ellowin.com.br"]

/** Cabeçalho que SÓ um deploy preparado para teste de carga envia (ver `loadTestReady` em proxy.ts). */
export const LOADTEST_HEADER = "x-ellowin-loadtest"

/** Acima deste pico (requisições por segundo) o perfil exige que o dono confirme que a Vercel foi avisada. */
export const NOTICE_THRESHOLD_RPS = 25

/**
 * Perfis de carga. `stages`: cada etapa leva a taxa (req/s) da etapa anterior até a sua, em linha reta, durante `seconds`.
 * `maxInFlight` limita pedidos simultâneos deste lado; se o servidor não acompanha, o excesso é CONTADO como descartado
 * (não vira fila infinita nem derruba a máquina de quem testa).
 */
export const PROFILES = {
  fumaca: {
    description: "Fumaça: 1 a 2 req/s por 30 s. Confirma que o corredor e o alvo conversam, sem pressionar nada.",
    stages: [
      { seconds: 10, rps: 1 },
      { seconds: 20, rps: 2 },
    ],
    maxInFlight: 8,
  },
  rampa: {
    description: "Rampa: sobe até 25 req/s em 3 min, segura e desce. Mede a latência no uso forte, mas ainda normal.",
    stages: [
      { seconds: 30, rps: 5 },
      { seconds: 60, rps: 15 },
      { seconds: 60, rps: 25 },
      { seconds: 30, rps: 0 },
    ],
    maxInFlight: 60,
  },
  estresse: {
    description: "Estresse: sobe até 100 req/s em 5 min para achar onde a latência quebra. Exige aviso à Vercel.",
    stages: [
      { seconds: 60, rps: 25 },
      { seconds: 90, rps: 60 },
      { seconds: 90, rps: 100 },
      { seconds: 30, rps: 0 },
    ],
    maxInFlight: 200,
  },
  pico: {
    description: "Pico: salta de 5 para 80 req/s de repente (lançamento, link viral) e volta. Exige aviso à Vercel.",
    stages: [
      { seconds: 30, rps: 5 },
      { seconds: 5, rps: 80 },
      { seconds: 60, rps: 80 },
      { seconds: 5, rps: 5 },
      { seconds: 30, rps: 5 },
    ],
    maxInFlight: 200,
  },
}

export function peakRps(profile) {
  return Math.max(...profile.stages.map((s) => s.rps))
}

export function totalSeconds(profile) {
  return profile.stages.reduce((sum, s) => sum + s.seconds, 0)
}

const isLoopback = (host) => host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost")
const isIpLiteral = (host) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[")

/**
 * Valida o endereço do alvo (sem tocar na rede). Devolve a URL normalizada (só origem) ou lança `Error` em pt-BR.
 * Permitidos: máquina local, `*.vercel.app` (deploys de preview) e os domínios listados em `allowHosts`
 * (variável LOADTEST_ALLOW_HOSTS, para um domínio de preview próprio). Produção nunca, nem listada.
 */
export function assertTargetAllowed(raw, allowHosts = []) {
  let url
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`Alvo inválido: "${raw}". Use uma URL completa, como https://ellowin-git-teste-seutime.vercel.app`)
  }
  if (url.username || url.password) throw new Error("O alvo não pode ter usuário/senha na URL.")

  const host = url.hostname.toLowerCase().replace(/\.$/, "")
  const hostWithBrackets = url.hostname.startsWith("[") ? url.hostname : host

  for (const prod of PRODUCTION_DOMAINS) {
    if (host === prod || host.endsWith(`.${prod}`)) {
      throw new Error(`RECUSADO: ${host} é a produção. O teste de carga nunca roda contra ela. Use um deploy de preview com banco descartável.`)
    }
  }

  const loopback = isLoopback(hostWithBrackets)
  if (!loopback && isIpLiteral(hostWithBrackets)) throw new Error("RECUSADO: IP direto não é aceito (use o nome do deploy de preview).")

  const allowed = loopback || host.endsWith(".vercel.app") || allowHosts.map((h) => h.trim().toLowerCase()).filter(Boolean).includes(host)
  if (!allowed) {
    throw new Error(
      `RECUSADO: ${host} não está na lista de alvos permitidos (máquina local, *.vercel.app ou domínios em LOADTEST_ALLOW_HOSTS).`,
    )
  }

  if (!loopback && url.protocol !== "https:") throw new Error("RECUSADO: fora da máquina local só https.")
  if (loopback && url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Protocolo inválido.")

  return url.origin
}

/** O perfil escolhido existe e, se passa do limite, o dono confirmou que a Vercel foi avisada? Devolve o perfil. */
export function assertProfileAllowed(name, { vercelNotified = false } = {}) {
  const profile = PROFILES[name]
  if (!profile) throw new Error(`Perfil desconhecido: "${name}". Opções: ${Object.keys(PROFILES).join(", ")}.`)
  if (peakRps(profile) > NOTICE_THRESHOLD_RPS && !vercelNotified) {
    throw new Error(
      `RECUSADO: o perfil "${name}" chega a ${peakRps(profile)} req/s. Avise a Vercel antes (veja loadtest/README.md) e repita com --avisei-vercel.`,
    )
  }
  return profile
}

/**
 * O alvo prova que é um deploy de teste: a página inicial precisa responder com `x-ellowin-loadtest: ready`.
 * Produção nunca envia esse cabeçalho (proxy.ts apaga o sinal quando VERCEL_ENV=production), então um endereço de
 * produção escondido atrás de outro nome (um alias do projeto, um domínio novo) também é barrado aqui.
 */
export async function verifyTargetMarker(origin, { fetchImpl = fetch, headers = {} } = {}) {
  let res
  try {
    res = await fetchImpl(`${origin}/`, { redirect: "manual", headers, signal: AbortSignal.timeout(15_000) })
  } catch (error) {
    throw new Error(`Não consegui falar com ${origin}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (res.status >= 300 && res.status < 400) {
    throw new Error(`RECUSADO: ${origin} redirecionou (${res.status}) em vez de responder. O corredor não segue redirecionamentos para outro endereço.`)
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `${origin} respondeu ${res.status}: provavelmente a Proteção de Deploy da Vercel. Gere um segredo de bypass e passe em VERCEL_AUTOMATION_BYPASS_SECRET (veja loadtest/README.md).`,
    )
  }
  if (res.headers.get(LOADTEST_HEADER) !== "ready") {
    throw new Error(
      `RECUSADO: ${origin} não anunciou ser um deploy de teste de carga (cabeçalho ${LOADTEST_HEADER}). Defina ELLOWIN_LOADTEST=1 só no ambiente Preview, com um banco descartável, e faça um novo deploy.`,
    )
  }
}

/** Slugs de anúncio que o semeador (loadtest/seed.mjs) e a semente do E2E criam. Qualquer outro é dado de verdade. */
export const SYNTHETIC_SLUG = /^(carga-[0-9]+|conta-valorant-e2e|recarga-free-fire-e2e)$/

/**
 * Prova que o alvo NÃO está ligado ao banco real: o sitemap lista os anúncios ativos, e todos têm que ser sintéticos.
 * É a única conferência que enxerga o banco por trás do deploy (o cabeçalho de teste só diz que a variável foi posta).
 * Um preview que herdou a DATABASE_URL de produção lista anúncios reais e é recusado aqui.
 */
export function assertSyntheticCatalog(paths) {
  const slugs = paths.filter((p) => p.startsWith("/produtos/")).map((p) => decodeURIComponent(p.slice("/produtos/".length)))
  const real = slugs.filter((slug) => !SYNTHETIC_SLUG.test(slug))
  if (real.length > 0) {
    throw new Error(
      `RECUSADO: o alvo lista ${real.length} anúncio(s) que não são sintéticos (ex.: "${real[0].slice(0, 40)}"). Parece um banco com dados reais: o preview herdou a DATABASE_URL de produção? Use um banco descartável semeado por loadtest/seed.mjs.`,
    )
  }
  return slugs.length
}
