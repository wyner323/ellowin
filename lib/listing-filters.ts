import { DELIVERY_TIME_OPTIONS, INSTANT_DELIVERY_TIME } from "@/lib/delivery"
import type { AttributeField } from "@/lib/game-attributes"
import { formatCents, parseToCents } from "@/lib/money"

/**
 * Filtros e ordenação das listas de anúncios (/catalogo, /jogos, /busca).
 *
 * Tudo vive na URL (links compartilháveis, Voltar funciona) e é lido no
 * servidor. Este arquivo é puro: sem banco, para poder ser testado e importado
 * de qualquer lado.
 */

export const LISTING_PAGE_SIZE = 24

export const SORT_OPTIONS = [
  /** Só existe na busca por texto (em /busca com `q`); nas demais listas não há termo para pontuar. */
  { value: "relevancia", label: "Mais relevantes" },
  { value: "recentes", label: "Mais recentes" },
  { value: "menor-preco", label: "Menor preço" },
  { value: "maior-preco", label: "Maior preço" },
  { value: "avaliados", label: "Melhor avaliados" },
  { value: "vendidos", label: "Mais vendidos" },
] as const

export type ListingSort = (typeof SORT_OPTIONS)[number]["value"]

export const DELIVERY_FILTER_OPTIONS = [
  { value: "qualquer", label: "Qualquer prazo" },
  { value: "imediata", label: "Entrega automática" },
  { value: "24h", label: "Até 24 horas" },
] as const

export type DeliveryFilter = (typeof DELIVERY_FILTER_OPTIONS)[number]["value"]

/**
 * Faixas de preço prontas da lista (um clique em vez de digitar mín. e máx.). Cada uma é só um atalho para `min`/`max` da URL:
 * o servidor continua lendo os dois campos, então nada de novo precisa existir no banco.
 */
export const PRICE_RANGES = [
  { key: "ate-50", label: "Até R$ 50", minCents: null, maxCents: 5_000 },
  { key: "50-150", label: "R$ 50 a R$ 150", minCents: 5_000, maxCents: 15_000 },
  { key: "150-300", label: "R$ 150 a R$ 300", minCents: 15_000, maxCents: 30_000 },
  { key: "300-mais", label: "Acima de R$ 300", minCents: 30_000, maxCents: null },
] as const

/** A faixa pronta que o filtro atual equivale exatamente, ou null (sem preço, ou um preço digitado à mão). */
export function activePriceRange(f: Pick<ListingFilters, "minPriceCents" | "maxPriceCents">) {
  return PRICE_RANGES.find((r) => r.minCents === f.minPriceCents && r.maxCents === f.maxPriceCents) ?? null
}

/** Níveis de vendedor existentes: 1 (todos) a 5. */
export const MAX_SELLER_LEVEL = 5

/** Teto aceito num campo de preço, só para barrar lixo digitado (R$ 1.000.000). */
const MAX_PRICE_CENTS = 100_000_000

export type ListingFilters = {
  sort: ListingSort
  /** Ordem usada quando a URL não escolhe uma ("relevancia" na busca por texto, "recentes" no resto). */
  defaultSort: ListingSort
  minPriceCents: number | null
  maxPriceCents: number | null
  delivery: DeliveryFilter
  /** 1 = sem filtro. */
  minLevel: number
  onlyReviewed: boolean
  /** Atributos do jogo (só em /jogos/[slug]): chave → valor da opção. */
  attrs: Record<string, string>
}

export const DEFAULT_LISTING_FILTERS: ListingFilters = {
  sort: "recentes",
  defaultSort: "recentes",
  minPriceCents: null,
  maxPriceCents: null,
  delivery: "qualquer",
  minLevel: 1,
  onlyReviewed: false,
  attrs: {},
}

type RawParams = Record<string, string | string[] | undefined>

function first(raw: string | string[] | undefined): string | undefined {
  return Array.isArray(raw) ? raw[0] : raw
}

function parsePrice(raw: string | string[] | undefined): number | null {
  const value = first(raw)
  if (!value || value.length > 14) return null
  const cents = parseToCents(value)
  if (cents === null || cents > MAX_PRICE_CENTS) return null
  return cents
}

export function parseListingFilters(
  params: RawParams,
  /** Campos do jogo da página; sem eles, `a_*` na URL é ignorado. */
  attributeFields: AttributeField[] = [],
  /** "relevancia" só na busca por texto: é o que habilita essa ordem (e a torna a padrão). */
  defaultSort: ListingSort = "recentes",
): ListingFilters {
  const sortRaw = first(params.ordem)
  const requested = SORT_OPTIONS.find((o) => o.value === sortRaw)?.value
  // Sem termo de busca não há o que pontuar: "relevancia" na URL vira a ordem padrão.
  const sort =
    requested && (requested !== "relevancia" || defaultSort === "relevancia")
      ? requested
      : defaultSort

  const deliveryRaw = first(params.entrega)
  const delivery =
    DELIVERY_FILTER_OPTIONS.find((o) => o.value === deliveryRaw)?.value ??
    DEFAULT_LISTING_FILTERS.delivery

  const levelRaw = first(params.nivel)
  const level = levelRaw && /^\d$/.test(levelRaw) ? Number(levelRaw) : 1
  const minLevel = Math.min(Math.max(level, 1), MAX_SELLER_LEVEL)

  let minPriceCents = parsePrice(params.min)
  let maxPriceCents = parsePrice(params.max)
  // Faixa invertida (min > max) é erro de digitação comum: troca em vez de zerar a lista.
  if (minPriceCents !== null && maxPriceCents !== null && minPriceCents > maxPriceCents) {
    ;[minPriceCents, maxPriceCents] = [maxPriceCents, minPriceCents]
  }

  const attrs: Record<string, string> = {}
  for (const field of attributeFields) {
    const value = first(params[`a_${field.key}`])
    if (value && field.options.some((o) => o.value === value)) attrs[field.key] = value
  }

  return {
    sort,
    defaultSort,
    minPriceCents,
    maxPriceCents,
    delivery,
    minLevel,
    onlyReviewed: first(params.avaliados) === "1",
    attrs,
  }
}

