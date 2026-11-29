// Semeia um banco DESCARTÁVEL (um projeto/branch novo da Neon) com vendedores e anúncios sintéticos, para o teste de leitura
// medir páginas cheias e não vazias. Sem nenhum dado real, sem contas que entram (não há senha) e sem dinheiro.
//
//   $env:LOADTEST_DATABASE_URL = "postgresql://...(banco descartável)..."
//   node loadtest/seed.mjs --banco-descartavel
//
// Trava principal: só escreve se a tabela "user" estiver VAZIA. A produção nunca está, então apontar isto para ela por engano
// recusa antes de gravar qualquer linha. As migrações têm que estar aplicadas antes (pnpm db:migrate com a URL do banco novo).

import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import {
  ADMIN,
  BUYER_FUNDS_CENTS,
  DEPOSITOR,
  DISPUTE_PRICE_CENTS,
  FIRST_ORDER_ID,
  JOURNEY_PRICE_CENTS,
  LAST_UNIT_PRICE_CENTS,
  LAST_UNIT_SLUG,
  MAX_BROWSER_SESSIONS,
  MODERATORS,
  RACE_DISPUTE_SLUG,
  SELLER,
  WITHDRAWER,
  buyerEmail,
  buyerId,
  disputeSlug,
  journeySlug,
} from "./accounts.mjs"

const GAMES = ["valorant", "counter-strike-2", "free-fire", "roblox", "fortnite", "league-of-legends", "minecraft", "steam"]
// Só categorias que não exigem aprovação do vendedor.
const CATEGORIES = [
  { slug: "contas", label: "Conta", variants: ["Conta inicial", "Conta ranqueada", "Conta completa"] },
  { slug: "moedas", label: "Moeda", variants: ["1.000 unidades", "5.000 unidades", "20.000 unidades"] },
  { slug: "itens", label: "Item", variants: ["Item comum", "Item raro", "Pacote de itens"] },
  { slug: "boosting", label: "Boost", variants: ["Subida de 1 nível", "Subida de 3 níveis"] },
]

export class SeedRefused extends Error {}

