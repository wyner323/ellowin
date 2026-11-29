import Link from "next/link"
import { getCategory } from "@/lib/catalog"
import { cn } from "@/lib/utils"

/**
 * Abas por tipo na página de um jogo ("Todos · Contas · Moedas e gold · Boosting"), cada uma com a quantidade REAL de anúncios à
 * venda daquele jogo naquele tipo. São links (`?categoria=`), então funcionam sem JavaScript e o filtro vai para a URL. Só aparece
 * quando o jogo tem anúncios em mais de um tipo: com um só, a aba não ajudaria ninguém.
 */
export function GameTypeTabs({
  basePath,
  counts,
  active,
}: {
  basePath: string
  counts: { categorySlug: string; count: number }[]
  /** slug do tipo escolhido; indefinido = "Todos" */
  active?: string
}) {
  const tabs = counts
    .map((c) => ({ ...c, name: getCategory(c.categorySlug)?.name }))
    .filter((t): t is { categorySlug: string; count: number; name: string } => Boolean(t.name))
  if (tabs.length < 2) return null
  const total = tabs.reduce((sum, t) => sum + t.count, 0)

  const item = (href: string, label: string, count: number, current: boolean) => (
    <li key={href}>
      <Link
        href={href}
        aria-current={current ? "true" : undefined}
        className={cn(
          "inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
          current ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
        )}
      >
        {label}
        <span className="rounded-full bg-secondary px-1.5 text-[0.7rem] font-semibold text-secondary-foreground">{count}</span>
      </Link>
    </li>
  )

  return (
    <nav aria-label="Tipos de anúncio deste jogo" className="-mb-px overflow-x-auto">
      <ul className="flex min-w-max gap-1">
        {item(basePath, "Todos", total, !active)}
        {tabs.map((t) => item(`${basePath}?categoria=${t.categorySlug}`, t.name, t.count, active === t.categorySlug))}
      </ul>
    </nav>
  )
}