/** Filtros que restringem a lista (a ordenação não conta). */
export function activeFilterCount(f: ListingFilters): number {
  return (
    (f.minPriceCents !== null || f.maxPriceCents !== null ? 1 : 0) +
    (f.delivery !== "qualquer" ? 1 : 0) +
    (f.minLevel > 1 ? 1 : 0) +
    (f.onlyReviewed ? 1 : 0) +
    Object.keys(f.attrs).length
  )
}

export type ActiveFilterChip = { key: string; label: string; /** o filtro como fica depois de tirar este chip */ without: ListingFilters }

/**
 * Um chip por filtro ativo ("Até R$ 50", "Entrega automática", "Rank: Imortal"), cada um com a lista SEM ele: a tela vira um
 * link para `without` e o chip some com um clique, sem abrir o painel. A ordenação não é filtro e não aparece.
 */
export function activeFilterChips(f: ListingFilters, attributeFields: AttributeField[] = []): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = []
  if (f.minPriceCents !== null || f.maxPriceCents !== null) {
    const label =
      activePriceRange(f)?.label ??
      (f.minPriceCents !== null && f.maxPriceCents !== null
        ? `${formatCents(f.minPriceCents)} a ${formatCents(f.maxPriceCents)}`
        : f.minPriceCents !== null
          ? `A partir de ${formatCents(f.minPriceCents)}`
          : `Até ${formatCents(f.maxPriceCents as number)}`)
    chips.push({ key: "preco", label, without: { ...f, minPriceCents: null, maxPriceCents: null } })
  }
  if (f.delivery !== "qualquer") {
    const label = DELIVERY_FILTER_OPTIONS.find((o) => o.value === f.delivery)?.label ?? f.delivery
    chips.push({ key: "entrega", label, without: { ...f, delivery: "qualquer" } })
  }
  if (f.minLevel > 1) chips.push({ key: "nivel", label: `Nível ${f.minLevel} ou mais`, without: { ...f, minLevel: 1 } })
  if (f.onlyReviewed) chips.push({ key: "avaliados", label: "Com avaliações", without: { ...f, onlyReviewed: false } })
  for (const [key, value] of Object.entries(f.attrs)) {
    const field = attributeFields.find((a) => a.key === key)
    const option = field?.options.find((o) => o.value === value)
    const rest = { ...f.attrs }
    delete rest[key]
    chips.push({ key: `a_${key}`, label: field && option ? `${field.label}: ${option.label}` : `${key}: ${value}`, without: { ...f, attrs: rest } })
  }
  return chips
}

/** Vitrine "limpa": sem filtro e na ordem padrão. Só nela os anúncios de demonstração entram. */
export function isDefaultView(f: ListingFilters): boolean {
  return activeFilterCount(f) === 0 && f.sort === f.defaultSort
}

function centsToParam(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace(".", ",")
}

/** Parâmetros de URL (sem os valores padrão) para links de paginação e "limpar". */
export function filtersToParams(f: ListingFilters): Record<string, string | undefined> {
  return {
    ordem: f.sort !== f.defaultSort ? f.sort : undefined,
    min: f.minPriceCents !== null ? centsToParam(f.minPriceCents) : undefined,
    max: f.maxPriceCents !== null ? centsToParam(f.maxPriceCents) : undefined,
    entrega: f.delivery !== "qualquer" ? f.delivery : undefined,
    nivel: f.minLevel > 1 ? String(f.minLevel) : undefined,
    avaliados: f.onlyReviewed ? "1" : undefined,
    ...Object.fromEntries(Object.entries(f.attrs).map(([key, value]) => [`a_${key}`, value])),
  }
}

/** Link para a mesma lista sem filtros, mantendo o recorte (busca e categoria). */
export function scopeHref(basePath: string, scope: Record<string, string | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(scope)) if (value) search.set(key, value)
  const qs = search.toString()
  return qs ? `${basePath}?${qs}` : basePath
}

/**
 * A janela de uma página sobre a lista "reais, depois demonstração": quantos
 * reais buscar no banco (e a partir de onde) e onde começa a fatia de demonstração.
 */
export function listingWindow(realTotal: number, offset: number, limit: number) {
  return {
    realOffset: Math.min(offset, realTotal),
    realLimit: Math.max(0, Math.min(limit, realTotal - offset)),
    demoStart: Math.max(0, offset - realTotal),
  }
}

/** Prazos em texto livre de anúncios criados antes do conjunto fechado de `lib/delivery.ts`. */
const LEGACY_FAST_DELIVERY_TIMES = ["imediata", "ate 2h", "ate 6h", "ate 12h", "ate 24h"]

/**
 * Como o filtro de prazo vira condição: `automatic` (a entrega é automática,
 * lido de `product.deliveryType`, que é confiável) e/ou os rótulos de
 * `product.deliveryTime` aceitos. `null` = sem filtro.
 */
export function deliveryRuleFor(
  filter: DeliveryFilter,
): { automatic: true; labels: string[] } | null {
  if (filter === "qualquer") return null
  if (filter === "imediata") return { automatic: true, labels: [] }
  return {
    automatic: true,
    labels: [
      INSTANT_DELIVERY_TIME,
      ...DELIVERY_TIME_OPTIONS.filter((o) => o.hours <= 24).map((o) => o.label),
      ...LEGACY_FAST_DELIVERY_TIMES,
    ],
  }
}
