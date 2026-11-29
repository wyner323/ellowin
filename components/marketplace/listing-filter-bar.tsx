import Link from "next/link"
import { SlidersHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { AttributeField } from "@/lib/game-attributes"
import {
  DELIVERY_FILTER_OPTIONS,
  MAX_SELLER_LEVEL,
  PRICE_RANGES,
  activeFilterCount,
  activePriceRange,
  filtersToParams,
  scopeHref,
  type ListingFilters,
} from "@/lib/listing-filters"
import { cn } from "@/lib/utils"

const fieldClass =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
const labelClass = "text-xs font-semibold tracking-wide text-muted-foreground uppercase"

function centsToField(cents: number | null): string {
  if (cents === null) return ""
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace(".", ",")
}

/**
 * Filtros como um formulário GET: sem JavaScript, o resultado vai para a URL (compartilhável, Voltar funciona) e o servidor
 * refaz a consulta. No computador é um painel lateral sempre aberto, com faixas de preço prontas (um clique); no celular vira
 * o botão "Filtrar e ordenar", que abre e fecha o painel por uma caixa de seleção escondida (CSS, sem script) e já nasce aberto
 * quando há filtro ativo. A ordenação mora no cabeçalho dos resultados (`ListingResults`), e o formulário a preserva.
 */
export function ListingFilterBar({
  basePath,
  query,
  category,
  filters,
  attributeFields = [],
}: {
  basePath: string
  /** Busca por texto (/busca): preservada ao aplicar os filtros. */
  query?: string
  /** Categoria escolhida em /busca (`?categoria=`): preservada ao aplicar os filtros. */
  category?: string
  filters: ListingFilters
  /** Filtros próprios do jogo (rank, região...), só em /jogos/[slug]. */
  attributeFields?: AttributeField[]
}) {
  const active = activeFilterCount(filters)
  const scope = { q: query, categoria: category }
  const clearHref = scopeHref(basePath, scope)
  const hasAnything = active > 0 || filters.sort !== filters.defaultSort
  const currentRange = activePriceRange(filters)

  return (
    <aside aria-label="Filtros" className="lg:sticky lg:top-24 lg:self-start">
      <input id="filtros-abrir" type="checkbox" className="peer sr-only" defaultChecked={hasAnything} />
      <label
        htmlFor="filtros-abrir"
        className="flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50 lg:hidden"
      >
        <SlidersHorizontal className="size-4 text-primary" aria-hidden="true" />
        Filtrar e ordenar
        {active > 0 ? (
          <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
            {active} {active === 1 ? "filtro" : "filtros"}
          </span>
        ) : null}
      </label>

      <form
        method="get"
        action={basePath}
        className="mt-3 hidden flex-col gap-5 rounded-xl border border-border bg-card p-4 peer-checked:flex lg:mt-0 lg:flex"
      >
        {query ? <input type="hidden" name="q" value={query} /> : null}
        {category ? <input type="hidden" name="categoria" value={category} /> : null}
        {filters.sort !== filters.defaultSort ? <input type="hidden" name="ordem" value={filters.sort} /> : null}

        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className={cn(labelClass, "mb-2")}>Preço</legend>
          <ul className="flex flex-wrap gap-1.5">
            {PRICE_RANGES.map((range) => {
              const selected = currentRange?.key === range.key
              const href = scopeHref(basePath, {
                ...scope,
                ...filtersToParams({
                  ...filters,
                  minPriceCents: selected ? null : range.minCents,
                  maxPriceCents: selected ? null : range.maxCents,
                }),
              })
              return (
                <li key={range.key}>
                  <Link
                    href={href}
                    aria-current={selected ? "true" : undefined}
                    className={cn(
                      "inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                      selected
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-foreground hover:border-primary hover:text-primary",
                    )}
                  >
                    {range.label}
                  </Link>
                </li>
              )
            })}
          </ul>
          <div className="flex min-w-0 items-center gap-2">
            <Input
              name="min"
              type="text"
              inputMode="decimal"
              maxLength={12}
              placeholder="De"
              aria-label="Preço mínimo em reais"
              defaultValue={centsToField(filters.minPriceCents)}
              className="h-9"
            />
            <span className="text-xs text-muted-foreground" aria-hidden="true">
              até
            </span>
            <Input
              name="max"
              type="text"
              inputMode="decimal"
              maxLength={12}
              placeholder="Até"
              aria-label="Preço máximo em reais"
              defaultValue={centsToField(filters.maxPriceCents)}
              className="h-9"
            />
          </div>
        </fieldset>

        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="f-entrega" className={labelClass}>
            Entrega
          </label>
          <select id="f-entrega" name="entrega" defaultValue={filters.delivery} className={fieldClass}>
            {DELIVERY_FILTER_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="f-nivel" className={labelClass}>
            Nível do vendedor
          </label>
          <select id="f-nivel" name="nivel" defaultValue={String(filters.minLevel)} className={fieldClass}>
            <option value="1">Qualquer nível</option>
            {Array.from({ length: MAX_SELLER_LEVEL - 1 }, (_, i) => i + 2).map((level) => (
              <option key={level} value={level}>
                Nível {level} ou mais
              </option>
            ))}
          </select>
        </div>

        {attributeFields.map((field) => (
          <div key={field.key} className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`f-a-${field.key}`} className={labelClass}>
              {field.label}
            </label>
            <select
              id={`f-a-${field.key}`}
              name={`a_${field.key}`}
              defaultValue={filters.attrs[field.key] ?? ""}
              className={fieldClass}
            >
              <option value="">Qualquer</option>
              {field.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        ))}

        <label className="relative flex min-h-9 cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="avaliados"
            value="1"
            defaultChecked={filters.onlyReviewed}
            className="size-4 shrink-0 accent-primary"
          />
          Só anúncios com avaliações
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" className="h-9 px-5">
            Aplicar
          </Button>
          {hasAnything ? (
            <Link
              href={clearHref}
              className="rounded-md px-1 py-2 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              Limpar filtros
            </Link>
          ) : null}
        </div>
      </form>
    </aside>
  )
}
