// Sobe o app inteiro NA SUA MÁQUINA para os agentes de carga/navegador: banco descartável + semente + proxy WebSocket para o driver
// da Neon + `next start` com o selo de teste. Mesmo molde do e2e/server.mjs. Precisa de `pnpm build` antes e de um Postgres
// descartável em PG_TEST_URL (o mesmo dos testes de concorrência; NUNCA o banco de produção).
//
//   $env:PG_TEST_URL = "postgresql://postgres:postgres@localhost:5432/postgres"
//   $env:LOADTEST_PASSWORD = "uma-senha-qualquer-de-12-ou-mais"
//   node loadtest/local.mjs --compradores 5            # fica rodando em http://localhost:3200
//   node loadtest/browser.mjs --alvo http://localhost:3200 --sessoes 5 --canal chrome

import { spawn } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import net from "node:net"
import path from "node:path"
import { parseArgs } from "node:util"
import pg from "pg"
import { WebSocketServer } from "ws"
import { seedLoadtest } from "./seed.mjs"

const { values } = parseArgs({
  options: {
    compradores: { type: "string", default: "5" },
    anuncios: { type: "string", default: "60" },
    porta: { type: "string", default: "3200" },
    "porta-proxy": { type: "string", default: "5455" },
  },
})
const PORT = Number(values.porta)
const WS_PORT = Number(values["porta-proxy"])
const DB = "ellowin_lt"

const adminUrl = process.env.PG_TEST_URL?.trim()
const password = process.env.LOADTEST_PASSWORD ?? ""
if (!adminUrl) throw new Error("PG_TEST_URL não definida: use um Postgres descartável, nunca o banco de produção.")
if (password.length < 12) throw new Error("Defina LOADTEST_PASSWORD com 12+ caracteres.")

const target = new URL(adminUrl)
if (!["localhost", "127.0.0.1", "::1"].includes(target.hostname)) throw new Error(`PG_TEST_URL aponta para ${target.hostname}: só Postgres local.`)
const pgPort = Number(target.port || 5432)

const admin = new pg.Client({ connectionString: adminUrl })
await admin.connect()
try {
  await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`)
  await admin.query(`CREATE DATABASE ${DB}`)
} finally {
  await admin.end()
}

const dbUrl = new URL(adminUrl)
dbUrl.pathname = `/${DB}`
const db = new pg.Client({ connectionString: dbUrl.toString(), options: "-c timezone=UTC" })
await db.connect()
try {
  const dir = path.resolve(process.cwd(), "drizzle")
  for (const file of readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort()) {
    for (const statement of readFileSync(path.join(dir, file), "utf8").split("--> statement-breakpoint")) {
      if (statement.trim()) await db.query(statement)
    }
  }
  const done = await seedLoadtest(db, { sellers: 20, products: Number(values.anuncios), buyers: Number(values.compradores), password })
  console.log(`Semeado: ${done.products} anúncios, ${done.buyers} compradores, ${done.accounts} contas que entram.`)
} finally {
  await db.end()
}

// O driver da Neon só fala WebSocket: este proxy repassa os bytes para o Postgres comum.
const wss = new WebSocketServer({ port: WS_PORT })
wss.on("connection", (ws) => {
  const socket = net.connect(pgPort, target.hostname)
  ws.on("message", (data) => socket.write(data))
  socket.on("data", (chunk) => ws.send(chunk))
  socket.on("close", () => ws.close())
  socket.on("error", () => ws.close())
  ws.on("close", () => socket.destroy())
  ws.on("error", () => socket.destroy())
})

const databaseUrl = new URL(dbUrl.toString())
databaseUrl.searchParams.set("sslmode", "disable")

// Variáveis do .env.local (produção!) que o Next carregaria sozinho: sobrescritas para nada real ser usado nem enviado.
const env = {
  ...process.env,
  DATABASE_URL: databaseUrl.toString(),
  DATABASE_URL_UNPOOLED: "",
  POSTGRES_URL: "",
  POSTGRES_URL_NON_POOLING: "",
  POSTGRES_PRISMA_URL: "",
  POSTGRES_URL_NO_SSL: "",
  RESEND_API_KEY: "",
  RESEND_API_KE_RESEND_API_KEY: "",
  BLOB_READ_WRITE_TOKEN: "",
  ELLOWIN_ADMIN_EMAIL: "",
  ELLOWIN_NOTIFY: "",
  CRON_SECRET: "",
  VERCEL_ENV: "development",
  VERCEL_URL: "",
  ELLOWIN_LOADTEST: "1",
  ELLOWIN_DB_WSPROXY: `localhost:${WS_PORT}/v1`,
  BETTER_AUTH_SECRET: "loadtest-local-secret-0123456789abcdefghijklmnopqrstuvwxyz",
  BETTER_AUTH_URL: `http://localhost:${PORT}`,
  DELIVERY_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
  NEXT_TELEMETRY_DISABLED: "1",
}
delete env.NEXT_PUBLIC_SENTRY_DSN
delete env.SENTRY_DSN

const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT)], { env, stdio: "inherit" })
const stop = () => {
  child.kill()
  wss.close()
  process.exit(0)
}
process.on("SIGTERM", stop)
process.on("SIGINT", stop)
child.on("exit", (code) => process.exit(code ?? 1))