/** `client.query(text, params)` no formato do `pg`. Devolve o que foi criado. */
export async function seedLoadtest(client, { sellers = 20, products = 300, buyers = 0, password = "" } = {}) {
  if (password && password.length < 12) throw new SeedRefused("RECUSADO: a senha das contas sintéticas precisa ter pelo menos 12 caracteres.")
  if (buyers > 0 && !password) throw new SeedRefused("RECUSADO: para criar compradores é preciso a senha (LOADTEST_PASSWORD).")
  if (buyers > MAX_BROWSER_SESSIONS) throw new SeedRefused(`RECUSADO: no máximo ${MAX_BROWSER_SESSIONS} compradores.`)

  const existing = await client.query(`SELECT count(*)::int AS n FROM "user"`)
  if (existing.rows[0].n > 0) {
    throw new SeedRefused(
      `RECUSADO: a tabela "user" tem ${existing.rows[0].n} linha(s). O semeador só roda num banco vazio e descartável (a produção nunca está vazia).`,
    )
  }

  await client.query("BEGIN")
  try {
    for (let i = 1; i <= sellers; i++) {
      const id = `lt-vendedor-${i}`
      await client.query(`INSERT INTO "user" ("id", "name", "email", "emailVerified", "displayName", "role") VALUES ($1, $2, $3, true, $4, 'user')`, [
        id,
        `Vendedor de carga ${i}`,
        `lt-${i}@loadtest.invalid`,
        `LojaCarga${i}`,
      ])
      await client.query(
        `INSERT INTO "profile" ("userId", "fullName", "cpf", "phone", "birthDate", "phoneVerified") VALUES ($1, $2, $3, $4, '1990-01-01', true)`,
        [id, `Vendedor de carga ${i}`, String(90_000_000_000 + i), String(11_900_000_000 + i)],
      )
      await client.query(
        `INSERT INTO "seller_application" ("userId", "storeName", "storeSlug", "category", "description", "documentType", "documentNumber", "pixKeyType", "pixKey", "acceptedTerms", "currentStep", "status")
         VALUES ($1, $2, $3, 'contas', 'Loja sintética do teste de carga.', 'cpf', $4, 'cpf', $4, true, 5, 'aprovado')`,
        [id, `Loja de carga ${i}`, `loja-carga-${i}`, String(90_000_000_000 + i)],
      )
    }

    let variants = 0
    for (let n = 1; n <= products; n++) {
      const seller = `lt-vendedor-${1 + (n % sellers)}`
      const category = CATEGORIES[n % CATEGORIES.length]
      const game = GAMES[n % GAMES.length]
      const created = await client.query(
        `INSERT INTO "product" ("sellerId", "slug", "title", "categorySlug", "game", "description", "deliveryType", "deliveryTime", "status")
         VALUES ($1, $2, $3, $4, $5, $6, 'manual', 'Até 24 horas', 'ativo') RETURNING "id"`,
        [seller, `carga-${n}`, `${category.label} ${game} de carga ${n}`, category.slug, game, `Anúncio sintético ${n} do teste de carga. Texto longo o bastante para a página ter corpo.`],
      )
      const productId = created.rows[0].id
      const count = 1 + (n % category.variants.length)
      for (let v = 0; v < count; v++) {
        const price = 500 + ((n * 7919 + v * 104_729) % 299_500) // R$ 5,00 a R$ 3.000,00
        await client.query(`INSERT INTO "product_variant" ("productId", "label", "priceCents", "stock") VALUES ($1, $2, $3, $4)`, [
          productId,
          category.variants[v],
          price,
          1 + ((n + v) % 9),
        ])
        variants++
      }
    }
    // Contas que entram (só para o agente de navegador): comprador com saldo, vendedor e admin com a MESMA senha, que vem de fora.
    let accounts = 0
    if (password) {
      const { hashPassword } = await import("better-auth/crypto")
      const hash = await hashPassword(password)

      const addAccount = async (id) => {
        await client.query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password") VALUES ($1, $2, 'credential', $2, $3)`, [`acc-${id}`, id, hash])
        accounts++
      }
      const addPerson = async ({ id, email, name, displayName, role = "user", cpf, phone }) => {
        await client.query(`INSERT INTO "user" ("id", "name", "email", "emailVerified", "displayName", "role") VALUES ($1, $2, $3, true, $4, $5)`, [id, name, email, displayName, role])
        await client.query(`INSERT INTO "profile" ("userId", "fullName", "cpf", "phone", "birthDate", "phoneVerified") VALUES ($1, $2, $3, $4, '1990-01-01', true)`, [id, name, cpf, phone])
        await addAccount(id)
      }

      // O vendedor das jornadas (o mesmo semeado acima) passa a poder entrar.
      await addAccount(SELLER.id)
      await addPerson({ ...ADMIN, name: "Admin de carga", displayName: "AdminCarga", role: "admin", cpf: "90000000900", phone: "11900000900" })

      for (let b = 1; b <= buyers; b++) {
        const id = buyerId(b)
        await addPerson({ id, email: buyerEmail(b), name: `Comprador de carga ${b}`, displayName: `CompradorCarga${b}`, cpf: String(91_000_000_000 + b), phone: String(11_910_000_000 + b) })
        await client.query(`INSERT INTO "wallet" ("userId", "availableCents") VALUES ($1, $2)`, [id, BUYER_FUNDS_CENTS])
        await client.query(
          `INSERT INTO "wallet_transaction" ("userId", "kind", "amountCents", "balanceAfterCents", "description") VALUES ($1, 'deposito', $2, $2, 'Depósito sintético do teste de carga')`,
          [id, BUYER_FUNDS_CENTS],
        )
      }

      // Anúncios das jornadas (um por comprador) e o de UMA unidade para a corrida. Conta de entrega manual, do vendedor das jornadas.
      const addListing = async (slug, title, stock, priceCents) => {
        const created = await client.query(
          `INSERT INTO "product" ("sellerId", "slug", "title", "categorySlug", "game", "description", "deliveryType", "deliveryTime", "accountOrigin", "status")
           VALUES ($1, $2, $3, 'contas', 'valorant', 'Anúncio sintético para a jornada do agente de navegador.', 'manual', 'Até 24 horas', 'criador_sem_recuperacao', 'ativo') RETURNING "id"`,
          [SELLER.id, slug, title],
        )
        await client.query(`INSERT INTO "product_variant" ("productId", "label", "priceCents", "stock") VALUES ($1, 'Conta de carga', $2, $3)`, [created.rows[0].id, priceCents, stock])
      }
      for (let j = 1; j <= buyers; j++) await addListing(journeySlug(j), `Conta de jornada ${j}`, 5, JOURNEY_PRICE_CENTS)
      await addListing(LAST_UNIT_SLUG, "Conta da última unidade", 1, LAST_UNIT_PRICE_CENTS)

      // Disputa e saque: um anúncio de disputa por comprador, um para a decisão simultânea, moderadores, sacador e depositante.
      for (let j = 1; j <= buyers; j++) await addListing(disputeSlug(j), `Conta de disputa ${j}`, 3, DISPUTE_PRICE_CENTS)
      await addListing(RACE_DISPUTE_SLUG, "Conta da disputa simultânea", 3, DISPUTE_PRICE_CENTS)

      for (const [k, mod] of MODERATORS.entries()) {
        await addPerson({ ...mod, name: `Moderador de carga ${k + 1}`, displayName: `ModCarga${k + 1}`, role: "moderator", cpf: String(92_100_000_000 + k), phone: String(11_920_000_000 + k) })
      }

      const funded = async ({ id, email, fundsCents }, name, displayName, n) => {
        await addPerson({ id, email, name, displayName, cpf: String(92_200_000_000 + n), phone: String(11_930_000_000 + n) })
        await client.query(`INSERT INTO "wallet" ("userId", "availableCents") VALUES ($1, $2)`, [id, fundsCents])
        await client.query(
          `INSERT INTO "wallet_transaction" ("userId", "kind", "amountCents", "balanceAfterCents", "description") VALUES ($1, 'deposito', $2, $2, 'Depósito sintético do teste de carga')`,
          [id, fundsCents],
        )
      }
      await funded(WITHDRAWER, "Sacador de carga", "SacadorCarga", 1)
      await client.query(
        `INSERT INTO "seller_application" ("userId", "storeName", "storeSlug", "category", "description", "documentType", "documentNumber", "pixKeyType", "pixKey", "acceptedTerms", "currentStep", "status")
         VALUES ($1, 'Loja do sacador', 'loja-sacador', 'contas', 'Loja sintética do teste de saque.', 'cpf', '92200000001', 'cpf', '92200000001', true, 5, 'aprovado')`,
        [WITHDRAWER.id],
      )
      await funded(DEPOSITOR, "Depositante de carga", "DepositanteCarga", 2)

      // Pedidos reais nunca recebem os números 1–5 (a conferência da carteira os trata como semente antiga de demonstração).
      await client.query(`SELECT setval(pg_get_serial_sequence('"order"', 'id'), $1)`, [FIRST_ORDER_ID])
    }

    await client.query("COMMIT")
    return { sellers, products, variants, accounts, buyers: password ? buyers : 0 }
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  }
}

