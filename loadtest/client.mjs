// Cliente HTTP único do corredor: identifica o tráfego, nunca segue redirecionamento e leva o bypass da Proteção de Deploy.

export const USER_AGENT = "EllowinLoadTest/1.0 (teste de carga proprio; contato: dono do site)"

export function makeClient(origin, { bypassSecret = "" } = {}) {
  const base = { "user-agent": USER_AGENT, accept: "text/html,application/json;q=0.9,*/*;q=0.5" }
  // O segredo de bypass da Proteção de Deploy da Vercel só vai no cabeçalho dela, nunca em URL nem em log.
  if (bypassSecret) base["x-vercel-protection-bypass"] = bypassSecret

  /** `path` começa com "/". Resolve sempre contra a origem do alvo (um caminho nunca troca o host). */
  async function request(path, { method = "GET", headers = {}, body, signal } = {}) {
    if (!path.startsWith("/") || path.startsWith("//")) throw new Error(`Caminho inválido: ${path}`)
    const res = await fetch(`${origin}${path}`, {
      method,
      headers: { ...base, ...headers },
      body,
      redirect: "manual",
      signal: signal ?? AbortSignal.timeout(20_000),
    })
    return res
  }

  /** Pedido para o agendador: consome o corpo (senão o tempo medido não inclui o download) e devolve só o status. */
  async function send(path, init = {}) {
    const res = await request(path, init)
    await res.arrayBuffer().catch(() => undefined)
    return { status: res.status }
  }

  return { origin, request, send, headers: base }
}

/** Caminhos listados no sitemap do alvo (só o caminho: o host do sitemap é o da produção e é ignorado). Lança se não der para ler. */
export async function sitemapPaths(client) {
  const res = await client.request("/sitemap.xml")
  if (res.status !== 200) throw new Error(`o sitemap respondeu ${res.status}`)
  const xml = await res.text()
  const paths = []
  for (const match of xml.matchAll(/<loc>([^<]+)<[/]loc>/g)) {
    try {
      paths.push(new URL(match[1]).pathname)
    } catch {
      // linha inválida: ignora
    }
  }
  return paths
}
