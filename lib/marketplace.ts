import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, ne, sql, type SQL } from "drizzle-orm"
import { db } from "@/lib/db"
import { cachedRead } from "@/lib/read-cache"
import { escapeLike, resolvePage } from "@/lib/pagination"
import { anonymousName, publicNameCol } from "@/lib/public-name"
import {
  dispute,
  order,
  product,
  productImage,
  productQuestion,
  productVariant,
  review,
  sellerAccountFlag,
  sellerApplication,
  user,
} from "@/lib/db/schema"
import { getCategory, listings as demoListings } from "@/lib/catalog"
import { computeSellerBadges } from "@/lib/badges"
import { positivePercent } from "@/lib/card-info"
import { pickPopularVariant } from "@/lib/popular-variant"
import { attributeFieldsForSlug, describeAttributes } from "@/lib/game-attributes"
import { slugifyGame } from "@/lib/product-catalog"
import { VACATION_STATUS } from "@/lib/store-vacation"
import { withReplies } from "@/lib/review-replies"
import {
  LISTING_PAGE_SIZE,
  deliveryRuleFor,
  isDefaultView,
  listingWindow,
  type ListingFilters,
} from "@/lib/listing-filters"

/**
 * Leitura da vitrine.
 *
 * A vitrine mistura duas fontes: os anúncios de demonstração fixos em
 * `lib/catalog.ts` e os produtos reais cadastrados por vendedores. Só os reais
 * são clicáveis, porque só eles têm variantes, estoque e fluxo de compra.
 */

export type StorefrontCard = {
  key: string
  source: "demo" | "real"
  /** id do anúncio (nulo na demonstração) e do vendedor: o coração de favoritos precisa dos dois */
  productId: number | null
  sellerId: string | null
  title: string
  categorySlug: string
  game: string | null
  /** Menor preço entre as variantes ativas. */
  priceCents: number
  delivery: string
  /** Capa do anúncio. Sem foto, cai na imagem da categoria. */
  imageUrl: string
  href: string | null
  seller: {
    name: string
    level: number
    rating: number | null
    sales: number
  }
  /** Entrega automática (lido de `product.deliveryType`). Demonstração: false. */
  instant: boolean
  ratingCount: number
  /** % de avaliações 4★ ou 5★; null enquanto houver poucas avaliações para o número fazer sentido. */
  positivePct: number | null
  /** Unidades em estoque somando as variantes ativas; null na demonstração. */
  stock: number | null
  /** Atributos de destaque do jogo (ex.: "Imortal", "Brasil"), no máximo 2. */
  highlights: string[]
}

/** Imagem da categoria, usada como fallback quando o anúncio não tem foto. */
function categoryImage(slug: string): string {
  return getCategory(slug)?.image ?? "/placeholder.svg"
}

function demoToCard(l: (typeof demoListings)[number]): StorefrontCard {
  return {
    key: `demo-${l.id}`,
    source: "demo",
    productId: null,
    sellerId: null,
    title: l.title,
    categorySlug: l.category,
    game: l.game,
    priceCents: Math.round(l.price * 100),
    delivery: l.delivery,
    imageUrl: categoryImage(l.category),
    href: null,
    seller: {
      name: l.seller.name,
      level: l.seller.level,
      rating: l.seller.rating,
      sales: l.seller.sales,
    },
    instant: false,
    ratingCount: 0,
    positivePct: null,
    stock: null,
    highlights: [],
  }
}

/**
 * Correlaciona com `"product"."id"` por texto (ver o comentário em `minPrice`
 * abaixo): menor preço entre as variantes ativas e com estoque.
 */
const MIN_PRICE_SQL = sql`(
  select min(v."priceCents") from "product_variant" v
  where v."productId" = "product"."id" and v."active" = true and v."stock" > 0
)`

/** Anúncio "à venda" = pelo menos uma variante ativa com estoque (mesma regra de `lib/market-stats.ts`). */
const FOR_SALE_SQL = sql`exists (
  select 1 from "product_variant" v
  where v."productId" = "product"."id" and v."active" = true and v."stock" > 0
)`

