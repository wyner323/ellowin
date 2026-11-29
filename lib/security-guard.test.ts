import { execSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Barreiras contra erro futuro. Cada teste aqui lê o CÓDIGO (não executa o app) e falha quando alguém, sem querer, abre um buraco
 * que a revisão humana costuma deixar passar: ação sem checagem de login, módulo de servidor num componente de cliente, segredo
 * escrito no código, coluna sensível num leitor público, mapa de código ligado, workflow que aceita entrada de fora...
 *
 * Quando um teste falha, a regra é: corrigir o código. Só entra exceção nas listas abaixo com o motivo escrito ao lado, e a exceção
 * é revisada como qualquer mudança de segurança.
 */

const ROOT = path.resolve(import.meta.dirname, "..")
// Versionados E novos ainda não adicionados (um arquivo recém-criado também precisa passar nas barreiras antes do commit).
const tracked = execSync("git ls-files --cached --others --exclude-standard", { cwd: ROOT, encoding: "utf8" })
  .split("\n")
  .filter(Boolean)
  .filter((f) => fs.existsSync(path.join(ROOT, f)))
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n")

const isTest = (f: string) => /\.test\.|\.pg\.test\./.test(f) || f.startsWith("e2e/")
/** Código do aplicativo que roda em produção (sem testes, scripts de desenvolvimento e E2E). */
const appSource = tracked.filter((f) => /\.(ts|tsx|mjs)$/.test(f) && !isTest(f) && !f.startsWith("scripts/") && !f.startsWith("loadtest/"))

function lines(f: string) {
  return read(f).split("\n").map((text, i) => ({ text, n: i + 1 }))
}
const isComment = (t: string) => /^\s*(\/\/|\*|\/\*)/.test(t)

describe("segredos nunca entram no repositório", () => {
  it("nenhum arquivo .env é versionado (só o exemplo, se existir)", () => {
    expect(tracked.filter((f) => /(^|\/)\.env/.test(f) && !f.endsWith(".env.example"))).toEqual([])
  })

  const SHAPES: [string, RegExp][] = [
    ["string de conexão com senha", /postgres(?:ql)?:\/\/[^\s:'"@/]+:[^\s'"@/]{3,}@(?!localhost|127\.0\.0\.1)[^\s'"]+/],
    ["chave privada", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ["token do Vercel Blob", /vercel_blob_rw_[A-Za-z0-9_]{10,}/],
    ["segredo OAuth do Google", /GOCSPX-[A-Za-z0-9_-]{10,}/],
    ["chave da Resend", /\bre_[A-Za-z0-9]{20,}\b/],
    ["chave de acesso AWS", /\bAKIA[0-9A-Z]{16}\b/],
    ["token do GitHub", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
    ["chave secreta de provedor (sk_live)", /\bsk_live_[A-Za-z0-9]{10,}\b/],
    ["token do Sentry", /\bsntrys_[A-Za-z0-9]{20,}\b/],
  ]
  // Este arquivo e o verificador de build citam os formatos de propósito; o lockfile tem hashes longos.
  const scannable = tracked.filter(
    (f) => !/\.(png|jpg|jpeg|webp|avif|ico|woff2?|pdf)$/i.test(f) && f !== "pnpm-lock.yaml" && f !== "lib/security-guard.test.ts" && f !== "scripts/check-build-leaks.mjs",
  )

  it("nenhum arquivo versionado tem cara de senha, chave ou token", () => {
    const found: string[] = []
    for (const f of scannable) {
      const text = read(f)
      for (const [label, re] of SHAPES) if (re.test(text)) found.push(`${f}: ${label}`)
    }
    expect(found).toEqual([])
  })

  it("só uma variável NEXT_PUBLIC_ existe (a do Sentry): tudo com esse prefixo vai para o navegador", () => {
    const names = new Set<string>()
    for (const f of appSource) for (const m of read(f).matchAll(/NEXT_PUBLIC_[A-Z0-9_]+/g)) names.add(m[0])
    expect([...names]).toEqual(["NEXT_PUBLIC_SENTRY_DSN"])
  })
})

describe("o que é só de servidor não chega ao navegador", () => {
  /** Módulos que importam `server-only`: se um componente de cliente os puxar, o build quebra. */
  const SERVER_ONLY_MODULES = [
    "lib/db/index.ts",
    "lib/secret-box.ts",
    "lib/session.ts",
    "lib/auth.ts",
    "lib/roles.ts",
    "lib/wallet.ts",
    "lib/notify.ts",
    "lib/email.ts",
    "lib/delivery-stock.ts",
    "lib/rate-limit.ts",
    "lib/reconcile.ts",
    "lib/reconcile-alert.ts",
    "lib/account-deletion.ts",
    "lib/sla-sweeps.ts",
    "lib/sweep-throttle.ts",
    "lib/buyer-info.ts",
    "lib/category-approval.ts",
    "lib/stock-review.ts",
    "lib/housekeeping.ts",
    "lib/account-link.ts",
  ]

  it('cada módulo sensível começa com `import "server-only"` (banco, segredos, sessão, dinheiro, e-mail, estoque cifrado)', () => {
    const missing = SERVER_ONLY_MODULES.filter((f) => !/^import "server-only"/m.test(read(f)))
    expect(missing).toEqual([])
  })

  it("componente de cliente nunca importa banco, segredo, sessão, next/headers ou node:*", () => {
    const BANNED = [/@\/lib\/db/, /@\/lib\/secret-box/, /@\/lib\/session/, /@\/lib\/auth["']/, /@\/lib\/roles/, /@\/lib\/wallet/, /@\/lib\/notify/, /@\/lib\/email/, /next\/headers/, /drizzle-orm/, /@neondatabase/, /["']node:/, /["']pg["']/]
    const found: string[] = []
    for (const f of appSource) {
      const text = read(f)
      if (!/^\s*["']use client["']/.test(text)) continue
      // `import type` some na compilação: só o que realmente entra no pacote do navegador conta.
      const imports = text.split("\n").filter((l) => /^import /.test(l) && !/^import type /.test(l)).join("\n")
      for (const re of BANNED) if (re.test(imports)) found.push(`${f}: ${re}`)
    }
    expect(found).toEqual([])
  })

  it("o servidor não usa eval, new Function nem processos filhos", () => {
    const found: string[] = []
    for (const f of appSource) for (const { text, n } of lines(f)) if (!isComment(text) && /\beval\(|new Function\(|child_process|execSync\(|spawnSync\(/.test(text)) found.push(`${f}:${n}`)
    expect(found).toEqual([])
  })
})

describe("toda porta de entrada confere quem está chamando", () => {
  const AUTH = /\b(getUserId|getSession|readSession|requireStaff|requireAdmin|getStaff|getCurrentStaff|getAccountState|accountBlock|resolveOrderParticipation|resolveParticipation)\(/

  /** Ações públicas POR DESENHO (login, cadastro, redefinição de senha): têm limite de volume e respostas iguais para quem existe ou não. */
  const PUBLIC_ACTIONS = new Set(["app/actions/auth.ts#registerUser", "app/actions/auth.ts#requestPasswordReset", "app/actions/auth.ts#resetPassword", "app/actions/auth.ts#loginUser"])

  it("toda server action exportada chama uma checagem de login/cargo (ou está na lista de públicas)", () => {
    const unguarded: string[] = []
    for (const f of appSource.filter((x) => /^app\/actions\/[^/]+\.ts$/.test(x))) {
      const parts = read(f).split(/\nexport async function /).slice(1)
      for (const part of parts) {
        const name = part.slice(0, part.indexOf("("))
        if (!AUTH.test(part) && !PUBLIC_ACTIONS.has(`${f}#${name}`)) unguarded.push(`${f}#${name}`)
      }
    }
    expect(unguarded, "ação nova sem getUserId()/requireStaff()/...: qualquer visitante poderia chamá-la").toEqual([])
  })

  it("toda ação pública da lista ainda existe (a exceção não sobrevive à ação)", () => {
    for (const key of PUBLIC_ACTIONS) {
      const [f, name] = key.split("#")
      expect(read(f), key).toContain(`export async function ${name}(`)
    }
  })

  /** Rotas públicas por desenho: o Better Auth cuida da própria autenticação; sugestões e a chave do IndexNow são abertas. */
  const PUBLIC_ROUTES = new Set(["app/api/auth/[...all]/route.ts", "app/api/busca/sugestoes/route.ts", "app/indexnow-key.txt/route.ts"])

  it("toda rota (route.ts) exige sessão, segredo do cron ou está na lista de públicas", () => {
    const open: string[] = []
    for (const f of appSource.filter((x) => /(^|\/)route\.ts$/.test(x))) {
      const text = read(f)
      if (PUBLIC_ROUTES.has(f)) continue
      if (AUTH.test(text) || /CRON_SECRET/.test(text)) continue
      open.push(f)
    }
    expect(open, "rota nova sem checagem de quem chama").toEqual([])
  })

  it("a rota do cron compara o segredo em tempo constante e falha fechada sem a variável", () => {
    const cron = read("app/api/cron/sla/route.ts")
    expect(cron).toContain("timingSafeEqual")
    expect(cron).toMatch(/!secret/)
  })
})

describe("dados pessoais não vazam por leitores públicos", () => {
  // Leitores que alimentam páginas SEM login: nunca selecionam nome legal, e-mail, CPF, telefone, documento, Pix ou entrega.
  const PUBLIC_READERS = ["lib/marketplace.ts", "lib/market-stats.ts", "lib/product-jsonld.ts", "lib/seo.ts", "lib/home-stats.ts", "lib/game-seo.ts", "lib/public-name.ts"]
  const BANNED = [/\buser\.name\b/, /\buser\.email\b/, /\.cpf\b/, /documentNumber/, /pixKey/, /fullName/, /\.phone\b/, /deliveryPayload/, /"cpf"/, /"email"/]

  it("leitores públicos nunca tocam em nome legal, e-mail, CPF, telefone, documento, Pix ou dados de entrega", () => {
    const found: string[] = []
    for (const f of PUBLIC_READERS) {
      for (const { text, n } of lines(f)) {
        if (isComment(text)) continue
        for (const re of BANNED) if (re.test(text)) found.push(`${f}:${n} ${re}`)
      }
    }
    expect(found).toEqual([])
  })

  it("o que é gravado no log não leva senha, token, CPF, Pix ou dados de entrega", () => {
    const ALLOWED = [/\[reset-password\]/, /\[secret-box\]/] // só o nome do passo e o erro, nunca o valor
    const found: string[] = []
    for (const f of appSource)
      for (const { text, n } of lines(f))
        if (/console\.(log|info|warn|error|debug)\(/.test(text) && /payload|password|senha|\bcpf\b|token|secret|pixKey|documentNumber/i.test(text) && !ALLOWED.some((re) => re.test(text)))
          found.push(`${f}:${n}`)
    expect(found).toEqual([])
  })

  it("só as páginas de anúncio usam dangerouslySetInnerHTML, e sempre com o JSON-LD já escapado (serializeJsonLd)", () => {
    const files = appSource.filter((f) => read(f).includes("dangerouslySetInnerHTML"))
    expect(files.sort()).toEqual(["app/catalogo/[slug]/page.tsx", "app/jogos/[slug]/page.tsx", "app/page.tsx", "app/produtos/[slug]/page.tsx"])
    for (const f of files) expect(read(f), f).toContain("serializeJsonLd(")
  })

  it("SQL montado à mão só em dois lugares, com constantes (nunca texto vindo do usuário)", () => {
    const uses: string[] = []
    for (const f of appSource) for (const { text, n } of lines(f)) if (/sql\.raw\(/.test(text) && !isComment(text)) uses.push(`${f}:${n} ${text.trim()}`)
    expect(uses.every((u) => /^lib\/(notify|session)\.ts:/.test(u)), uses.join("\n")).toBe(true)
    for (const u of uses) expect(u, "sql.raw só com publicNameRaw(...) ou a constante de minutos").toMatch(/publicNameRaw\(|String\(TOUCH_THROTTLE_MINUTES\)/)
  })

  it("pedidos de rede do servidor só vão para o IndexNow; o navegador só chama /api do próprio site", () => {
    const server: string[] = []
    const client: string[] = []
    for (const f of appSource) {
      const isClient = /^\s*["']use client["']/.test(read(f))
      for (const { text, n } of lines(f)) {
        if (!/\bfetch\(/.test(text) || isComment(text)) continue
        if (isClient) {
          if (!/fetch\(\s*[`"']\/api\//.test(text)) client.push(`${f}:${n}`)
        } else if (f !== "lib/indexnow.ts") server.push(`${f}:${n}`)
      }
    }
    expect(server, "fetch de servidor novo: confira SSRF (URL vinda do usuário nunca)").toEqual([])
    expect(client).toEqual([])
  })

  it("o corredor de carga (loadtest/) é ferramenta de desenvolvimento: nada do aplicativo o importa", () => {
    const importers = appSource.filter((f) => /(from|import\()\s*["'][^"']*loadtest\//.test(read(f)))
    expect(importers).toEqual([])
    // O selo que o corredor exige é enviado pelo proxy.ts, que NÃO depende da pasta: o nome do cabeçalho é repetido nos dois lados.
    expect(read("proxy.ts")).toContain('LOADTEST_HEADER = "x-ellowin-loadtest"')
    expect(read("loadtest/guard.mjs")).toContain('LOADTEST_HEADER = "x-ellowin-loadtest"')
  })
})

describe("configuração do site", () => {
  const config = read("next.config.mjs")
  const proxy = read("proxy.ts")

  it("mapa de código fica desligado, SVG do otimizador também, e nenhum host curinga de imagem", () => {
    expect(config).toContain("productionBrowserSourceMaps: false")
    expect(config).not.toMatch(/dangerouslyAllowSVG:\s*true/)
    expect(config).not.toMatch(/hostname:\s*["']\*\*?["']/)
    expect(config).toContain("deleteSourcemapsAfterUpload: true")
  })

  it("server actions: só a própria origem e corpo de 1 MB", () => {
    expect(config).toMatch(/allowedOrigins:\s*\[\s*\]/)
    expect(config).toContain('bodySizeLimit: "1mb"')
  })

  it("cabeçalhos de segurança completos", () => {
    for (const header of ["X-Frame-Options", "X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy", "Strict-Transport-Security", "Cross-Origin-Opener-Policy", "X-Permitted-Cross-Domain-Policies"]) expect(config, header).toContain(`"${header}"`)
    expect(config).toContain("max-age=63072000; includeSubDomains; preload")
  })

  it("a CSP exige nonce, proíbe plugin, base externa e moldura, e a ação de outro site é recusada", () => {
    for (const rule of ["default-src 'self'", "'strict-dynamic'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", "upgrade-insecure-requests"]) expect(proxy, rule).toContain(rule)
    expect(proxy).toContain("isForeignServerAction")
    expect(proxy).not.toMatch(/script-src[^;]*unsafe-inline/)
  })
})

describe("cadeia de suprimentos e CI", () => {
  const workflows = tracked.filter((f) => f.startsWith(".github/workflows/") && f.endsWith(".yml"))

  it("todo workflow declara permissões mínimas e nenhum usa pull_request_target nem entrada externa em comando", () => {
    expect(workflows.length).toBeGreaterThan(0)
    for (const f of workflows) {
      const text = read(f)
      expect(text, f).toMatch(/^permissions:/m)
      expect(text, f).not.toContain("pull_request_target")
      expect(text, f).not.toMatch(/\$\{\{\s*github\.(event\.|head_ref)/)
    }
  })

  it("toda action de terceiros é fixada pelo hash do commit (tag pode ser reapontada por um atacante)", () => {
    const loose: string[] = []
    for (const f of workflows) for (const m of read(f).matchAll(/uses:\s*(\S+)/g)) if (!/@[0-9a-f]{40}$/.test(m[1])) loose.push(`${f}: ${m[1]}`)
    expect(loose).toEqual([])
  })

  it("o pacote não roda scripts de instalação próprios, e o pnpm espera 2 dias antes de aceitar versão nova", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts?: Record<string, string> }
    for (const hook of ["preinstall", "install", "postinstall", "prepare"]) expect(pkg.scripts?.[hook], hook).toBeUndefined()
    expect(read("pnpm-workspace.yaml")).toMatch(/^minimumReleaseAge:\s*\d{4,}/m)
  })

  it("o Dependabot espera alguns dias antes de propor versão recém-publicada", () => {
    expect((read(".github/dependabot.yml").match(/cooldown:/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })

  it("a CI confere o que vai para o navegador depois do build", () => {
    expect(read(".github/workflows/ci.yml")).toContain("node scripts/check-build-leaks.mjs")
  })
})

describe("canal para quem acha uma falha", () => {
  const txt = read("public/.well-known/security.txt")

  it("security.txt tem contato, validade e endereço canônico", () => {
    expect(txt).toMatch(/^Contact: \S+/m)
    expect(txt).toMatch(/^Canonical: https:\/\/ellowin\.com\.br\/\.well-known\/security\.txt$/m)
    expect(txt).toMatch(/^Expires: \d{4}-\d{2}-\d{2}T/m)
  })

  it("a validade do security.txt não pode vencer em silêncio: precisa ter pelo menos 60 dias pela frente (renove o arquivo)", () => {
    const expires = new Date(/^Expires: (\S+)/m.exec(txt)![1]).getTime()
    expect(expires - Date.now()).toBeGreaterThan(60 * 24 * 60 * 60 * 1000)
  })
})
