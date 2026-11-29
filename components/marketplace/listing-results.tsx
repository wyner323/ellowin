import Link from "next/link"
import { SearchX, X } from "lucide-react"
import { Pagination } from "@/components/pagination"
import { ProductCard } from "@/components/marketplace/product-card"
import { Button } from "@/components/ui/button"
import type { AttributeField } from "@/lib/game-attributes"
import { SORT_OPTIONS, activeFilterChips, activeFilterCount, filtersToParams, scopeHref, type ListingFilters } from "@/lib/listing-filters"
import { cn } from "@/lib/utils"
import type { ListingPage } from "@/lib/marketplace"

/**
 * Contagem, grade de cards e paginação das listas filtradas. A contagem é só
 * de anúncios reais; os de demonstração (quando aparecem) são anunciados à parte.
 */
export function ListingResults({
  result,
  filters,
  basePath,
  query,
  category,
  gridClass = "grid gap-5 sm:grid-cols-2 xl:grid-cols-3",
  attributeFields = [],
}: {
  result: ListingPage
  filters: ListingFilters
  basePath: string
  query?: string
  category?: string
  gridClass?: string
  /** Campos do jogo da página (só /jogos/[slug]): dão o nome legível dos chips de atributo. */
  attributeFields?: AttributeField[]
}) {
  const { cards, realTotal, demoTotal, page, pages } = result
  const clearHref = scopeHref(basePath, { q: query, categoria: category })
  const filtered = activeFilterCount(filters) > 0
  const chips = activeFilterChips(filters, attributeFields)

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {realTotal} {realTotal === 1 ? "anúncio encontrado" : "anúncios encontrados"}
          {demoTotal > 0
            ? ` · mais ${demoTotal} ${demoTotal === 1 ? "exemplo" : "exemplos"} de demonstração`
            : ""}
        </p>
        <nav aria-label="Ordenar anúncios" className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Ordenar:</span>
          {SORT_OPTIONS.filter((o) => o.value !== "relevancia" || filters.defaultSort === "relevancia").map((option) => {
            const current = filters.sort === option.value
            return (
              <Link
                key={option.value}
                href={scopeHref(basePath, { q: query, categoria: category, ...filtersToParams({ ...filters, sort: option.value }) })}
                aria-current={current ? "true" : undefined}
                className={cn(
                  "rounded-full border px-2.5 py-1 font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  current
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card text-muted-foreground hover:border-primary hover:text-primary",
                )}
              >
                {option.label}
              </Link>
            )
          })}
        </nav>
      </div>

      {chips.length > 0 ? (
        <ul aria-label="Filtros ativos" className="flex flex-wrap items-center gap-2">
          {chips.map((chip) => (
            <li key={chip.key}>
              <Link
                href={scopeHref(basePath, { q: query, categoria: category, ...filtersToParams(chip.without) })}
                aria-label={`Remover filtro: ${chip.label}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-secondary px-3 text-xs font-medium text-secondary-foreground transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                {chip.label}
                <X className="size-3" aria-hidden="true" />
              </Link>
            </li>
          ))}
          <li>
            <Link href={clearHref} className="px-1 text-xs font-medium text-primary underline-offset-4 hover:underline">
              Limpar tudo
            </Link>
          </li>
        </ul>
      ) : null}

      {cards.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-xl border border-border bg-card px-6 py-14 text-center">
          <SearchX className="size-8 text-muted-foreground" aria-hidden="true" />
          <p className="max-w-sm text-sm text-muted-foreground text-pretty">
            {filtered
              ? "Nenhum anúncio corresponde a esses filtros. Tente ampliar a faixa de preço ou remover algum filtro."
              : "Nenhum anúncio corresponde à sua busca."}
          </p>
          <Button
            render={<Link href={filtered ? clearHref : basePath} />}
            variant="outline"
            size="sm"
          >
            {filtered ? "Limpar filtros" : "Ver todos os anúncios"}
          </Button>
        </div>
      ) : (
        <div className={gridClass}>
          {cards.map((card) => (
            <ProductCard key={card.key} card={card} />
          ))}
        </div>
      )}

      <Pagination
        page={page}
        pages={pages}
        total={realTotal + demoTotal}
        basePath={basePath}
        params={{ q: query, categoria: category, ...filtersToParams(filters) }}
      />
    </div>
  )
}