/** Query base dos anúncios reais ativos — preço mínimo, capa e loja do vendedor. */
function activeRealProductsQuery(
  extraConditions: SQL[] = [],
  opts: { order?: SQL[]; limit?: number; offset?: number } = {},
) {
  const query = db
    .select({
      id: product.id,
      slug: product.slug,
      title: product.title,
      categorySlug: product.categorySlug,
      game: product.game,
      deliveryTime: product.deliveryTime,
      deliveryType: product.deliveryType,
      attributes: product.attributes,
      ratingSum: product.ratingSum,
      ratingCount: product.ratingCount,
      salesCount: product.salesCount,
      sellerId: product.sellerId,
      sellerName: publicNameCol(user),
      storeName: sellerApplication.storeName,
      sellerLevel: sellerApplication.level,
      // Correlaciona com `"product"."id"` por texto, não interpolando
      // `product.id` — o Drizzle renderiza um Column interpolado aqui sem
      // qualificador de tabela, e como a subquery também tem uma coluna
      // "id" (a da própria variante/imagem), o Postgres resolvia pro escopo
      // errado (comparava a variante com o próprio id dela, nunca batendo).
      minPrice: sql<number>`(
        select min(v."priceCents") from "product_variant" v
        where v."productId" = "product"."id" and v."active" = true and v."stock" > 0
      )`,
      stockTotal: sql<number>`(
        select coalesce(sum(v."stock"), 0)::int from "product_variant" v
        where v."productId" = "product"."id" and v."active" = true
      )`,
      positiveCount: sql<number>`(
        select count(*)::int from "review" rv
        where rv."productId" = "product"."id" and rv."rating" >= 4
      )`,
      coverUrl: sql<string | null>`(
        select img."url" from "product_image" img
        where img."productId" = "product"."id"
        order by img."sortOrder" asc, img."id" asc limit 1
      )`,
    })
    .from(product)
    .leftJoin(user, eq(user.id, product.sellerId))
    .leftJoin(sellerApplication, eq(sellerApplication.userId, product.sellerId))
    .where(and(eq(product.status, "ativo"), ...extraConditions))
    .orderBy(...(opts.order ?? [desc(product.createdAt)]))
    .$dynamic()

  const limited = opts.limit !== undefined ? query.limit(opts.limit) : query
  return opts.offset !== undefined ? limited.offset(opts.offset) : limited
}

type ActiveRealProductRow = Awaited<ReturnType<typeof activeRealProductsQuery>>[number]

function realRowToCard(r: ActiveRealProductRow): StorefrontCard {
  return {
    key: `real-${r.id}`,
    source: "real" as const,
    productId: r.id,
    sellerId: r.sellerId,
    title: r.title,
    categorySlug: r.categorySlug,
    game: r.game,
    priceCents: Number(r.minPrice),
    delivery: r.deliveryTime,
    imageUrl: r.coverUrl ?? categoryImage(r.categorySlug),
    href: `/produtos/${r.slug}`,
    seller: {
      name: r.storeName ?? r.sellerName ?? "Vendedor Ellowin",
      level: r.sellerLevel ?? 1,
      rating: r.ratingCount > 0 ? Math.round((r.ratingSum / r.ratingCount) * 10) / 10 : null,
      sales: r.salesCount,
    },
    instant: r.deliveryType === "automatica",
    ratingCount: r.ratingCount,
    positivePct: positivePercent(r.positiveCount, r.ratingCount),
    stock: Number(r.stockTotal),
    highlights: describeAttributes(r.game, r.categorySlug, r.attributes)
      .filter((a) => a.highlight)
      .slice(0, 2)
      .map((a) => a.value),
  }
}

/** Produtos reais ativos, com preço mínimo e nome da loja. */
async function getRealCards(
  filters: { categorySlug?: string; query?: string },
  limit?: number,
): Promise<StorefrontCard[]> {
  // "À venda" e o limite vão para o SQL: ler todos os anúncios ativos (cada um com subconsultas de preço,
  // capa e reputação) para mostrar 3 ou 8 deles custava mais a cada anúncio novo, em toda visita à home.
  const conditions = [...scopeConditions(filters), FOR_SALE_SQL]
  const rows = await activeRealProductsQuery(conditions, { limit })
  return rows.filter((r) => r.minPrice !== null).map(realRowToCard)
}

/** Recorte da lista: categoria e/ou busca por texto (título ou jogo). */
function scopeConditions(scope: { categorySlug?: string; query?: string }): SQL[] {
  const conditions: SQL[] = []

  if (scope.categorySlug) {
    conditions.push(eq(product.categorySlug, scope.categorySlug))
  }

  if (scope.query) {
    // `%` e `_` digitados pelo usuário valem como texto, não como curinga.
    const term = `%${escapeLike(scope.query)}%`
    conditions.push(
      sql`(${product.title} ilike ${term} or coalesce(${product.game}, '') ilike ${term})`,
    )
  }

  return conditions
}

/** Só anúncios reais (os mais recentes), para áreas que não podem exibir demonstração. */
export async function getRealStorefrontCards(limit: number): Promise<StorefrontCard[]> {
  return getRealCards({}, limit)
}

/** Produtos reais primeiro, anúncios de demonstração depois. */
export async function getStorefrontCards(filters: {
  categorySlug?: string
  query?: string
  /** Quantos anúncios reais ler (os mais recentes). Sem isso lê todos. */
  limit?: number
} = {}): Promise<StorefrontCard[]> {
  const real = await getRealCards(filters, filters.limit)

  let demo = demoListings.map(demoToCard)

  if (filters.categorySlug) {
    demo = demo.filter((d) => d.categorySlug === filters.categorySlug)
  }

  if (filters.query) {
    const term = filters.query.toLowerCase()
    demo = demo.filter(
      (d) =>
        d.title.toLowerCase().includes(term) ||
        (d.game ?? "").toLowerCase().includes(term),
    )
  }

  return [...real, ...demo]
}

