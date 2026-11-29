import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createTestDb, type TestDb } from "@/lib/test-db"
import { htmlToText, renderHtml } from "@/lib/test-render"
import { formatCents } from "@/lib/money"

/**
 * As telas públicas (home, anúncio, loja, busca, categoria, jogo) renderizadas de
 * verdade contra um Postgres em memória. O que se confere: monta sem erro, mostra
 * o que o banco tem (e só o que deve aparecer), nunca o nome legal, e não deixa
 * texto de vendedor escapar para dentro do HTML.
 */

const holder = vi.hoisted(() => ({
  db: null as unknown as TestDb["db"],
  pool: null as unknown as TestDb["pool"],
  userId: null as string | null,
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
  afterTasks: [] as (() => unknown)[],
}))

vi.mock("@/lib/db", () => ({
  get db() {
    return holder.db
  },
  pool: {
    query: (text: string, params?: unknown[]) => holder.pool.query(text, params),
    connect: () => holder.pool.connect(),
  },
}))
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: async () => (holder.userId ? { user: { id: holder.userId } } : null) } },
}))
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-nonce": "nonce-de-teste", "user-agent": holder.userAgent }),
  cookies: async () => ({ get: () => undefined }),
}))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND")
  },
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`)
  },
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next/server", () => ({ after: (fn: () => unknown) => holder.afterTasks.push(fn) }))
vi.mock("@/components/site-header", () => ({ SiteHeader: () => null }))
vi.mock("@/components/site-footer", () => ({ SiteFooter: () => null }))

import HomePage from "@/app/page"
import ProductPage, { generateMetadata as productMetadata } from "@/app/produtos/[slug]/page"
import LojaPage from "@/app/loja/[slug]/page"
import BuscaPage, { metadata as buscaMetadata } from "@/app/busca/page"
import CatalogPage from "@/app/catalogo/[slug]/page"
import JogoPage, { generateMetadata as jogoMetadata } from "@/app/jogos/[slug]/page"
import sitemap from "@/app/sitemap"
import JogosPage from "@/app/jogos/page"

let t: TestDb

beforeAll(async () => {
  t = await createTestDb()
  holder.db = t.db
  holder.pool = t.pool
}, 60_000)

afterAll(async () => {
  await t.close()
})

let n = 0

beforeEach(async () => {
  holder.userId = null
  holder.afterTasks = []
  await t.query(
    `TRUNCATE "product_question", "review", "dispute", "order", "product_image", "product_variant", "product", "report", "wallet", "seller_application", "profile", "user" RESTART IDENTITY CASCADE`,
  )
  await t.query(`INSERT INTO "user" ("id", "name", "email", "displayName") VALUES ('ana', 'Ana Maria da Silva', 'ana@teste.dev', 'AnaGames')`)
  await t.query(`INSERT INTO "user" ("id", "name", "email", "displayName") VALUES ('comprador', 'Carlos Pereira Lima', 'carlos@teste.dev', 'CarlosPlay')`)
  await t.query(`INSERT INTO "seller_application" ("userId", "storeName", "storeSlug", "level", "status") VALUES ('ana', 'Loja da Ana', 'loja-da-ana', 4, 'aprovado')`)
})

async function addListing(
  opts: {
    slug?: string
    title?: string
    category?: string
    game?: string | null
    status?: string
    description?: string
    price?: number
    stock?: number
    attributes?: Record<string, string>
    seller?: string
  } = {},
) {
  n++
  const p = await t.query(
    `INSERT INTO "product" ("sellerId", "slug", "title", "categorySlug", "game", "status", "description", "attributes", "createdAt")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, '2026-01-01 10:00:00'::timestamp + make_interval(mins => ${n})) RETURNING "id"`,
    [
      opts.seller ?? "ana",
      opts.slug ?? `anuncio-${n}`,
      opts.title ?? `Anúncio ${n}`,
      opts.category ?? "contas",
      opts.game === undefined ? "Valorant" : opts.game,
      opts.status ?? "ativo",
      opts.description ?? "Descrição do anúncio",
      JSON.stringify(opts.attributes ?? {}),
    ],
  )
  const id = p.rows[0].id as number
  await t.query(`INSERT INTO "product_variant" ("productId", "label", "priceCents", "stock") VALUES ($1, 'Conta A', $2, $3)`, [id, opts.price ?? 25_000, opts.stock ?? 2])
  return id
}

const page = async (node: Promise<React.ReactNode> | React.ReactNode) => renderHtml(await node)
const text = async (node: Promise<React.ReactNode> | React.ReactNode) => htmlToText(await page(node))
const params = <T,>(p: T) => ({ params: Promise.resolve(p) })

/* ---------------------------------------------------------------------------
 * Home
 * ------------------------------------------------------------------------ */

describe("home", () => {
  it("sem nenhum anúncio ainda monta, sem inventar números nem valores quebrados", async () => {
    const html = await page(HomePage())
    expect(html).toContain('id="conteudo"')
    expect(html).not.toContain("NaN")
    expect(html).not.toContain("undefined")
    expect(html).not.toContain("null")
    expect(htmlToText(html)).toContain("Anúncios em destaque")
  })

  it("declara a organização e a caixa de busca do site em dados estruturados", async () => {
    const html = await page(HomePage())
    expect(html).toContain("application/ld+json")
    expect(html).toContain("SearchAction")
    expect(html).toContain("busca?q={search_term_string}")
  })

  it("com anúncios reais mostra título, preço 'a partir de' e o jogo na faixa", async () => {
    await addListing({ title: "Conta Valorant Imortal", price: 25_000 })
    await addListing({ title: "Gift Card Steam", category: "gift-cards", game: "Steam", price: 9_000 })
    const txt = await text(HomePage())
    expect(txt).toContain("Conta Valorant Imortal")
    expect(txt).toContain("R$ 250,00")
    expect(txt).toContain("a partir de R$ 90,00")
    expect(txt).toContain("Jogos com anúncios")
    expect(txt).toContain("Valorant")
    expect(txt).toContain("Steam")
  })

  it("coração de favoritos no card: visitante vai ao login (volta ao anúncio), comprador vê o estado, dono não vê, demonstração não tem", async () => {
    await addListing({ slug: "card-coracao", title: "Conta com coração" })
    const id = (await t.query(`SELECT "id" FROM "product" WHERE "slug" = 'card-coracao'`)).rows[0].id as number

    const anon = await page(HomePage())
    expect(anon).toContain('aria-label="Entrar para guardar nos favoritos: Conta com coração"')
    expect(anon).toContain('href="/entrar?next=%2Fprodutos%2Fcard-coracao"')

    holder.userId = "comprador"
    const buyer = await page(HomePage())
    expect(buyer).toContain('aria-label="Guardar nos favoritos: Conta com coração"')
    expect(buyer).toContain('aria-pressed="false"')

    await t.query(`INSERT INTO "favorite" ("userId", "productId", "baselineCents") VALUES ('comprador', $1, 1000)`, [id])
    const saved = await page(HomePage())
    expect(saved).toContain('aria-label="Remover dos favoritos: Conta com coração"')
    expect(saved).toContain('aria-pressed="true"')

    holder.userId = "ana" // o dono do anúncio
    expect(await page(HomePage())).not.toContain("favoritos: Conta com coração")

    // o coração fica FORA do link do card (botão dentro de link não é HTML válido)
    expect(saved).not.toMatch(/<a [^>]*href="\/produtos\/card-coracao"[^>]*>(?:(?!<\/a>)[\s\S])*<button/)
  })

  it("anúncio pausado ou esgotado não aparece na home", async () => {
    await addListing({ title: "Pausado Secreto", status: "pausado" })
    await addListing({ title: "Esgotado Secreto", stock: 0 })
    const txt = await text(HomePage())
    expect(txt).not.toContain("Pausado Secreto")
    expect(txt).not.toContain("Esgotado Secreto")
  })

  it("nunca mostra nome legal do vendedor", async () => {
    await addListing({ title: "Conta qualquer" })
    expect(await text(HomePage())).not.toContain("Ana Maria da Silva")
  })
})

/* ---------------------------------------------------------------------------
 * Página do anúncio
 * ------------------------------------------------------------------------ */

describe("página do anúncio", () => {
  it("mostra título, itens com preço, vendedor (loja), atributos do jogo e descrição", async () => {
    await addListing({ slug: "conta-valorant", title: "Conta Valorant Imortal", description: "Conta completa com skins", attributes: { regiao: "br", rank: "imortal" } })
    const html = await page(ProductPage(params({ slug: "conta-valorant" })))
    const txt = htmlToText(html)
    expect(html).toContain('id="conteudo"')
    expect(txt).toContain("Conta Valorant Imortal")
    expect(txt).toContain("Conta A")
    expect(txt).toContain("R$ 250,00")
    expect(txt).toContain("Loja da Ana")
    expect(txt).toContain("Imortal")
    expect(txt).toContain("Brasil")
    expect(txt).toContain("Conta completa com skins")
    expect(txt).not.toContain("Ana Maria da Silva")
    expect(html).toContain('href="/loja/loja-da-ana"')
  })

  it("slug inexistente cai no 404", async () => {
    await expect(ProductPage(params({ slug: "nao-existe" }))).rejects.toThrow("NEXT_NOT_FOUND")
  })

  it("dados estruturados: JSON válido (dado, não script: sem nonce) e texto do vendedor não fecha o <script>", async () => {
    await addListing({ slug: "malicioso", title: "</script><script>alert(1)</script>", description: "</script><img src=x onerror=alert(1)>" })
    const html = await page(ProductPage(params({ slug: "malicioso" })))
    const m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)
    expect(m).not.toBeNull()
    const data = JSON.parse(m![1])
    expect(data["@type"]).toBe("Product")
    expect(data.name).toBe("</script><script>alert(1)</script>")
    expect(m![1]).not.toContain("</script")
    expect(html).not.toContain("<script>alert(1)")
    expect(html).not.toContain("<img src=x")
  })

  it("abrir um anúncio ativo conta uma visualização (depois da resposta); dono, robô e anúncio pausado não contam", async () => {
    const id = await addListing({ slug: "visto" })
    const visitas = async () => {
      const { rows } = await t.query(`SELECT coalesce(sum("views"), 0)::int AS n FROM "product_view_daily" WHERE "productId" = $1`, [id])
      return rows[0].n as number
    }
    const rodar = async () => {
      for (const fn of holder.afterTasks.splice(0)) await fn()
    }

    await page(ProductPage(params({ slug: "visto" })))
    await rodar()
    expect(await visitas()).toBe(1)

    holder.userId = "ana" // o dono olhando o próprio anúncio
    await page(ProductPage(params({ slug: "visto" })))
    await rodar()
    expect(await visitas()).toBe(1)

    holder.userId = null
    holder.userAgent = "Googlebot/2.1 (+http://www.google.com/bot.html)"
    await page(ProductPage(params({ slug: "visto" })))
    await rodar()
    expect(await visitas()).toBe(1)
    holder.userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"

    await t.query(`UPDATE "product" SET "status" = 'pausado' WHERE "id" = $1`, [id])
    await page(ProductPage(params({ slug: "visto" })))
    await rodar()
    expect(await visitas()).toBe(1)
  })

  it("anúncio pausado avisa e não oferece compra; fora do índice dos buscadores", async () => {
    await addListing({ slug: "pausado", status: "pausado" })
    const txt = await text(ProductPage(params({ slug: "pausado" })))
    expect(txt).toContain("Anúncio pausado")
    expect(txt).toContain("pausado pelo vendedor e não aceita compras")
    const meta = await productMetadata(params({ slug: "pausado" }))
    expect(meta.robots).toEqual({ index: false, follow: true })
  })

  it("anúncio ativo leva dados estruturados de produto (uma oferta por variante) e a trilha de navegação", async () => {
    await addListing({ slug: "estruturado", title: "Conta Estruturada", game: "Valorant", price: 12_000 })
    const html = await page(ProductPage(params({ slug: "estruturado" })))
    expect(html).toContain('"@type":"Product"')
    expect(html).toContain('"@type":"AggregateOffer"')
    expect(html).toContain('"@type":"Offer"')
    expect(html).toContain('"@type":"BreadcrumbList"')
    expect(html).toContain("https://ellowin.com.br/jogos/valorant")
  })

  it("anúncio ativo é indexável (sem robots) e tem canônico", async () => {
    await addListing({ slug: "ativo", title: "Conta Ativa" })
    const meta = await productMetadata(params({ slug: "ativo" }))
    expect(meta.robots).toBeUndefined()
    expect(meta.alternates).toEqual({ canonical: "/produtos/ativo" })
    expect(meta.title).toBe(`Conta Ativa por ${formatCents(25_000)} | Ellowin`)
  })

  it("avaliações e perguntas aparecem com nomes públicos", async () => {
    const id = await addListing({ slug: "com-reputacao" })
    const v = await t.query(`SELECT "id" FROM "product_variant" WHERE "productId" = $1`, [id])
    const o = await t.query(
      `INSERT INTO "order" ("buyerId", "sellerId", "productId", "variantId", "productTitle", "variantLabel", "amountCents", "status") VALUES ('comprador', 'ana', $1, $2, 'x', 'y', 1000, 'concluido') RETURNING "id"`,
      [id, v.rows[0].id],
    )
    await t.query(`INSERT INTO "review" ("orderId", "productId", "sellerId", "buyerId", "rating", "comment") VALUES ($1, $2, 'ana', 'comprador', 5, 'Entrega rápida e tudo certo')`, [o.rows[0].id, id])
    await t.query(`UPDATE "product" SET "ratingSum" = 5, "ratingCount" = 1 WHERE "id" = $1`, [id])
    await t.query(`INSERT INTO "product_question" ("productId", "askerId", "question", "answer", "answeredAt") VALUES ($1, 'comprador', 'Tem garantia de rank?', 'Tem sim', now())`, [id])
    const txt = await text(ProductPage(params({ slug: "com-reputacao" })))
    expect(txt).toContain("Entrega rápida e tudo certo")
    expect(txt).toContain("CarlosPlay")
    expect(txt).toContain("Tem garantia de rank?")
    expect(txt).toContain("Tem sim")
    expect(txt).not.toContain("Carlos Pereira Lima")
  })

  it("caixa de compra: faixa de entrega, atributos ao lado do preço e o cartão do vendedor na mesma coluna", async () => {
    await addListing({ slug: "caixa-conta", attributes: { rank: "imortal" } })
    await t.query(`UPDATE "product" SET "deliveryType" = 'automatica', "deliveryTime" = 'Imediata (entrega automática)' WHERE "slug" = 'caixa-conta'`)
    const html = await page(ProductPage(params({ slug: "caixa-conta" })))
    const txt = htmlToText(html)
    expect(txt).toContain("Entrega automática: os dados chegam no pedido")
    expect(txt).toContain("Escolha o item") // conta: lista, não pacotes
    expect(html).toContain('aria-label="Detalhes do anúncio"')
    expect(html).toContain('aria-label="Vendedor"')
    expect(txt).toContain("Ver loja")
    expect(txt).toContain("Vendedor novo") // sem avaliação e sem venda concluída: sem selo nem percentual inventado
  })

  it("pacotes: 'Mais vendido' só com 3+ vendas concluídas e sem empate; o ícone da categoria aparece", async () => {
    const id = await addListing({ slug: "pacotes-vendidos", category: "moedas", game: "Roblox" })
    await t.query(`INSERT INTO "product_variant" ("productId", "label", "priceCents", "stock") VALUES ($1, '1.000 Robux', 4500, 9)`, [id])
    const variants = (await t.query(`SELECT "id", "label" FROM "product_variant" WHERE "productId" = $1 ORDER BY "id"`, [id])).rows as { id: number; label: string }[]
    const sell = async (variantId: number, times: number) => {
      for (let i = 0; i < times; i++) {
        await t.query(
          `INSERT INTO "order" ("buyerId", "sellerId", "productId", "variantId", "productTitle", "variantLabel", "amountCents", "status") VALUES ('comprador', 'ana', $1, $2, 'x', 'y', 1000, 'concluido')`,
          [id, variantId],
        )
      }
    }
    await sell(variants[1].id, 2)
    expect(htmlToText(await page(ProductPage(params({ slug: "pacotes-vendidos" }))))).not.toContain("Mais vendido") // 2 vendas: pouco

    await sell(variants[1].id, 1)
    const txt = htmlToText(await page(ProductPage(params({ slug: "pacotes-vendidos" }))))
    expect(txt).toContain("Mais vendido")
    expect(txt.match(/Mais vendido/g)).toHaveLength(1)

    await sell(variants[0].id, 3) // empate em 3 x 3: ninguém é o mais vendido
    expect(htmlToText(await page(ProductPage(params({ slug: "pacotes-vendidos" }))))).not.toContain("Mais vendido")
  })

  it("moedas: os itens viram pacotes lado a lado, e a entrega manual mostra o prazo do anúncio", async () => {
    const id = await addListing({ slug: "caixa-moedas", category: "moedas", game: "Roblox" })
    await t.query(`INSERT INTO "product_variant" ("productId", "label", "priceCents", "stock") VALUES ($1, '1.000 Robux', 4500, 3)`, [id])
    const html = await page(ProductPage(params({ slug: "caixa-moedas" })))
    const txt = htmlToText(html)
    expect(txt).toContain("Escolha o pacote")
    expect(html).toContain("grid grid-cols-2 gap-2")
    expect(txt).toContain("1.000 Robux")
    expect(txt).toContain("Entrega:")
    expect(txt).not.toContain("Entrega automática: os dados chegam no pedido")
  })

  it("a resposta do vendedor aparece abaixo da avaliação, como texto (nada de HTML do vendedor na página)", async () => {
    const id = await addListing({ slug: "com-resposta" })
    const v = await t.query(`SELECT "id" FROM "product_variant" WHERE "productId" = $1`, [id])
    const o = await t.query(
      `INSERT INTO "order" ("buyerId", "sellerId", "productId", "variantId", "productTitle", "variantLabel", "amountCents", "status") VALUES ('comprador', 'ana', $1, $2, 'x', 'y', 1000, 'concluido') RETURNING "id"`,
      [id, v.rows[0].id],
    )
    const r = await t.query(`INSERT INTO "review" ("orderId", "productId", "sellerId", "buyerId", "rating", "comment") VALUES ($1, $2, 'ana', 'comprador', 4, 'Chegou certinho') RETURNING "id"`, [o.rows[0].id, id])
    await t.query(`INSERT INTO "review_reply" ("reviewId", "sellerId", "body") VALUES ($1, 'ana', $2)`, [r.rows[0].id, `Obrigado! <img src=x onerror=alert(1)> até a próxima`])
    const html = await renderHtml(await ProductPage(params({ slug: "com-resposta" })))
    const txt = htmlToText(html)
    expect(txt).toContain("Resposta do vendedor")
    expect(txt).toContain("Obrigado!")
    expect(html).not.toContain("<img src=x")
    expect(html).toContain("&lt;img src=x")
  })

  it("favoritar: visitante vê o link para entrar (que volta ao anúncio), comprador vê o botão, dono não vê", async () => {
    await addListing({ slug: "favoritavel" })
    const anon = await page(ProductPage(params({ slug: "favoritavel" })))
    expect(htmlToText(anon)).toContain("Guardar nos favoritos")
    expect(anon).toContain("/entrar?next=/produtos/favoritavel")

    holder.userId = "comprador"
    expect(await text(ProductPage(params({ slug: "favoritavel" })))).toContain("Guardar nos favoritos")

    const id = (await t.query(`SELECT "id" FROM "product" WHERE "slug" = 'favoritavel'`)).rows[0].id as number
    await t.query(`INSERT INTO "favorite" ("userId", "productId", "baselineCents") VALUES ('comprador', $1, 1000)`, [id])
    expect(await text(ProductPage(params({ slug: "favoritavel" })))).toContain("Nos favoritos")

    holder.userId = "ana" // o dono
    expect(await text(ProductPage(params({ slug: "favoritavel" })))).not.toContain("favoritos")
  })

  it("favoritar some sem a tabela (migração pendente), mas a página do anúncio continua abrindo", async () => {
    await addListing({ slug: "sem-tabela" })
    await t.query(`DROP TABLE "favorite" CASCADE`)
    holder.userId = "comprador"
    const txt = await text(ProductPage(params({ slug: "sem-tabela" })))
    expect(txt).not.toContain("Guardar nos favoritos")
    expect(txt).toContain("Conta")
  })

  it("procedência: aparece como DECLARAÇÃO do vendedor, dizendo que a Ellowin não a confere", async () => {
    const id = await addListing({ slug: "com-origem" })
    await t.query(`UPDATE "product" SET "accountOrigin" = 'criador_com_recuperacao' WHERE "id" = $1`, [id])
    const txt = await text(ProductPage(params({ slug: "com-origem" })))
    expect(txt).toContain("Procedência declarada pelo vendedor")
    expect(txt).toContain("Sou o criador da conta")
    expect(txt).toContain("A Ellowin não confere essa informação")
  })

  it("selo: vendedor com vendas concluídas e sem registros recebe o selo COM o número de vendas; vendedor novo aparece como novo", async () => {
    const id = await addListing({ slug: "selo" })
    const novo = await text(ProductPage(params({ slug: "selo" })))
    expect(novo).toContain("Vendedor novo")
    expect(novo).not.toContain("Selo de Certificação")

    const v = await t.query(`SELECT "id" FROM "product_variant" WHERE "productId" = $1`, [id])
    for (let i = 0; i < 3; i++) {
      await t.query(
        `INSERT INTO "order" ("buyerId", "sellerId", "productId", "variantId", "productTitle", "variantLabel", "amountCents", "status") VALUES ('comprador', 'ana', $1, $2, 'x', 'y', 1000, 'concluido')`,
        [id, v.rows[0].id],
      )
    }
    const certificado = await text(ProductPage(params({ slug: "selo" })))
    expect(certificado).toContain("Selo de Certificação: sem registros de conta recuperada em 3 vendas concluídas")
    expect(certificado).not.toContain("Vendedor novo")

    // a loja pública diz o mesmo
    const loja = await text(LojaPage(params({ slug: "loja-da-ana" })))
    expect(loja).toContain("em 3 vendas concluídas")
  })

  it("anúncios relacionados: da mesma loja/jogo, sem repetir o próprio", async () => {
    await addListing({ slug: "principal", title: "Anúncio Principal" })
    await addListing({ slug: "irmao", title: "Anúncio Irmão" })
    const txt = await text(ProductPage(params({ slug: "principal" })))
    expect(txt).toContain("Mais de Valorant")
    expect(txt).toContain("Anúncio Irmão")
    expect(txt.match(/Anúncio Principal/g)!.length).toBeLessThan(6)
  })

  it("denunciar só aparece para quem está logado e não é o dono", async () => {
    await addListing({ slug: "denuncia" })
    expect(await text(ProductPage(params({ slug: "denuncia" })))).not.toContain("Denunciar anúncio")
    holder.userId = "comprador"
    expect(await text(ProductPage(params({ slug: "denuncia" })))).toContain("Denunciar anúncio")
    holder.userId = "ana"
    expect(await text(ProductPage(params({ slug: "denuncia" })))).not.toContain("Denunciar anúncio")
  })
})

/* ---------------------------------------------------------------------------
 * Loja pública
 * ------------------------------------------------------------------------ */

describe("loja pública", () => {
  it("mostra o nome da loja, o nível e só os anúncios à venda", async () => {
    await addListing({ title: "Anúncio à Venda" })
    await addListing({ title: "Anúncio Pausado", status: "pausado" })
    await addListing({ title: "Anúncio Esgotado", stock: 0 })
    const txt = await text(LojaPage(params({ slug: "loja-da-ana" })))
    expect(txt).toContain("Loja da Ana")
    expect(txt).toContain("Nível 4")
    expect(txt).toContain("Anúncio à Venda")
    expect(txt).not.toContain("Anúncio Pausado")
    expect(txt).not.toContain("Anúncio Esgotado")
    expect(txt).not.toContain("Ana Maria da Silva")
  })

  it("loja sem anúncios mostra o aviso", async () => {
    expect(await text(LojaPage(params({ slug: "loja-da-ana" })))).toContain("Esta loja não tem anúncios ativos no momento.")
  })

  it("endereço sem diferenciar maiúsculas; inexistente ou vendedor não aprovado: 404", async () => {
    expect(await text(LojaPage(params({ slug: "LOJA-DA-ANA" })))).toContain("Loja da Ana")
    await expect(LojaPage(params({ slug: "nao-existe" }))).rejects.toThrow("NEXT_NOT_FOUND")
    await t.query(`UPDATE "seller_application" SET "status" = 'em_andamento'`)
    await expect(LojaPage(params({ slug: "loja-da-ana" }))).rejects.toThrow("NEXT_NOT_FOUND")
  })

  it("bio com HTML é mostrada como texto, nunca como marcação", async () => {
    await t.query(`UPDATE "user" SET "bio" = '<script>alert(1)</script><b>negrito</b>' WHERE "id" = 'ana'`)
    const html = await page(LojaPage(params({ slug: "loja-da-ana" })))
    expect(html).not.toContain("<script>alert(1)")
    expect(html).not.toContain("<b>negrito</b>")
    expect(htmlToText(html)).toContain("<b>negrito</b>")
  })

  it("denunciar vendedor só para logado que não é o dono", async () => {
    expect(await text(LojaPage(params({ slug: "loja-da-ana" })))).not.toContain("Denunciar vendedor")
    holder.userId = "comprador"
    expect(await text(LojaPage(params({ slug: "loja-da-ana" })))).toContain("Denunciar vendedor")
    holder.userId = "ana"
    expect(await text(LojaPage(params({ slug: "loja-da-ana" })))).not.toContain("Denunciar vendedor")
  })
})

/* ---------------------------------------------------------------------------
 * Busca, categoria e jogo
 * ------------------------------------------------------------------------ */

describe("busca", () => {
  const busca = (q: Record<string, string>) => page(BuscaPage({ searchParams: Promise.resolve(q) }))

  it("fora do índice dos buscadores", () => {
    expect(buscaMetadata.robots).toEqual({ index: false, follow: true })
  })

  it("com termo: título da busca, resultado e contagem", async () => {
    await addListing({ title: "Conta Valorant Imortal" })
    await addListing({ title: "Robux 10 mil", category: "moedas", game: "Roblox" })
    const txt = htmlToText(await busca({ q: "valorant" }))
    expect(txt).toContain('Resultados para "valorant"')
    expect(txt).toContain("Conta Valorant Imortal")
    expect(txt).not.toContain("Robux 10 mil")
    expect(txt).toContain("1 anúncio encontrado")
  })

  it("sem resultado: mostra o vazio e o caminho de volta", async () => {
    const txt = htmlToText(await busca({ q: "xyzxyz" }))
    expect(txt).toContain("Nenhum anúncio corresponde à sua busca.")
    expect(txt).toContain("Ver todos os anúncios")
  })

  it("o termo digitado é escapado no título (não vira HTML)", async () => {
    const html = await busca({ q: "<img src=x onerror=alert(1)>" })
    expect(html).not.toContain("<img src=x")
    expect(htmlToText(html)).toContain("<img src=x onerror=alert(1)>")
  })

  it("sem termo: 'Todos os anúncios' e atalhos para jogos com anúncio; categoria inválida é ignorada", async () => {
    await addListing({ title: "Conta Que Deve Aparecer", game: "Valorant" })
    const txt = htmlToText(await busca({ categoria: "nao-existe" }))
    expect(txt).toContain("Todos os anúncios")
    expect(txt).toContain("Conta Que Deve Aparecer") // categoria inválida não zera a busca
    expect(txt).toContain("Jogos com anúncios")
    expect(txt).toContain("Valorant")
  })

  it("filtro de categoria recorta o resultado", async () => {
    await addListing({ title: "Conta A1", category: "contas" })
    await addListing({ title: "Moeda M1", category: "moedas" })
    const txt = htmlToText(await busca({ categoria: "moedas" }))
    expect(txt).toContain("Moeda M1")
    expect(txt).not.toContain("Conta A1")
  })

  it("termo gigante é cortado em 80 caracteres", async () => {
    const txt = htmlToText(await busca({ q: "a".repeat(200) }))
    expect(txt).toContain(`Resultados para "${"a".repeat(80)}"`)
    expect(txt).not.toContain("a".repeat(81))
  })
})

describe("categoria", () => {
  const cat = (slug: string, q: Record<string, string> = {}) =>
    page(CatalogPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(q) }))

  it("categoria inexistente: 404", async () => {
    await expect(cat("nao-existe")).rejects.toThrow("NEXT_NOT_FOUND")
  })

  it("mostra o nome, contagem real, 'a partir de' e os anúncios da categoria", async () => {
    await addListing({ title: "Conta Barata", price: 8_000 })
    await addListing({ title: "Conta Cara", price: 90_000 })
    await addListing({ title: "Moeda Fora", category: "moedas", price: 100 })
    const txt = htmlToText(await cat("contas"))
    expect(txt).toContain("Conta Barata")
    expect(txt).toContain("Conta Cara")
    expect(txt).not.toContain("Moeda Fora")
    expect(txt).toContain("a partir de R$ 80,00")
    expect(txt).toContain("2 anúncios encontrados")
  })

  it("filtro de preço e ordenação chegam da URL", async () => {
    await addListing({ title: "Conta Barata", price: 8_000 })
    await addListing({ title: "Conta Cara", price: 90_000 })
    const txt = htmlToText(await cat("contas", { min: "100", ordem: "menor-preco" }))
    expect(txt).toContain("Conta Cara")
    expect(txt).not.toContain("Conta Barata")
  })

  it("filtros ativos viram chips removíveis (links sem aquele filtro) e 'Limpar tudo'", async () => {
    await addListing({ title: "Conta Barata", price: 8_000 })
    const html = await cat("contas", { min: "50", max: "150", avaliados: "1", ordem: "menor-preco" })
    expect(html).toContain('aria-label="Filtros ativos"')
    expect(html).toContain('aria-label="Remover filtro: R$ 50 a R$ 150"')
    expect(html).toContain('aria-label="Remover filtro: Com avaliações"')
    // tirar "Com avaliações" mantém o preço e a ordem; tirar o preço mantém o resto
    expect(html).toContain('href="/catalogo/contas?ordem=menor-preco&amp;min=50&amp;max=150"')
    expect(html).toContain('href="/catalogo/contas?ordem=menor-preco&amp;avaliados=1"')
    expect(htmlToText(html)).toContain("Limpar tudo")
    expect(htmlToText(await cat("contas"))).not.toContain("Limpar tudo")
  })

  it("filtros em painel: faixas de preço prontas (links), a faixa ativa marcada e a ordenação em links que mantêm o filtro", async () => {
    await addListing({ title: "Conta Barata", price: 8_000 })
    await addListing({ title: "Conta Cara", price: 90_000 })
    const html = await cat("contas", { min: "50", max: "150" })
    const txt = htmlToText(html)
    expect(txt).toContain("Até R$ 50")
    expect(txt).toContain("R$ 50 a R$ 150")
    expect(txt).toContain("Acima de R$ 300")
    // a faixa ativa vira link de "desmarcar" (sem min/max) e as outras trocam o recorte
    expect(html).toContain('href="/catalogo/contas?max=50"')
    expect(html).toContain('aria-current="true"')
    expect(html).toContain('href="/catalogo/contas">R$ 50 a R$ 150</a>')
    // ordenar mantém o preço e volta para a página 1
    expect(html).toContain('href="/catalogo/contas?ordem=menor-preco&amp;min=50&amp;max=150"')
    // o formulário preserva a ordem escolhida e o painel abre sozinho com filtro ativo
    const ordered = await cat("contas", { ordem: "maior-preco" })
    expect(ordered).toContain('name="ordem" value="maior-preco"')
    expect(html).toContain('id="filtros-abrir" type="checkbox" class="peer sr-only" checked=""')
  })
})

describe("jogos", () => {
  const jogoAbas = (q: Record<string, string> = {}) => page(JogoPage({ params: Promise.resolve({ slug: "valorant" }), searchParams: Promise.resolve(q) }))

  const jogo = (slug: string, q: Record<string, string> = {}) =>
    page(JogoPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(q) }))

  it("abas por tipo: só com 2+ tipos, com a contagem real de cada um, e ?categoria= recorta a lista", async () => {
    await addListing({ title: "Conta Val 1", category: "contas", game: "Valorant" })
    await addListing({ title: "Conta Val 2", category: "contas", game: "Valorant" })
    await addListing({ title: "Elojob Val", category: "boosting", game: "Valorant" })

    const todos = await jogoAbas()
    expect(todos).toContain('aria-label="Tipos de anúncio deste jogo"')
    const txt = htmlToText(todos)
    expect(txt).toMatch(/Todos\s*3/)
    expect(txt).toMatch(/Contas de jogos\s*2/)
    expect(txt).toMatch(/Boosting e serviços\s*1/)
    expect(txt).toContain("Conta Val 1")
    expect(txt).toContain("Elojob Val")

    const soBoosting = htmlToText(await jogoAbas({ categoria: "boosting" }))
    expect(soBoosting).toContain("Elojob Val")
    expect(soBoosting).not.toContain("Conta Val 1")

    // categoria inexistente é ignorada (volta a mostrar tudo)
    expect(htmlToText(await jogoAbas({ categoria: "nao-existe" }))).toContain("Conta Val 1")
  })

  it("jogo com anúncios de um tipo só não mostra abas", async () => {
    await addListing({ title: "Só conta", category: "contas", game: "Valorant" })
    expect(await jogoAbas()).not.toContain('aria-label="Tipos de anúncio deste jogo"')
  })

  it("SEO: jogo sem anúncio e sem texto próprio sai do índice e do sitemap; com anúncio ou texto próprio entra", async () => {
    const meta = (slug: string) => jogoMetadata({ params: Promise.resolve({ slug }) })
    // aion: está no catálogo, não tem texto próprio e ninguém vende
    expect((await meta("aion")).robots).toEqual({ index: false, follow: true })
    // valorant tem texto próprio (lib/game-seo.ts), mesmo sem anúncio
    expect((await meta("valorant")).robots).toBeUndefined()
    // um jogo sem texto próprio passa a ser indexável quando alguém anuncia
    await addListing({ title: "Conta Aion", game: "Aion" })
    expect((await meta("aion")).robots).toBeUndefined()

    const urls = (await sitemap()).map((e) => e.url)
    expect(urls).toContain("https://ellowin.com.br/jogos/valorant")
    expect(urls).toContain("https://ellowin.com.br/jogos/aion")
    expect(urls).not.toContain("https://ellowin.com.br/jogos/aika")
  })

  it("SEO: o título da página do jogo diz o que há ali", async () => {
    const meta = await jogoMetadata({ params: Promise.resolve({ slug: "valorant" }) })
    expect(meta.title).toBe("Valorant: contas, moedas e serviços | Ellowin")
  })

  it("jogo fora do catálogo: 404", async () => {
    await expect(jogo("jogo-que-nao-existe")).rejects.toThrow("NEXT_NOT_FOUND")
  })

  it("página do jogo: anúncios, contagem real, texto de SEO e filtros do jogo", async () => {
    await addListing({ title: "Conta Imortal BR", attributes: { regiao: "br", rank: "imortal" } })
    await addListing({ title: "Conta Ouro EU", attributes: { regiao: "eu", rank: "ouro" } })
    const txt = htmlToText(await jogo("valorant"))
    expect(txt).toContain("Conta Imortal BR")
    expect(txt).toContain("Conta Ouro EU")
    expect(txt).toContain("2 anúncios encontrados")
    expect(txt).toContain("Valorant")
  })

  it("filtro por atributo do jogo vem da URL e recorta", async () => {
    await addListing({ title: "Conta Imortal BR", attributes: { regiao: "br", rank: "imortal" } })
    await addListing({ title: "Conta Ouro EU", attributes: { regiao: "eu", rank: "ouro" } })
    const txt = htmlToText(await jogo("valorant", { a_rank: "imortal" }))
    expect(txt).toContain("Conta Imortal BR")
    expect(txt).not.toContain("Conta Ouro EU")
  })

  it("índice de jogos conta só o que está à venda", async () => {
    await addListing({ game: "Valorant" })
    await addListing({ game: "Valorant", stock: 0 })
    await addListing({ game: "Valorant", status: "pausado" })
    const txt = htmlToText(await page(JogosPage()))
    expect(txt).toContain("Jogos")
    expect(txt).toContain("Valorant 1 ")
    expect(txt).not.toContain("Valorant 2 ")
    expect(txt).not.toContain("Valorant 3 ")
  })
})
