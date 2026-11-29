import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"

/**
 * CSP com nonce por requisição. O nonce vai no header de resposta e também
 * num header interno (`x-nonce`) que o layout lê via `headers()` para marcar
 * os <script> que a própria aplicação renderiza — os que o Next injeta para
 * hidratação já reconhecem esse nonce automaticamente.
 */
/**
 * Uma server action chega como POST com o cabeçalho `Next-Action`. O Next confere a origem, mas deixa passar (com aviso) quem NÃO
 * manda `Origin`; aqui a regra é mais dura: ação sem origem do próprio site é recusada. Navegador sempre manda `Origin` num POST,
 * então quem não manda não é uma página nossa. `Sec-Fetch-Site: same-origin` cobre o raro cliente que omite `Origin`.
 */
export function isForeignServerAction(request: Pick<NextRequest, "method" | "headers">): boolean {
  if (request.method !== "POST" || !request.headers.has("next-action")) return false
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host")
  const origin = request.headers.get("origin")
  if (!origin) return request.headers.get("sec-fetch-site") !== "same-origin"
  try {
    return new URL(origin).host !== host
  } catch {
    return true
  }
}

/** Nome do cabeçalho com que um deploy preparado para teste de carga se anuncia (ver loadtest/guard.mjs, que o exige). */
export const LOADTEST_HEADER = "x-ellowin-loadtest"

/**
 * Só um deploy preparado DE PROPÓSITO para teste de carga anuncia que o aceita: `ELLOWIN_LOADTEST=1` (variável do escopo Preview,
 * junto com o banco descartável) E ambiente que não seja a produção. A produção nunca anuncia: mesmo com a variável posta por
 * engano, `VERCEL_ENV=production` apaga o sinal. O corredor de carga (loadtest/) recusa qualquer alvo sem este cabeçalho.
 */
export function loadTestReady(env: Record<string, string | undefined> = process.env): boolean {
  return env.ELLOWIN_LOADTEST === "1" && env.VERCEL_ENV !== "production"
}

export function proxy(request: NextRequest) {
  // Mapas de código nunca são servidos (defesa extra além de não gerá-los).
  if (request.nextUrl.pathname.endsWith(".map")) return new NextResponse(null, { status: 404 })
  if (isForeignServerAction(request)) return new NextResponse("Origem não permitida.", { status: 403 })

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64")
  // O Fast Refresh do Next em dev usa eval() para os módulos — sem isso o
  // hot reload quebra. Em produção o build não depende de eval.
  const devScript = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""

  // ELLOWIN_BLOB_HOST (host exato da loja de Blob do app) fecha o curinga; sem ela, qualquer loja de Blob.
  const blobHost = process.env.ELLOWIN_BLOB_HOST?.trim() || "*.public.blob.vercel-storage.com"

  const csp = `
    default-src 'self';
    script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${devScript};
    style-src 'self' 'unsafe-inline';
    img-src 'self' blob: data: https://${blobHost};
    font-src 'self' data:;
    connect-src 'self';
    object-src 'none';
    base-uri 'self';
    form-action 'self';
    frame-ancestors 'none';
    upgrade-insecure-requests;
  `
    .replace(/\s{2,}/g, " ")
    .trim()

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set("x-nonce", nonce)
  requestHeaders.set("Content-Security-Policy", csp)

  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set("Content-Security-Policy", csp)
  if (loadTestReady()) response.headers.set(LOADTEST_HEADER, "ready")
  return response
}

export const config = {
  matcher: [
    /*
     * Aplica a todas as rotas, exceto assets estáticos do Next e arquivos
     * públicos com extensão (imagens, ícones etc.) — CSP não se aplica a eles.
     */
    "/((?!_next/static|_next/image|.*\\.(?:png|jpg|jpeg|svg|webp|avif|ico|txt|xml)$).*)",
  ],
}