export type ProductDetail = {
  id: number
  slug: string
  title: string
  categorySlug: string
  game: string | null
  description: string
  deliveryType: string
  deliveryTime: string
  /** Só preenchido quando categorySlug = "contas" — ver lib/account-origin.ts. */
  accountOrigin: string | null
  /** Atributos estruturados do jogo, já como rótulos (ver lib/game-attributes.ts). */
  attributes: { key: string; label: string; value: string; highlight: boolean }[]
  status: string
  salesCount: number
  rating: number | null
  ratingCount: number
  /** Fotos do anúncio, capa primeiro. Vazio quando o vendedor não subiu nenhuma. */
  images: string[]
  seller: {
    id: string
    name: string
    level: number
    storeSlug: string | null
    reputation: { positivas: number; neutras: number; negativas: number }
    accountFlags: { count: number; lastFlaggedAt: Date | null; completedSales: number }
  }
  variants: {
    id: number
    label: string
    priceCents: number
    stock: number
    deliveryNote: string | null
  }[]
  reviews: {
    id: number
    rating: number
    comment: string | null
    createdAt: Date
    buyerName: string
    /** resposta pública do vendedor, se houver */
    reply: { body: string; updatedAt: Date } | null
  }[]
}

export async function getProductBySlug(slug: string): Promise<ProductDetail | null> {
  const [row] = await db
    .select({
      id: product.id,
      slug: product.slug,
      title: product.title,
      categorySlug: product.categorySlug,
      game: product.game,
      description: product.description,
      deliveryType: product.deliveryType,
      deliveryTime: product.deliveryTime,
      accountOrigin: product.accountOrigin,
      attributesRaw: product.attributes,
      status: product.status,
      salesCount: product.salesCount,
      ratingSum: product.ratingSum,
      ratingCount: product.ratingCount,
      sellerId: product.sellerId,
      sellerName: publicNameCol(user),
      storeName: sellerApplication.storeName,
      storeSlug: sellerApplication.storeSlug,
      sellerLevel: sellerApplication.level,
      sellerStatus: sellerApplication.status,
      sellerDeletedAt: user.deletedAt,
    })
    .from(product)
    .leftJoin(user, eq(user.id, product.sellerId))
    .leftJoin(sellerApplication, eq(sellerApplication.userId, product.sellerId))
    .where(eq(product.slug, slug))
    .limit(1)

  // Conta excluída (LGPD): os Termos prometem que o perfil deixa de ser público, e um anúncio pausado dela
  // abriria por slug com o nome da loja e o link para a vitrine.
  if (!row || row.sellerDeletedAt) return null

  const variants = await db
    .select()
    .from(productVariant)
    .where(and(eq(productVariant.productId, row.id), eq(productVariant.active, true)))
    .orderBy(asc(productVariant.sortOrder), asc(productVariant.id))

  const imageRows = await db
    .select({ url: productImage.url })
    .from(productImage)
    .where(eq(productImage.productId, row.id))
    .orderBy(asc(productImage.sortOrder), asc(productImage.id))

  const reviewRows = await db
    .select({
      id: review.id,
      rating: review.rating,
      comment: review.comment,
      createdAt: review.createdAt,
      buyerName: publicNameCol(user),
    })
    .from(review)
    .leftJoin(user, eq(user.id, review.buyerId))
    .where(eq(review.productId, row.id))
    .orderBy(desc(review.createdAt))
    .limit(20)

  const [reputation, accountFlags, reviewsWithReplies] = await Promise.all([
    getSellerReputationBreakdown(row.sellerId),
    getSellerAccountFlagSummary(row.sellerId),
    withReplies(reviewRows),
  ])

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    categorySlug: row.categorySlug,
    game: row.game,
    description: row.description,
    deliveryType: row.deliveryType,
    deliveryTime: row.deliveryTime,
    accountOrigin: row.accountOrigin,
    attributes: describeAttributes(row.game, row.categorySlug, row.attributesRaw),
    status: row.status,
    salesCount: row.salesCount,
    rating:
      row.ratingCount > 0
        ? Math.round((row.ratingSum / row.ratingCount) * 10) / 10
        : null,
    ratingCount: row.ratingCount,
    images: imageRows.map((i) => i.url),
    seller: {
      id: row.sellerId,
      name: row.storeName ?? row.sellerName ?? "Vendedor Ellowin",
      level: row.sellerLevel ?? 1,
      storeSlug: row.sellerStatus === "aprovado" ? row.storeSlug : null,
      reputation,
      accountFlags,
    },
    variants: variants.map((v) => ({
      id: v.id,
      label: v.label,
      priceCents: v.priceCents,
      stock: v.stock,
      deliveryNote: v.deliveryNote,
    })),
    reviews: reviewsWithReplies.map((r) => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      createdAt: r.createdAt,
      buyerName: r.buyerName ?? "Comprador",
      reply: r.reply,
    })),
  }
}

export type ProductQuestion = {
  id: number
  question: string
  answer: string | null
  answeredAt: Date | null
  createdAt: Date
  askerId: string
  askerName: string
}

