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
export async function seedLoadtest(client, { sellers = 20, products = 300 } = {}) {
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
    await client.query("COMMIT")
    return { sellers, products, variants }
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  }
}

async function cli() {
  const { values } = parseArgs({
    options: { "banco-descartavel": { type: "boolean", default: false }, vendedores: { type: "string", default: "20" }, anuncios: { type: "string", default: "300" } },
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
    const done = await seedLoadtest(client, { sellers: Number(values.vendedores), products: Number(values.anuncios) })
    console.log(`Semeado em ${new URL(url).host}: ${done.sellers} vendedores, ${done.products} anúncios, ${done.variants} itens.`)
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