async function cli() {
  const { values } = parseArgs({
    options: {
      "banco-descartavel": { type: "boolean", default: false },
      vendedores: { type: "string", default: "20" },
      anuncios: { type: "string", default: "300" },
      // Para o agente de navegador: contas que entram. A senha vem de LOADTEST_PASSWORD (nunca de argumento nem de arquivo do repositório).
      compradores: { type: "string", default: "0" },
    },
  })
  const url = process.env.LOADTEST_DATABASE_URL?.trim()
  if (!url) {
    console.error("Defina LOADTEST_DATABASE_URL com a URL do banco descartável (não é a DATABASE_URL do .env.local).")
    return 2
  }
  if (!values["banco-descartavel"]) {
    console.error(`Confirme com --banco-descartavel que ${new URL(url).host} é um banco novo, só para teste.`)
    return 2
  }

  const { default: pg } = await import("pg")
  const client = new pg.Client({ connectionString: url, options: "-c timezone=UTC" })
  await client.connect()
  try {
    const done = await seedLoadtest(client, {
      sellers: Number(values.vendedores),
      products: Number(values.anuncios),
      buyers: Number(values.compradores),
      password: process.env.LOADTEST_PASSWORD ?? "",
    })
    console.log(`Semeado em ${new URL(url).host}: ${done.sellers} vendedores, ${done.products} anúncios, ${done.variants} itens, ${done.buyers} compradores com saldo, ${done.accounts} contas que entram.`)
    return 0
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return error instanceof SeedRefused ? 2 : 1
  } finally {
    await client.end()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli().then((code) => process.exit(code))
}