/** Perguntas públicas de um anúncio, mais recentes primeiro. */
export async function getProductQuestions(productId: number): Promise<ProductQuestion[]> {
  const rows = await db
    .select({
      id: productQuestion.id,
      question: productQuestion.question,
      answer: productQuestion.answer,
      answeredAt: productQuestion.answeredAt,
      createdAt: productQuestion.createdAt,
      askerId: productQuestion.askerId,
      askerName: publicNameCol(user),
    })
    .from(productQuestion)
    .leftJoin(user, eq(user.id, productQuestion.askerId))
    .where(eq(productQuestion.productId, productId))
    .orderBy(desc(productQuestion.createdAt))
    .limit(50)

  return rows.map((r) => ({ ...r, askerName: r.askerName ?? "Usuário" }))
}

/** Conta perguntas sem resposta em qualquer anúncio do vendedor — alimenta o selo da aba "Perguntas". */
export async function getSellerUnansweredQuestionsCount(sellerId: string) {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(productQuestion)
    .innerJoin(product, eq(product.id, productQuestion.productId))
    .where(and(eq(product.sellerId, sellerId), isNull(productQuestion.answer)))

  return Number(row?.count ?? 0)
}

export type SellerQuestion = ProductQuestion & {
  productTitle: string
  productSlug: string
  productCoverUrl: string | null
}

/**
 * Página das perguntas recebidas pelo vendedor. `filter` recorta em
 * pendentes/respondidas; sem filtro, as sem resposta vêm primeiro. `counts`
 * ignora o filtro (alimenta as pílulas).
 */
export async function getSellerQuestionsPage(
  sellerId: string,
  { filter, page: requestedPage }: { filter?: "pendentes" | "respondidas"; page: number },
) {
  const base = eq(product.sellerId, sellerId)
  const where =
    filter === "pendentes"
      ? and(base, isNull(productQuestion.answer))
      : filter === "respondidas"
        ? and(base, isNotNull(productQuestion.answer))
        : base

  const [counts] = await db
    .select({
      total: sql<number>`count(*)::int`,
      pending: sql<number>`(count(*) filter (where ${productQuestion.answer} is null))::int`,
    })
    .from(productQuestion)
    .innerJoin(product, eq(product.id, productQuestion.productId))
    .where(base)

  const pending = counts?.pending ?? 0
  const total = counts?.total ?? 0
  const filtered = filter === "pendentes" ? pending : filter === "respondidas" ? total - pending : total
  const { page, pages, offset, limit } = resolvePage(requestedPage, filtered)

  const rows = await db
    .select({
      id: productQuestion.id,
      question: productQuestion.question,
      answer: productQuestion.answer,
      answeredAt: productQuestion.answeredAt,
      createdAt: productQuestion.createdAt,
      askerId: productQuestion.askerId,
      askerName: publicNameCol(user),
      productTitle: product.title,
      productSlug: product.slug,
      productCoverUrl: sql<string | null>`(
        select pi."url" from "product_image" pi
         where pi."productId" = ${product.id}
         order by pi."sortOrder", pi."id" limit 1
      )`,
    })
    .from(productQuestion)
    .innerJoin(product, eq(product.id, productQuestion.productId))
    .leftJoin(user, eq(user.id, productQuestion.askerId))
    .where(where)
    // Sem resposta primeiro. (Não dá para ordenar pela própria coluna: no Postgres NULL vem por ÚLTIMO em ASC,
    // e as respondidas ficariam em ordem alfabética da resposta em vez de por data.)
    .orderBy(asc(sql`(${productQuestion.answer} is not null)`), desc(productQuestion.createdAt), desc(productQuestion.id))
    .limit(limit)
    .offset(offset)

  return {
    questions: rows.map((r) => ({ ...r, askerName: r.askerName ?? "Usuário" })) as SellerQuestion[],
    counts: { total, pending, answered: total - pending },
    filtered,
    page,
    pages,
  }
}

/** Nota média e volume de vendas de um vendedor — o ranking de qualidade. */
export async function getSellerStats(sellerId: string) {
  const [row] = await db
    .select({
      ratingSum: sql<number>`coalesce(sum(${product.ratingSum}), 0)`,
      ratingCount: sql<number>`coalesce(sum(${product.ratingCount}), 0)`,
      salesCount: sql<number>`coalesce(sum(${product.salesCount}), 0)`,
      products: sql<number>`count(*)`,
    })
    .from(product)
    .where(eq(product.sellerId, sellerId))

  const ratingCount = Number(row?.ratingCount ?? 0)
  const ratingSum = Number(row?.ratingSum ?? 0)

  return {
    rating: ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 10) / 10 : null,
    ratingCount,
    salesCount: Number(row?.salesCount ?? 0),
    products: Number(row?.products ?? 0),
  }
}

/** Quebra das avaliações recebidas em positiva (nota 4-5) / neutra (3) / negativa (1-2), pro perfil público. */
export async function getSellerReputationBreakdown(sellerId: string) {
  const [row] = await db
    .select({
      positivas: sql<number>`coalesce(sum(case when ${review.rating} >= 4 then 1 else 0 end), 0)`,
      neutras: sql<number>`coalesce(sum(case when ${review.rating} = 3 then 1 else 0 end), 0)`,
      negativas: sql<number>`coalesce(sum(case when ${review.rating} <= 2 then 1 else 0 end), 0)`,
    })
    .from(review)
    .where(eq(review.sellerId, sellerId))

  return {
    positivas: Number(row?.positivas ?? 0),
    neutras: Number(row?.neutras ?? 0),
    negativas: Number(row?.negativas ?? 0),
  }
}

