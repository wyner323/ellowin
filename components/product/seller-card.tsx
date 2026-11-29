import Link from "next/link"
import { BadgeCheck, ShieldCheck } from "lucide-react"
import { sellerReputationLine } from "@/lib/card-info"

/**
 * Cartão do vendedor na coluna de compra (antes ele só aparecia na linha do título, longe do botão). Mostra o que o banco sabe:
 * nome público, nível, vendas concluídas, o resumo de avaliações e, quando a regra do selo permite, a linha do selo (que
 * já traz o número de vendas; vendedor sem venda concluída é "novo", sem selo).
 */
export function SellerCard({
  name,
  storeSlug,
  level,
  salesCount,
  positivePct,
  ratingCount,
  sealLine,
  certified,
}: {
  name: string
  storeSlug: string | null
  level: number
  salesCount: number
  positivePct: number | null
  ratingCount: number
  sealLine: string | null
  certified: boolean
}) {
  return (
    <section aria-label="Vendedor" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center gap-3">
        <span
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary font-display text-base font-bold text-secondary-foreground"
          aria-hidden="true"
        >
          {name.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 font-semibold">
            <BadgeCheck className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">{name}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-gold-text">Nível {level}</span> ·{" "}
            {salesCount.toLocaleString("pt-BR")} {salesCount === 1 ? "venda concluída" : "vendas concluídas"}
          </p>
          <p className="text-xs text-muted-foreground">
            {sellerReputationLine({ positivePct, ratingCount, seller: { sales: salesCount } })}
          </p>
        </div>
      </div>
      {sealLine ? (
        <p className={certified ? "flex items-start gap-1.5 text-xs font-medium text-success" : "text-xs text-muted-foreground"}>
          {certified ? <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" /> : null}
          {sealLine}
        </p>
      ) : null}
      {storeSlug ? (
        <Link
          href={`/loja/${storeSlug}`}
          className="inline-flex h-9 items-center justify-center rounded-lg border border-input bg-background text-sm font-medium transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          Ver loja
        </Link>
      ) : null}
    </section>
  )
}
