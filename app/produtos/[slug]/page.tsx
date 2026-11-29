import Link from "next/link"
import { headers } from "next/headers"
import { after } from "next/server"
import { notFound } from "next/navigation"
import type { Metadata } from "next"
import {
  BadgeCheck,
  ChevronRight,
  Clock,
  Info,
  Meh,
  Package,
  ShieldAlert,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Zap,
} from "lucide-react"
import { SiteHeader } from "@/components/site-header"
import { SiteFooter } from "@/components/site-footer"
import { StarRating } from "@/components/marketplace/star-rating"
import { ReviewReplyView } from "@/components/marketplace/review-reply-view"
import { BuyerProtection } from "@/components/product/buyer-protection"
import { ProductFacts } from "@/components/product/product-facts"
import { SellerCard } from "@/components/product/seller-card"
import { RelatedListings } from "@/components/product/related-listings"
import { FavoriteButton } from "@/components/product/favorite-button"
import { VariantPicker } from "@/components/product/variant-picker"
import { positivePercent } from "@/lib/card-info"
import { packIconFor, usesPackTiles } from "@/lib/category-rules"
import { ProductGallery } from "@/components/product/product-gallery"
import { ProductQuestions } from "@/components/product/product-questions"
import { ReportButton } from "@/components/report-button"
import { Badge } from "@/components/ui/badge"
import { accountOriginLabel, accountOriginRetainsRecoveryData } from "@/lib/account-origin"
import { getCategory } from "@/lib/catalog"
import { getPopularVariantId, getProductBySlug, getProductQuestions, getRelatedListings } from "@/lib/marketplace"
import { findGameBySlug, slugifyGame } from "@/lib/product-catalog"
import { buildProductJsonLd, serializeJsonLd } from "@/lib/product-jsonld"
import { countsAsView, recordProductView } from "@/lib/product-views"
import { breadcrumbJsonLd, productSeo } from "@/lib/seo"
import { buyerFieldsFor } from "@/lib/buyer-info"
import { getFavoriteState } from "@/lib/favorites"
import { sealState, sealText } from "@/lib/seller-seal"
import { getSession } from "@/lib/session"
import { SITE_URL } from "@/lib/site"
import { getWalletSummary } from "@/lib/wallet"

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  const item = await getProductBySlug(slug)
  if (!item) return { title: "Anúncio não encontrado — Ellowin" }

  const { title, description } = productSeo(item)
  const image = item.images[0] ?? getCategory(item.categorySlug)?.image

  return {
    title,
    description,
    alternates: { canonical: `/produtos/${item.slug}` },
    // Anúncio pausado não aceita compra: o link continua abrindo (quem já o tinha), mas não deve ser indexado.
    ...(item.status !== "ativo" ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      type: "website",
      locale: "pt_BR",
      siteName: "Ellowin",
      title,
      description,
      url: `/produtos/${item.slug}`,
      ...(image ? { images: [{ url: image }] } : {}),
    },
    twitter: { card: "summary_large_image", title, description },
  }
}