/**
 * Base do Selo de Certificação (ver /verificador). Não expõe a nota nem a
 * disputa de origem — só a contagem e a data mais recente, o suficiente pra
 * sinalizar sem vazar detalhes de um caso específico publicamente.
 */
export async function getSellerAccountFlagSummary(sellerId: string) {
  const [[row], [sales]] = await Promise.all([
    db
      .select({
        count: sql<number>`count(*)`,
        lastFlaggedAt: sql<Date | null>`max(${sellerAccountFlag.createdAt})`,
      })
      .from(sellerAccountFlag)
      .where(eq(sellerAccountFlag.sellerId, sellerId)),
    // Vendas concluídas: o histórico que dá valor ao selo (sem vendas, "sem registros" não prova nada; ver lib/seller-seal.ts).
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(order)
      .where(and(eq(order.sellerId, sellerId), eq(order.status, "concluido"))),
  ])

  return {
    count: Number(row?.count ?? 0),
    completedSales: sales?.n ?? 0,
    // O driver devolve o agregado `max()` como string, não como Date — apesar
    // do `sql<Date | null>` acima ser só uma anotação de tipo, sem conversão
    // em tempo de execução.
    lastFlaggedAt: row?.lastFlaggedAt ? new Date(row.lastFlaggedAt) : null,
  }
}

/** Usada só na tela de moderação, pra mostrar se aquela disputa específica já gerou um registro. */
export async function getAccountFlagForDispute(disputeId: number) {
  const [row] = await db
    .select({ id: sellerAccountFlag.id })
    .from(sellerAccountFlag)
    .where(eq(sellerAccountFlag.disputeId, disputeId))
    .limit(1)

  return Boolean(row)
}

/**
 * % de pedidos entregues dentro do prazo prometido + tempo médio de entrega,
 * pro perfil público. Só conta pedidos com `deliveryDueAt` preenchido —
 * entrega automática (sem janela fixa) fica fora dos dois números.
 */
