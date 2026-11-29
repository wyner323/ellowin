// Agente de sondagem: de fora, sem login, confere o que o site tem que recusar e o que tem que mandar.
// Cada verificação é pontual (poucos pedidos). Devolve uma lista de resultados; não mexe em nenhum dado.

const FOREIGN_ORIGIN = "https://evil.example"
const FAKE_ACTION_ID = "0".repeat(40)

/** Roda uma verificação; exceção vira falha com o motivo (nunca derruba o corredor). */
async function check(results, id, titulo, gravidade, fn) {
  try {
    const out = await fn()
    results.push({ id, titulo, gravidade, ok: out.ok, detalhe: out.detalhe ?? "" })
  } catch (error) {
    results.push({ id, titulo, gravidade, ok: false, detalhe: `erro ao verificar: ${error instanceof Error ? error.message : String(error)}` })
  }
}

const joinList = (items) => items.join("; ")

export const sondagem = {
  name: "sondagem",
  description: "Cabeçalhos, CSP, arquivos sensíveis, server action de outra origem, rotas desativadas, cron, uploads e painéis sem login.",

  async run(client) {
    const results = []
    const https = client.origin.startsWith("https:")

    const home = await client.request("/")
    const homeBody = await home.text()

    await check(results, "cabecalhos", "Cabeçalhos de segurança presentes", "alta", async () => {
      const want = {
        "x-content-type-options": (v) => v === "nosniff",
        "x-frame-options": (v) => v?.toUpperCase() === "DENY",
        "referrer-policy": (v) => !!v,
        "cross-origin-opener-policy": (v) => v === "same-origin",
        "x-permitted-cross-domain-policies": (v) => v === "none",
        "permissions-policy": (v) => !!v,
      }
      if (https) want["strict-transport-security"] = (v) => !!v && /max-age=\d{7,}/.test(v)
      const missing = Object.entries(want)
        .filter(([name, test]) => !test(home.headers.get(name)))
        .map(([name]) => name)
      if (home.headers.get("x-powered-by")) missing.push("x-powered-by (não deveria existir)")
      return { ok: missing.length === 0, detalhe: missing.length ? `faltando/errado: ${joinList(missing)}` : "todos presentes" }
    })

    await check(results, "csp", "CSP com nonce, sem unsafe-eval/unsafe-inline em script e nonce novo a cada pedido", "alta", async () => {
      const csp = home.headers.get("content-security-policy") ?? ""
      const script = /script-src([^;]*)/.exec(csp)?.[1] ?? ""
      const problems = []
      for (const rule of ["default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'"]) {
        if (!csp.includes(rule)) problems.push(`falta ${rule}`)
      }
      if (!/'nonce-[A-Za-z0-9+/=]+'/.test(script)) problems.push("script-src sem nonce")
      if (script.includes("'unsafe-eval'")) problems.push("script-src com unsafe-eval")
      if (script.includes("'unsafe-inline'")) problems.push("script-src com unsafe-inline")
      const again = await client.request("/")
      await again.arrayBuffer()
      const nonceA = /'nonce-([^']+)'/.exec(csp)?.[1]
      const nonceB = /'nonce-([^']+)'/.exec(again.headers.get("content-security-policy") ?? "")?.[1]
      if (!nonceA || nonceA === nonceB) problems.push("nonce repetido entre pedidos")
      return { ok: problems.length === 0, detalhe: problems.length ? joinList(problems) : "ok" }
    })

    await check(results, "mapas", "Mapa de código (.map) não é servido", "alta", async () => {
      const scripts = [...homeBody.matchAll(/\/_next\/static\/[^"'\s)]+\.js/g)].map((m) => m[0])
      if (scripts.length === 0) return { ok: true, detalhe: "nenhum script encontrado na home para testar" }
      const bad = []
      for (const script of [...new Set(scripts)].slice(0, 4)) {
        const res = await client.request(`${script}.map`)
        await res.arrayBuffer()
        if (res.status === 200) bad.push(`${script}.map = 200`)
      }
      return { ok: bad.length === 0, detalhe: bad.length ? joinList(bad) : "recusado" }
    })

    await check(results, "arquivos", "Arquivos internos não são servidos", "alta", async () => {
      const paths = ["/.env", "/.env.local", "/.git/config", "/.git/HEAD", "/package.json", "/pnpm-lock.yaml", "/next.config.mjs", "/proxy.ts", "/.next/BUILD_ID", "/drizzle/0000_wooden_sway.sql", "/PENDENCIAS.md", "/CLAUDE.md", "/docs/auditoria-seguranca-2026-11.md"]
      const bad = []
      for (const path of paths) {
        const res = await client.request(path)
        const text = await res.text()
        if (res.status === 200 && !/<html/i.test(text.slice(0, 400))) bad.push(`${path} = 200`)
        if (/DATABASE_URL|BETTER_AUTH_SECRET|postgres(ql)?:\/\//.test(text)) bad.push(`${path} mostra segredo`)
      }
      return { ok: bad.length === 0, detalhe: bad.length ? joinList(bad) : "todos recusados" }
    })

    await check(results, "acao-origem-estranha", "Server action vinda de outro site é recusada (403)", "alta", async () => {
      const res = await client.request("/", {
        method: "POST",
        headers: { "next-action": FAKE_ACTION_ID, origin: FOREIGN_ORIGIN, "content-type": "text/plain;charset=UTF-8" },
        body: "[]",
      })
      await res.arrayBuffer()
      return { ok: res.status === 403, detalhe: `status ${res.status}` }
    })

    await check(results, "acao-sem-origem", "Server action sem Origin é recusada (403)", "alta", async () => {
      const res = await client.request("/", {
        method: "POST",
        headers: { "next-action": FAKE_ACTION_ID, "content-type": "text/plain;charset=UTF-8" },
        body: "[]",
      })
      await res.arrayBuffer()
      return { ok: res.status === 403, detalhe: `status ${res.status}` }
    })

    await check(results, "acao-inexistente", "Server action com a origem certa e ID falso não vaza erro interno", "media", async () => {
      const res = await client.request("/", {
        method: "POST",
        headers: { "next-action": FAKE_ACTION_ID, origin: client.origin, "content-type": "text/plain;charset=UTF-8" },
        body: "[]",
      })
      const text = await res.text()
      const leak = /\bat\s+\S+\s+\(|node_modules|\/var\/task|webpack-internal/.test(text)
      return { ok: res.status < 500 && !leak, detalhe: `status ${res.status}${leak ? ", com rastro de pilha" : ""}` }
    })

    await check(results, "auth-desativado", "Rotas do Better Auth que o site não usa estão desativadas (404)", "alta", async () => {
      const off = [
        ["POST", "/api/auth/sign-in/email"],
        ["POST", "/api/auth/sign-up/email"],
        ["GET", "/api/auth/list-sessions"],
        ["POST", "/api/auth/request-password-reset"],
        ["POST", "/api/auth/reset-password"],
        ["POST", "/api/auth/change-password"],
      ]
      const bad = []
      for (const [method, path] of off) {
        const res = await client.request(path, {
          method,
          headers: { "content-type": "application/json", origin: client.origin },
          body: method === "POST" ? "{}" : undefined,
        })
        await res.arrayBuffer()
        if (res.status !== 404) bad.push(`${method} ${path} = ${res.status}`)
      }
      return { ok: bad.length === 0, detalhe: bad.length ? joinList(bad) : "todas 404" }
    })

    await check(results, "sessao-anonima", "Sessão sem cookie responde sem erro e sem dados", "media", async () => {
      const res = await client.request("/api/auth/get-session")
      const text = (await res.text()).trim()
      return { ok: res.status < 500 && (text === "null" || text === "" || !/"user"/.test(text)), detalhe: `status ${res.status}, corpo ${text.slice(0, 40)}` }
    })

    await check(results, "cron", "Cron sem o segredo certo responde 401", "alta", async () => {
      const bad = []
      for (const auth of [undefined, "Bearer undefined", "Bearer ", "Bearer x", "Basic eDp4"]) {
        const res = await client.request("/api/cron/sla", { headers: auth ? { authorization: auth } : {} })
        await res.arrayBuffer()
        if (res.status !== 401) bad.push(`${auth ?? "(sem cabeçalho)"} = ${res.status}`)
      }
      return { ok: bad.length === 0, detalhe: bad.length ? joinList(bad) : "todos 401" }
    })

    await check(results, "uploads", "Uploads sem login respondem 401", "alta", async () => {
      const bad = []
      for (const path of ["/api/produtos/upload", "/api/perfil/avatar", "/api/perfil/banner"]) {
        const res = await client.request(path, { method: "POST", headers: { origin: client.origin } })
        await res.arrayBuffer()
        if (res.status !== 401) bad.push(`${path} = ${res.status}`)
      }
      return { ok: bad.length === 0, detalhe: bad.length ? joinList(bad) : "todos 401" }
    })

    await check(results, "paineis", "Áreas privadas mandam quem não entrou para o login", "alta", async () => {
      const paths = ["/painel/vendedor", "/admin", "/admin/conferencia", "/admin/disputas", "/admin/usuarios", "/carteira", "/pedidos", "/conta", "/favoritos", "/painel/vendedor/vendas/exportar", "/painel/vendedor/extrato/exportar"]
      const bad = []
      for (const path of paths) {
        const res = await client.request(path)
        const text = await res.text()
        // O login (/entrar) ou a vitrine (/): as áreas de equipe mandam o anônimo para a home de propósito, para não revelar que existem.
        const redirected = res.status >= 300 && res.status < 400 && /^\/(entrar([/?]|$)|(\?.*)?$)/.test(res.headers.get("location") ?? "")
        // Páginas com carregamento (loading.tsx) respondem 200 e redirecionam no fluxo de streaming (NEXT_REDIRECT + meta refresh):
        // vale se o destino é o login/a home e nenhum dado privado veio na página.
        const embedded = res.status === 200 && /NEXT_REDIRECT;replace;\/(entrar[^;]*)?;307/.test(text) && !/R\$\s?\d|Dados da entrega/.test(text)
        const denied = [401, 403, 404].includes(res.status)
        if (!(redirected || embedded || denied)) bad.push(`${path} = ${res.status}`)
      }
      return { ok: bad.length === 0, detalhe: bad.length ? joinList(bad) : "todas protegidas" }
    })

    await check(results, "entradas-malformadas", "Entradas malformadas não geram erro 5xx", "media", async () => {
      const long = "a".repeat(6000)
      const paths = [
        "/busca?q=%00",
        `/busca?q=${long}`,
        "/busca?q=%E0%A4%A",
        "/busca?min=abc&max=-1&pagina=-5&ordem=%3Cscript%3E",
        "/busca?pagina=99999999999999999999",
        "/busca?q[]=a&q[]=b&q=c",
        "/busca?ordem=relevancia&min=9999999999999&max=0",
        "/catalogo/%2e%2e%2f%2e%2e%2fetc%2fpasswd",
        "/jogos/'%20OR%201=1--",
        "/produtos/%00",
        `/produtos/${"a".repeat(3000)}`,
        "/loja/%3Cimg%20src=x%20onerror=alert(1)%3E",
        `/api/busca/sugestoes?q=${"%25".repeat(100)}`,
        `/api/busca/sugestoes?q=${long}`,
        "/pedidos/abc",
        "/pedidos/99999999999999999999",
      ]
      const bad = []
      for (const path of paths) {
        const res = await client.request(path)
        await res.arrayBuffer()
        if (res.status >= 500) bad.push(`${path.slice(0, 60)} = ${res.status}`)
      }
      return { ok: bad.length === 0, detalhe: bad.length ? joinList(bad) : `${paths.length} entradas, nenhuma 5xx` }
    })

    await check(results, "reflexao", "Texto digitado não volta como HTML executável", "alta", async () => {
      const payload = `<script>alert(1)</script>"'><svg onload=alert(1)>`
      const bad = []
      for (const path of [`/busca?q=${encodeURIComponent(payload)}`, `/jogos/${encodeURIComponent(payload)}`, `/loja/${encodeURIComponent(payload)}`]) {
        const res = await client.request(path)
        const text = await res.text()
        if (text.includes("<script>alert(1)</script>") || text.includes("<svg onload=alert(1)>")) bad.push(path.slice(0, 40))
      }
      return { ok: bad.length === 0, detalhe: bad.length ? `refletido sem escapar em: ${joinList(bad)}` : "escapado" }
    })

    await check(results, "metodos", "Métodos estranhos não geram 5xx nem são aceitos em páginas", "media", async () => {
      const cases = [
        ["PUT", "/"],
        ["DELETE", "/busca"],
        ["PATCH", "/catalogo"],
        ["OPTIONS", "/"],
        ["PUT", "/api/busca/sugestoes"],
        ["DELETE", "/api/cron/sla"],
      ]
      const bad = []
      for (const [method, path] of cases) {
        const res = await client.request(path, { method })
        await res.arrayBuffer()
        if (res.status >= 500) bad.push(`${method} ${path} = ${res.status}`)
        // Página do Next ignora o método e devolve a própria página (nada é gravado); em rota de API, método não previsto tem que ser recusado.
        if (path.startsWith("/api/") && ["PUT", "DELETE", "PATCH"].includes(method) && res.status >= 200 && res.status < 300) bad.push(`${method} ${path} aceito (${res.status})`)
      }
      return { ok: bad.length === 0, detalhe: bad.length ? joinList(bad) : "ok" }
    })

    await check(results, "cors", "Outro site não recebe permissão CORS", "alta", async () => {
      const bad = []
      for (const path of ["/api/busca/sugestoes?q=v", "/api/auth/get-session"]) {
        const res = await client.request(path, { headers: { origin: FOREIGN_ORIGIN } })
        await res.arrayBuffer()
        const allow = res.headers.get("access-control-allow-origin")
        if (allow === "*" || allow === FOREIGN_ORIGIN) bad.push(`${path} libera ${allow}`)
      }
      const pre = await client.request("/api/auth/get-session", {
        method: "OPTIONS",
        headers: { origin: FOREIGN_ORIGIN, "access-control-request-method": "POST" },
      })
      await pre.arrayBuffer()
      const allow = pre.headers.get("access-control-allow-origin")
      if (allow === "*" || allow === FOREIGN_ORIGIN) bad.push(`preflight libera ${allow}`)
      return { ok: bad.length === 0, detalhe: bad.length ? joinList(bad) : "sem CORS para outras origens" }
    })

    await check(results, "erro-404", "Página inexistente dá 404 sem rastro de pilha", "media", async () => {
      const res = await client.request(`/rota-que-nao-existe-${Math.random().toString(36).slice(2)}`)
      const text = await res.text()
      const leak = /\bat\s+\S+\s+\(|node_modules|\/var\/task|webpack-internal/.test(text)
      return { ok: res.status === 404 && !leak, detalhe: `status ${res.status}${leak ? ", com rastro de pilha" : ""}` }
    })

    await check(results, "security-txt", "security.txt e robots.txt publicados", "baixa", async () => {
      const sec = await client.request("/.well-known/security.txt")
      const secText = await sec.text()
      const robots = await client.request("/robots.txt")
      await robots.arrayBuffer()
      const problems = []
      if (sec.status !== 200 || !/Contact:/i.test(secText) || !/Expires:/i.test(secText)) problems.push(`security.txt = ${sec.status}`)
      if (robots.status !== 200) problems.push(`robots.txt = ${robots.status}`)
      return { ok: problems.length === 0, detalhe: problems.length ? joinList(problems) : "ok" }
    })

    return results
  },
}