export default async function ProductPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const item = await getProductBySlug(slug)
  if (!item) notFound()

  const session = await getSession()
  const viewerId = session?.user?.id ?? null
  // Conta a visita depois da resposta (não atrasa a página): só anúncio ativo, que não é do próprio dono nem de robô.
  if (countsAsView({ productStatus: item.status, sellerId: item.seller.id, viewerId, userAgent: (await headers()).get("user-agent") }))
    after(() => recordProductView(item.id))
  const [walletSummary, questions, related, favoriteState] = await Promise.all([
    viewerId ? getWalletSummary(viewerId) : Promise.resolve({ availableCents: 0, heldCents: 0 }),
    getProductQuestions(item.id),
    getRelatedListings({
      id: item.id,
      game: item.game,
      categorySlug: item.categorySlug,
      sellerId: item.seller.id,
    }),
    viewerId ? getFavoriteState(viewerId, item.id) : Promise.resolve({ available: true, favorite: false }),
  ])

  const category = getCategory(item.categorySlug)
  // Mesmo jogo → página do jogo (se existir no catálogo); sem jogo → a categoria.
  const gameSlug = item.game ? slugifyGame(item.game) : null
  const relatedTitle = item.game ? `Mais de ${item.game}` : `Mais em ${category?.name ?? "esta categoria"}`
  const relatedHref =
    gameSlug && findGameBySlug(gameSlug)
      ? `/jogos/${gameSlug}`
      : item.game
        ? `/busca?q=${encodeURIComponent(item.game)}`
        : `/catalogo/${item.categorySlug}`
  const seal = sealState({ flagCount: item.seller.accountFlags.count, completedSales: item.seller.accountFlags.completedSales })
  const sealLine = sealText(seal)
  const originLabel = accountOriginLabel(item.accountOrigin)
  const originRetainsRecovery = accountOriginRetainsRecoveryData(item.accountOrigin)
  const { positivas, neutras, negativas } = item.seller.reputation
  const totalSellerReviews = positivas + neutras + negativas

  const productUrl = `${SITE_URL}/produtos/${item.slug}`
  const fallbackImage = `${SITE_URL}${category?.image ?? "/icon-32x32.png"}`
  const jsonLd = serializeJsonLd(
    buildProductJsonLd(
      { ...item, categoryName: category?.name, sellerName: item.seller.name },
      productUrl,
      fallbackImage,
    ),
  )
  const breadcrumbLd = serializeJsonLd(
    breadcrumbJsonLd([
      { name: "Início", path: "/" },
      { name: category?.name ?? item.categorySlug, path: `/catalogo/${item.categorySlug}` },
      ...(item.game && gameSlug && findGameBySlug(gameSlug) ? [{ name: item.game, path: `/jogos/${gameSlug}` }] : []),
      { name: item.title, path: `/produtos/${item.slug}` },
    ]),
  )

  return (
    <div className="flex min-h-screen flex-col">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbLd }} />
      <SiteHeader />

      <main id="conteudo" className="flex-1">
        <div className="mx-auto w-full max-w-6xl px-4 py-8">
          <nav
            aria-label="Você está aqui"
            className="flex flex-wrap items-center gap-1 pb-6 text-xs text-muted-foreground"
          >
            <Link href="/" className="hover:text-primary">
              Início
            </Link>
            <ChevronRight className="size-3" aria-hidden="true" />
            <Link
              href={`/catalogo/${item.categorySlug}`}
              className="hover:text-primary"
            >
              {category?.name ?? item.categorySlug}
            </Link>
            <ChevronRight className="size-3" aria-hidden="true" />
            <span className="truncate text-foreground">{item.title}</span>
          </nav>

          {/* Abaixo de lg a ordem é galeria → resumo → compra → detalhes, para o botão de
              comprar não ficar depois de descrição, perguntas e avaliações. */}
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_22rem]">
            <div className="flex flex-col gap-8 lg:col-start-1 lg:row-start-1">
              {item.images.length > 0 ? (
                <ProductGallery images={item.images} title={item.title} />
              ) : null}

              <header className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{item.game ?? "Digital"}</Badge>
                  {item.status !== "ativo" ? (
                    <Badge variant="secondary">Anúncio pausado</Badge>
                  ) : null}
                </div>

                <h1 className="text-2xl leading-tight font-bold text-balance sm:text-3xl">
                  {item.title}
                </h1>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <BadgeCheck className="size-4 text-primary" aria-hidden="true" />
                    {item.seller.storeSlug ? (
                      <Link
                        href={`/loja/${item.seller.storeSlug}`}
                        className="font-medium text-foreground hover:text-primary hover:underline"
                      >
                        {item.seller.name}
                      </Link>
                    ) : (
                      item.seller.name
                    )}{" "}
                    · Nível {item.seller.level}
                  </span>
                  <StarRating rating={item.rating} count={item.ratingCount} size="md" />
                  <span className="flex items-center gap-1.5">
                    <Package className="size-4" aria-hidden="true" />
                    {item.salesCount} {item.salesCount === 1 ? "venda" : "vendas"}
                  </span>
                </div>

                {totalSellerReviews > 0 ? (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>Reputação do vendedor:</span>
                    <span className="flex items-center gap-1">
                      <ThumbsUp className="size-3.5 text-success" aria-hidden="true" />
                      {positivas} positivas
                    </span>
                    <span className="flex items-center gap-1">
                      <Meh className="size-3.5" aria-hidden="true" />
                      {neutras} neutras
                    </span>
                    <span className="flex items-center gap-1">
                      <ThumbsDown className="size-3.5 text-destructive" aria-hidden="true" />
                      {negativas} negativas
                    </span>
                  </div>
                ) : null}

                {sealLine ? (
                  <p className={seal.kind === "certificado" ? "flex items-center gap-1.5 text-xs font-medium text-success" : "flex items-center gap-1.5 text-xs text-muted-foreground"}>
                    {seal.kind === "certificado" ? <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" /> : <Info className="size-3.5 shrink-0" aria-hidden="true" />}
                    {sealLine}
                  </p>
                ) : null}

                <div className="flex flex-wrap gap-2 pt-1">
                  <Badge variant="secondary" className="gap-1.5">
                    {item.deliveryType === "automatica" ? (
                      <Zap className="size-3.5" aria-hidden="true" />
                    ) : (
                      <Clock className="size-3.5" aria-hidden="true" />
                    )}
                    {item.deliveryType === "automatica"
                      ? "Entrega automática"
                      : "Entrega manual"}
                  </Badge>
                  <Badge variant="outline">{item.deliveryTime}</Badge>
                </div>

                {viewerId !== item.seller.id && favoriteState.available ? (
                  <FavoriteButton
                    productId={item.id}
                    initial={favoriteState.favorite}
                    signInHref={viewerId ? null : `/entrar?next=/produtos/${item.slug}`}
                  />
                ) : null}

                {viewerId && viewerId !== item.seller.id ? (
                  <ReportButton target={{ type: "anuncio", productId: item.id }} label="Denunciar anúncio" />
                ) : null}

                {originLabel ? (
                  <div
                    className={
                      originRetainsRecovery
                        ? "flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
                        : "flex items-start gap-2 rounded-lg border border-success/30 bg-success/5 p-3 text-sm text-success"
                    }
                  >
                    {originRetainsRecovery ? (
                      <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    )}
                    <span className="flex flex-col gap-0.5">
                      <span>
                        <strong>Procedência declarada pelo vendedor:</strong> {originLabel}
                      </span>
                      <span className="text-xs opacity-80">
                        A Ellowin não confere essa informação. O pagamento fica em custódia até você receber a conta, conferir e confirmar o recebimento.
                      </span>
                    </span>
                  </div>
                ) : null}
              </header>
            </div>

            {/* Sticky só quando a coluna inteira cabe na altura da janela; senão o fim do bloco ficaria cortado. */}
            <aside className="flex flex-col gap-4 lg:top-28 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start [@media(min-width:1024px)_and_(min-height:1100px)]:sticky">
              {item.status === "ativo" ? (
                <>
                  <VariantPicker
                    variants={item.variants}
                    isAuthenticated={Boolean(viewerId)}
                    isOwnProduct={viewerId === item.seller.id}
                    availableCents={walletSummary.availableCents}
                    buyerFields={await buyerFieldsFor(item.categorySlug)}
                    automaticDelivery={item.deliveryType === "automatica"}
                    deliveryTime={item.deliveryTime}
                    packs={usesPackTiles(item.categorySlug)}
                    packIcon={packIconFor(item.categorySlug)}
                    popularVariantId={usesPackTiles(item.categorySlug) ? await getPopularVariantId(item.id, item.variants.length) : null}
                  />
                  <ProductFacts attributes={item.attributes} />
                  <BuyerProtection />
                </>
              ) : (
                <p className="rounded-xl border border-border bg-muted/40 p-5 text-sm text-muted-foreground">
                  Este anúncio está pausado pelo vendedor e não aceita compras
                  neste momento.
                </p>
              )}
              <SellerCard
                name={item.seller.name}
                storeSlug={item.seller.storeSlug}
                level={item.seller.level}
                salesCount={item.seller.accountFlags.completedSales}
                positivePct={positivePercent(positivas, totalSellerReviews)}
                ratingCount={totalSellerReviews}
                sealLine={sealLine}
                certified={seal.kind === "certificado"}
              />
            </aside>

            <div className="flex flex-col gap-8 lg:col-start-1 lg:row-start-2">
              <section className="flex flex-col gap-3" aria-labelledby="descricao">
                <h2 id="descricao" className="text-lg font-semibold">
                  Sobre este anúncio
                </h2>
                <div className="rounded-xl border border-border bg-card p-5">
                  <p className="text-sm leading-relaxed whitespace-pre-line text-muted-foreground">
                    {item.description}
                  </p>
                </div>
              </section>

              <ProductQuestions
                productId={item.id}
                questions={questions}
                isAuthenticated={Boolean(viewerId)}
                isOwnProduct={viewerId === item.seller.id}
              />

              <section className="flex flex-col gap-3" aria-labelledby="avaliacoes">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id="avaliacoes" className="text-lg font-semibold">
                    Avaliações do anúncio
                  </h2>
                  <StarRating rating={item.rating} count={item.ratingCount} size="md" />
                </div>

                {item.reviews.length === 0 ? (
                  <p className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
                    Este anúncio ainda não recebeu avaliações. Elas aparecem aqui
                    depois que um comprador confirma o recebimento.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {item.reviews.map((r) => (
                      <li
                        key={r.id}
                        className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-medium">{r.buyerName}</span>
                          <div className="flex items-center gap-3">
                            <StarRating rating={r.rating} />
                            <span className="text-xs text-muted-foreground">
                              {r.createdAt.toLocaleDateString("pt-BR")}
                            </span>
                          </div>
                        </div>
                        {r.comment ? (
                          <p className="text-sm leading-relaxed text-muted-foreground">
                            {r.comment}
                          </p>
                        ) : null}
                        <ReviewReplyView reply={r.reply} sellerName={item.seller.name} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>

          <RelatedListings
            sameGame={related.sameGame}
            sameGameTitle={relatedTitle}
            sameGameHref={relatedHref}
            sameSeller={related.sameSeller}
            sellerName={item.seller.name}
            sellerHref={item.seller.storeSlug ? `/loja/${item.seller.storeSlug}` : null}
          />
        </div>
      </main>

      <SiteFooter />
    </div>
  )
}