export async function getSellerDeliveryStats(sellerId: string) {
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(case when ${order.deliveryDueAt} is not null then 1 else 0 end), 0)`,
      onTime: sql<number>`coalesce(sum(case when ${order.deliveryDueAt} is not null and ${order.deliveredAt} <= ${order.deliveryDueAt} then 1 else 0 end), 0)`,
      avgHours: sql<number | null>`avg(case when ${order.deliveryDueAt} is not null
        then extract(epoch from (${order.deliveredAt} - ${order.createdAt})) / 3600 end)`,
    })
    .from(order)
    .where(and(eq(order.sellerId, sellerId), sql`${order.deliveredAt} is not null`))

  const total = Number(row?.total ?? 0)
  const onTime = Number(row?.onTime ?? 0)
  return {
    total,
    onTimePercent: total > 0 ? Math.round((onTime / total) * 100) : null,
    avgDeliveryHours: row?.avgHours != null ? Number(row.avgHours) : null,
  }
}

/** Últimas avaliações recebidas por um vendedor, pro perfil público. */
export async function getSellerRecentReviews(sellerId: string, limit = 5) {
  const rows = await db
    .select({
      id: review.id,
      rating: review.rating,
      comment: review.comment,
      createdAt: review.createdAt,
      buyerName: publicNameCol(user),
    })
    .from(review)
    .leftJoin(user, eq(user.id, review.buyerId))
    .where(eq(review.sellerId, sellerId))
    .orderBy(desc(review.createdAt))
    .limit(limit)
  return withReplies(rows)
}

/**
 * Página dos anúncios do vendedor, com busca por título e filtro de status
 * opcionais. `hasAny` ignora os filtros: distingue "nenhum anúncio publicado"
 * de "nenhum resultado".
 */
export async function getSellerProductsPage(
  sellerId: string,
  {
    q,
    status,
    page: requestedPage,
  }: { q?: string; status?: "ativo" | "pausado"; page: number },
) {
  const term = q?.trim().slice(0, 100)
  const conditions: SQL[] = [eq(product.sellerId, sellerId)]
  if (status === "ativo") conditions.push(eq(product.status, "ativo"))
  else if (status === "pausado") conditions.push(ne(product.status, "ativo")) // inclui os em férias
  if (term) conditions.push(ilike(product.title, `%${escapeLike(term)}%`))
  const where = and(...conditions)

  const [[{ total }], [{ hasAny }]] = await Promise.all([
    db.select({ total: sql<number>`count(*)::int` }).from(product).where(where),
    db
      .select({ hasAny: sql<number>`count(*)::int` })
      .from(product)
      .where(eq(product.sellerId, sellerId)),
  ])

  const { page, pages, offset, limit } = resolvePage(requestedPage, total)

  const rows = await db
    .select()
    .from(product)
    .where(where)
    .orderBy(desc(product.createdAt), desc(product.id))
    .limit(limit)
    .offset(offset)

  return {
    products: await withVariantsAndCover(rows),
    total,
    page,
    pages,
    hasAny: hasAny > 0,
  }
}

/**
 * Números do topo de "Meus anúncios": quantos ativos/pausados e quantos anúncios
 * ATIVOS estão sem nenhum item com estoque (vitrine sem o que vender).
 */
export async function getSellerListingSummary(sellerId: string) {
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      active: sql<number>`(count(*) filter (where ${product.status} = 'ativo'))::int`,
      // Pausado = qualquer status que não seja "ativo" (inclui "ferias", do modo férias).
      paused: sql<number>`(count(*) filter (where ${product.status} <> 'ativo'))::int`,
      onVacation: sql<number>`(count(*) filter (where ${product.status} = ${VACATION_STATUS}))::int`,
      // `"product"."id"` por texto, não `${product.id}`: numa consulta de uma tabela só o Drizzle
      // renderiza a coluna sem qualificador, e dentro da subquery `"id"` vira o id da própria variante.
      outOfStock: sql<number>`(count(*) filter (
        where ${product.status} = 'ativo'
          and not exists (
            select 1 from "product_variant" v
             where v."productId" = "product"."id" and v."active" and v."stock" > 0
          )
      ))::int`,
    })
    .from(product)
    .where(eq(product.sellerId, sellerId))

  return {
    total: row?.total ?? 0,
    active: row?.active ?? 0,
    paused: row?.paused ?? 0,
    onVacation: row?.onVacation ?? 0,
    outOfStock: row?.outOfStock ?? 0,
  }
}

async function withVariantsAndCover(rows: (typeof product.$inferSelect)[]) {
  if (rows.length === 0) return []

  const productIds = rows.map((r) => r.id)

  const variants = await db
    .select()
    .from(productVariant)
    .where(inArray(productVariant.productId, productIds))
    .orderBy(asc(productVariant.sortOrder), asc(productVariant.id))

  const imageRows = await db
    .select()
    .from(productImage)
    .where(inArray(productImage.productId, productIds))
    .orderBy(asc(productImage.sortOrder), asc(productImage.id))

  return rows.map((p) => ({
    ...p,
    rating:
      p.ratingCount > 0 ? Math.round((p.ratingSum / p.ratingCount) * 10) / 10 : null,
    variants: variants.filter((v) => v.productId === p.id),
    coverUrl: imageRows.find((i) => i.productId === p.id)?.url ?? null,
    imageCount: imageRows.filter((i) => i.productId === p.id).length,
  }))
}

export async function getProductForSeller(sellerId: string, productId: number) {
  const [row] = await db
    .select()
    .from(product)
    .where(and(eq(product.id, productId), eq(product.sellerId, sellerId)))
    .limit(1)

  if (!row) return null

  const variants = await db
    .select()
    .from(productVariant)
    .where(eq(productVariant.productId, row.id))
    .orderBy(asc(productVariant.sortOrder), asc(productVariant.id))

  const imageRows = await db
    .select({ url: productImage.url })
    .from(productImage)
    .where(eq(productImage.productId, row.id))
    .orderBy(asc(productImage.sortOrder), asc(productImage.id))

  return { ...row, variants, images: imageRows.map((i) => i.url) }
}

/**
 * Loja pública de um vendedor aprovado — perfil + vitrine de anúncios ativos.
 * `slug` é comparado sem diferenciar maiúsculas (é assim que o índice único
 * do banco também trata).
 */
export async function getSellerStorefront(slug: string) {
  const [row] = await db
    .select({
      sellerId: sellerApplication.userId,
      storeName: sellerApplication.storeName,
      level: sellerApplication.level,
      status: sellerApplication.status,
      displayName: user.displayName,
      name: user.name,
      image: user.image,
      bio: user.bio,
      bannerUrl: user.bannerUrl,
      accentColor: user.accentColor,
      memberSince: user.createdAt,
      lastActiveAt: user.lastActiveAt,
      deletedAt: user.deletedAt,
    })
    .from(sellerApplication)
    .innerJoin(user, eq(user.id, sellerApplication.userId))
    .where(sql`lower(${sellerApplication.storeSlug}) = lower(${slug})`)
    .limit(1)

  // Conta excluída (LGPD): a vitrine sai do ar junto com o perfil.
  if (!row || row.status !== "aprovado" || row.deletedAt) return null

  const [stats, disputeRow, reputation, recentReviews, delivery, accountFlags] = await Promise.all([
    getSellerStats(row.sellerId),
    db
      .select({ count: sql<number>`count(*)` })
      .from(dispute)
      .innerJoin(order, eq(order.id, dispute.orderId))
      .where(eq(order.sellerId, row.sellerId)),
    getSellerReputationBreakdown(row.sellerId),
    getSellerRecentReviews(row.sellerId),
    getSellerDeliveryStats(row.sellerId),
    getSellerAccountFlagSummary(row.sellerId),
  ])

  const activeProducts = await activeRealProductsQuery([
    eq(product.sellerId, row.sellerId),
    FOR_SALE_SQL,
  ])

  const disputesCount = Number(disputeRow[0]?.count ?? 0)

  return {
    sellerId: row.sellerId,
    name: row.storeName ?? row.displayName ?? anonymousName(row.sellerId),
    image: row.image,
    bio: row.bio,
    bannerUrl: row.bannerUrl,
    accentColor: row.accentColor,
    level: row.level,
    memberSince: row.memberSince,
    lastActiveAt: row.lastActiveAt,
    stats,
    reputation,
    recentReviews,
    delivery,
    accountFlags,
    badges: computeSellerBadges({ ...stats, disputesCount }),
    // Na loja, o selo de reputação do card é o da loja (não o da nota isolada do anúncio).
    products: activeProducts.map((p) => ({
      ...realRowToCard(p),
      seller: {
        name: row.storeName ?? row.displayName ?? anonymousName(row.sellerId),
        level: row.level,
        rating: stats.rating,
        sales: stats.salesCount,
      },
    })),
  }
}

/* ---------------------------------------------------------------------------
 * Navegação por jogo (`/jogos`) — reaproveita o catálogo de `lib/product-catalog`.
 * `product.game` é texto livre, então o cruzamento com o slug do jogo é feito
 * em JS (via `slugifyGame`), não em SQL — assim anúncios antigos continuam
 * aparecendo certo sem precisar de migração.
 * ------------------------------------------------------------------------ */

/** Quantidade de anúncios ativos por jogo, para o índice `/jogos`. */
async function readGameListingCounts(): Promise<Record<string, number>> {
  const rows = await db
    .select({ game: product.game })
    .from(product)
    // Mesma regra de "à venda" da página do jogo, para o número do índice bater com a lista.
    .where(and(eq(product.status, "ativo"), sql`${product.game} is not null`, FOR_SALE_SQL))

  const counts: Record<string, number> = {}
  for (const row of rows) {
    if (!row.game) continue
    const slug = slugifyGame(row.game)
    counts[slug] = (counts[slug] ?? 0) + 1
  }
  return counts
}

/** Contagem por jogo, igual para todo visitante: 60 s de cache (ver `lib/read-cache.ts`). */
export const getGameListingCounts = cachedRead(readGameListingCounts, ["game-listing-counts"], 60)

/**
 * Outros anúncios para o fim da página de um anúncio: do mesmo jogo (ou, sem
 * jogo, da mesma categoria) e da mesma loja, sem repetir o anúncio atual nem
 * repetir um card entre as duas listas.
 */
export async function getRelatedListings(
  base: { id: number; game: string | null; categorySlug: string; sellerId: string },
  limit = 4,
): Promise<{ sameGame: StorefrontCard[]; sameSeller: StorefrontCard[] }> {
  const notSelf = ne(product.id, base.id)
  const sameGameRows = await activeRealProductsQuery(
    [
      notSelf,
      FOR_SALE_SQL,
      base.game ? eq(product.game, base.game) : eq(product.categorySlug, base.categorySlug),
    ],
    { limit },
  )
  const taken = new Set(sameGameRows.map((r) => r.id))
  const sellerRows = await activeRealProductsQuery(
    [notSelf, FOR_SALE_SQL, eq(product.sellerId, base.sellerId)],
    { limit: limit + taken.size },
  )

  return {
    sameGame: sameGameRows.map(realRowToCard),
    sameSeller: sellerRows
      .filter((r) => !taken.has(r.id))
      .slice(0, limit)
      .map(realRowToCard),
  }
}

/* ---------------------------------------------------------------------------
 * Listas filtradas e paginadas (/catalogo, /jogos, /busca)
 * ------------------------------------------------------------------------ */

export type ListingScope = { categorySlug?: string; gameSlug?: string; query?: string }

export type ListingPage = {
  cards: StorefrontCard[]
  /** Anúncios reais que atendem ao recorte e aos filtros (todas as páginas). */
  realTotal: number
  /** Cards de demonstração anexados ao fim (só na vitrine sem filtro). */
  demoTotal: number
  page: number
  pages: number
}

function listingOrder(sort: ListingFilters["sort"], query?: string): SQL[] {
  // `product.id` desempata, para a paginação não repetir nem pular itens.
  const tiebreak = [desc(product.createdAt), desc(product.id)]
  switch (sort) {
    case "relevancia": {
      if (!query) return tiebreak
      // Título que começa com o termo > título com uma palavra que começa com ele >
      // jogo que começa com ele > o resto (que só contém o termo). Empate: o mais recente.
      const term = escapeLike(query)
      return [
        sql`(case
          when ${product.title} ilike ${term + "%"} then 0
          when ${product.title} ilike ${"% " + term + "%"} then 1
          when coalesce(${product.game}, '') ilike ${term + "%"} then 2
          else 3 end) asc`,
        ...tiebreak,
      ]
    }
    case "menor-preco":
      return [asc(MIN_PRICE_SQL), ...tiebreak]
    case "maior-preco":
      return [desc(MIN_PRICE_SQL), ...tiebreak]
    case "vendidos":
      return [desc(product.salesCount), ...tiebreak]
    case "avaliados":
      // Sem avaliação vai para o fim. Entre os avaliados, a média é suavizada
      // (3 votos "fantasma" de nota 4) para que 1 avaliação 5★ não passe à frente
      // de 40 avaliações 4,9★.
      return [
        sql`(case when ${product.ratingCount} = 0 then 1 else 0 end) asc`,
        sql`((${product.ratingSum} + 12.0) / (${product.ratingCount} + 3)) desc`,
        desc(product.ratingCount),
        ...tiebreak,
      ]
    default:
      return tiebreak
  }
}

function demoCardsFor(scope: ListingScope): StorefrontCard[] {
  // Demonstração não tem recorte por jogo.
  if (scope.gameSlug) return []
  let demo = demoListings.map(demoToCard)
  if (scope.categorySlug) demo = demo.filter((d) => d.categorySlug === scope.categorySlug)
  if (scope.query) {
    const term = scope.query.toLowerCase()
    demo = demo.filter(
      (d) => d.title.toLowerCase().includes(term) || (d.game ?? "").toLowerCase().includes(term),
    )
  }
  return demo
}

/**
 * Anúncios reais filtrados, ordenados e paginados no banco. Os cards de
 * demonstração só entram na vitrine "limpa" (sem filtro, ordem padrão) e vão
 * depois dos reais, atravessando as páginas como uma lista só.
 */
export async function searchListings(
  scope: ListingScope,
  filters: ListingFilters,
  requestedPage: number,
  pageSize = LISTING_PAGE_SIZE,
): Promise<ListingPage> {
  const conditions: SQL[] = [...scopeConditions(scope), FOR_SALE_SQL]

  if (scope.gameSlug) {
    // O jogo é texto livre em `product.game`; casa pelo slug em JS (anúncios
    // antigos continuam certos sem migração) e filtra por nome no SQL.
    const games = await db
      .selectDistinct({ game: product.game })
      .from(product)
      .where(and(eq(product.status, "ativo"), isNotNull(product.game)))
    const names = games
      .map((g) => g.game)
      .filter((g): g is string => !!g && slugifyGame(g) === scope.gameSlug)
    if (names.length === 0) return { cards: [], realTotal: 0, demoTotal: 0, page: 1, pages: 1 }
    conditions.push(inArray(product.game, names))
  }

  if (filters.minPriceCents !== null) conditions.push(sql`${MIN_PRICE_SQL} >= ${filters.minPriceCents}`)
  if (filters.maxPriceCents !== null) conditions.push(sql`${MIN_PRICE_SQL} <= ${filters.maxPriceCents}`)
  const deliveryRule = deliveryRuleFor(filters.delivery)
  if (deliveryRule) {
    const automatic = eq(product.deliveryType, "automatica")
    conditions.push(
      deliveryRule.labels.length > 0
        ? sql`(${automatic} or ${inArray(product.deliveryTime, deliveryRule.labels)})`
        : automatic,
    )
  }
  if (filters.minLevel > 1) {
    conditions.push(sql`coalesce(${sellerApplication.level}, 1) >= ${filters.minLevel}`)
  }
  if (filters.onlyReviewed) conditions.push(sql`${product.ratingCount} > 0`)
  if (scope.gameSlug) {
    // Só chaves da definição do jogo; o valor vai como parâmetro.
    for (const field of attributeFieldsForSlug(scope.gameSlug)) {
      const value = filters.attrs[field.key]
      if (value) conditions.push(sql`${product.attributes} ->> ${field.key} = ${value}`)
    }
  }

  const [countRow] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(product)
    .leftJoin(sellerApplication, eq(sellerApplication.userId, product.sellerId))
    .where(and(eq(product.status, "ativo"), ...conditions))
  const realTotal = countRow?.n ?? 0

  const demo = isDefaultView(filters) ? demoCardsFor(scope) : []
  const { page, pages, offset, limit } = resolvePage(requestedPage, realTotal + demo.length, pageSize)

  // A janela [offset, offset+limit) da lista "reais + demonstração".
  const { realOffset, realLimit, demoStart } = listingWindow(realTotal, offset, limit)
  const rows =
    realLimit > 0
      ? await activeRealProductsQuery(conditions, {
          order: listingOrder(filters.sort, scope.query),
          limit: realLimit,
          offset: realOffset,
        })
      : []

  const demoSlice = demo.slice(demoStart, demoStart + (limit - rows.length))

  return {
    cards: [...rows.map(realRowToCard), ...demoSlice],
    realTotal,
    demoTotal: demo.length,
    page,
    pages,
  }
}

/**
 * Item "mais vendido" de um anúncio (ver `pickPopularVariant`): conta só pedidos CONCLUÍDOS de cada item. Anúncio com um item
 * só não tem comparação, então devolve null sem consultar.
 */
export async function getPopularVariantId(productId: number, variantCount: number): Promise<number | null> {
  if (variantCount < 2) return null
  const rows = await db
    .select({ variantId: order.variantId, sales: sql<number>`count(*)::int` })
    .from(order)
    .where(and(eq(order.productId, productId), eq(order.status, "concluido")))
    .groupBy(order.variantId)
  return pickPopularVariant(rows.filter((r): r is { variantId: number; sales: number } => r.variantId !== null))
}
