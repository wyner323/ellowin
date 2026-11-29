#!/usr/bin/env node
/**
 * Barreira contra vazamento no que vai para o NAVEGADOR: depois de `pnpm build`, olha tudo que o site serve publicamente
 * (`.next/static` e `public/`) e FALHA se achar
 *   - mapa de código (`*.map`): entregaria o fonte original legível;
 *   - nome de variável de segredo (DATABASE_URL, BETTER_AUTH_SECRET, DELIVERY_ENCRYPTION_KEY...) ou o que parece um segredo
 *     (string de conexão com senha, chave privada, token de provedor): significa que código de servidor entrou num bundle de cliente;
 *   - `sourceMappingURL` apontando para um mapa.
 * Rodar: `node scripts/check-build-leaks.mjs` (a CI roda logo depois do build). Sai com código 1 se achar algo.
 */
import fs from "node:fs"
import path from "node:path"

const ROOT = process.cwd()
const TARGETS = [path.join(ROOT, ".next", "static"), path.join(ROOT, "public")]

/** Nomes de variáveis que só o servidor conhece: aparecer num arquivo público é vazamento de código de servidor. */
const SECRET_NAMES = [
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
  "DELIVERY_ENCRYPTION_KEY",
  "CRON_SECRET",
  "RESEND_API_KEY",
  "BLOB_READ_WRITE_TOKEN",
  "GOOGLE_CLIENT_SECRET",
  "SENTRY_AUTH_TOKEN",
  "ELLOWIN_ADMIN_EMAIL",
]

/** Formatos de segredo reais (os mesmos do guarda de código-fonte em `lib/security-guard.test.ts`). */
const SECRET_SHAPES = [
  ["string de conexão com senha", /postgres(?:ql)?:\/\/[^\s:'"@/]+:[^\s'"@/]{3,}@[^\s'"]+/],
  ["chave privada", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["token do Vercel Blob", /vercel_blob_rw_[A-Za-z0-9_]{10,}/],
  ["segredo OAuth do Google", /GOCSPX-[A-Za-z0-9_-]{10,}/],
  ["chave da Resend", /\bre_[A-Za-z0-9]{20,}\b/],
  ["chave de acesso AWS", /\bAKIA[0-9A-Z]{16}\b/],
]

function* walk(dir) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) yield* walk(full)
    else yield full
  }
}

const TEXT = /\.(js|mjs|cjs|css|html|json|txt|xml|svg|map)$/i
const problems = []
let scanned = 0

for (const target of TARGETS) {
  for (const file of walk(target)) {
    const rel = path.relative(ROOT, file).replaceAll("\\", "/")
    if (file.endsWith(".map")) problems.push(`${rel}: mapa de código publicado (entrega o fonte original)`)
    if (!TEXT.test(file)) continue
    scanned++
    const text = fs.readFileSync(file, "utf8")
    if (/\/\/# sourceMappingURL=/.test(text)) problems.push(`${rel}: aponta para um mapa de código (sourceMappingURL)`)
    // O cliente do Better Auth (biblioteca) traz um leitor de ambiente com o NOME da variável, sem valor nenhum (no navegador não
    // existe `process.env`): esse trecho exato é conhecido e inofensivo. Qualquer outra menção continua sendo alarme.
    const scrubbed = text.replace(/get (BETTER_AUTH_SECRET|AUTH_SECRET)\(\)\{return \w+\("\1"\)\}/g, "")
    for (const name of SECRET_NAMES) {
      if (scrubbed.includes(name)) problems.push(`${rel}: contém o nome da variável de servidor ${name} (código de servidor num arquivo público?)`)
    }
    // O mais grave: o VALOR de um segredo do ambiente do build dentro de um arquivo público.
    for (const [name, value] of Object.entries(process.env)) {
      if (SECRET_NAMES.includes(name) && value && value.length >= 8 && text.includes(value)) problems.push(`${rel}: contém o VALOR de ${name}`)
    }
    for (const [label, re] of SECRET_SHAPES) {
      if (re.test(text)) problems.push(`${rel}: parece conter ${label}`)
    }
  }
}

if (problems.length > 0) {
  console.error(`\nVAZAMENTO NO QUE VAI PARA O NAVEGADOR (${problems.length}):`)
  for (const p of problems) console.error(`  - ${p}`)
  console.error("\nCorrija antes de publicar. Código de servidor (banco, segredos) nunca pode entrar num componente de cliente.")
  process.exit(1)
}
console.log(`Conferência do que vai para o navegador: ${scanned} arquivos olhados, nenhum mapa de código e nenhum segredo.`)
