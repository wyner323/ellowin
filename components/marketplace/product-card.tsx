import Link from "next/link"
import Image from "next/image"
import { BadgeCheck, Clock, Zap } from "lucide-react"
import { CardFavorite } from "@/components/marketplace/card-favorite"
import { sellerReputationLine, stockHint } from "@/lib/card-info"
import { getViewerFavorites } from "@/lib/favorites"
import type { StorefrontCard } from "@/lib/marketplace"
import { formatCents } from "@/lib/money"
import { cn } from "@/lib/utils"

/**
 * Card único para a vitrine (home, categorias, jogos, busca, "parecidos" e a loja do vendedor).
 *
 * Estrutura fixa, igual em todos: capa com o selo de entrega no canto, linha de contexto (jogo), título, até 2 atributos do
 * jogo, e um rodapé com o vendedor (nível e avaliações) e o preço. A capa já reserva um fundo na cor da marca, então a página
 * não "pisca" em branco enquanto a imagem carrega.
 *
 * Anúncios reais viram link para a página do produto; os de demonstração ficam estáticos e marcados como tal, para ninguém
 * tentar comprar algo que não existe no banco. A capa é otimizada pelo Next (AVIF/WebP responsivo).
 */

export async function ProductCard({ card }: { card: StorefrontCard }) {
  const lowStock = stockHint(card.stock)
  const demo = card.source === "demo"

  // Coração de favoritos: só em anúncio real, nunca no do próprio vendedor e só se a tabela existe.
  const viewer = card.productId !== null && card.href ? await getViewerFavorites() : null
  const heart =
    viewer && viewer.available && card.productId !== null && card.href && viewer.userId !== card.sellerId ? (
      <CardFavorite
        productId={card.productId}
        title={card.title}
        initial={viewer.ids.has(card.productId)}
        signInHref={viewer.userId ? null : `/entrar?next=${encodeURIComponent(card.href)}`}
      />
    ) : null

  const cover = (
    <div className="relative aspect-[4/3] overflow-hidden bg-gradient-to-br from-primary/25 to-primary/5">
      <Image
        src={card.imageUrl || "/placeholder.svg"}
        alt={card.title}
        fill
        sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 280px"
        className="object-cover transition-transform duration-500 group-hover:scale-105"
      />
      <span
        className={cn(
          "absolute top-2 left-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.7rem] font-semibold backdrop-blur-sm",
          card.instant ? "bg-success/90 text-success-foreground" : "bg-background/85 text-foreground",
        )}
      >
        {card.instant ? (
          <>
            <Zap className="size-3" aria-hidden="true" />
            Entrega automática
          </>
        ) : (
          <>
            <Clock className="size-3" aria-hidden="true" />
            {card.delivery}
          </>
        )}
      </span>
      {lowStock ? (
        <span className="absolute bottom-2 left-2 rounded-full bg-gold px-2 py-0.5 text-[0.7rem] font-semibold text-gold-foreground">
          {lowStock}
        </span>
      ) : null}
    </div>
  )

  const body = (
    <div className="flex flex-1 flex-col gap-2 p-4">
      <p className="text-xs font-medium text-muted-foreground">
        {card.game ?? "Digital"}
        {demo ? " · demonstração" : ""}
      </p>

      <h3 className="line-clamp-2 text-sm leading-snug font-semibold text-pretty">{card.title}</h3>

      {card.highlights.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5 text-[0.7rem] font-medium">
          {card.highlights.map((value) => (
            <li key={value} className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-secondary-foreground">
              {value}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-auto flex flex-col gap-2 border-t border-dashed border-border pt-3">
        <div className="min-w-0 text-xs leading-snug text-muted-foreground">
          <p className="flex items-center gap-1 font-semibold text-foreground">
            <BadgeCheck className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">{card.seller.name}</span>
          </p>
          <p>
            <span className="font-medium text-gold-text">Nível {card.seller.level}</span> · {sellerReputationLine(card)}
          </p>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[0.7rem] text-muted-foreground">a partir de</span>
          <span className="font-display text-lg font-bold text-gold-text">{formatCents(card.priceCents)}</span>
        </div>
      </div>
    </div>
  )

  return (
    <article
      className={
        card.href
          ? "group relative flex flex-col overflow-hidden rounded-xl border border-border bg-card transition-all duration-300 hover:-translate-y-1 hover:border-primary hover:shadow-lg"
          : "group relative flex flex-col overflow-hidden rounded-xl border border-border bg-card opacity-90"
      }
    >
      {card.href ? (
        <Link href={card.href} className="flex flex-1 flex-col focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
          {cover}
          {body}
        </Link>
      ) : (
        <>
          {cover}
          {body}
        </>
      )}
      {heart}
    </article>
  )
}
