import Link from "next/link"
import { ChevronDown } from "lucide-react"
import { GameIcon } from "@/components/games/game-icon"

/**
 * Item "Contas de jogos" do cabeçalho com um painel dos jogos que têm anúncio de verdade. Abre ao passar o mouse e também com o
 * foco do teclado (CSS `group-hover`/`group-focus-within`, sem JavaScript): o próprio item continua sendo um link para a categoria,
 * então quem não abre o painel não perde nada. Sem nenhum jogo com anúncio, vira só o link.
 */
export function GamesMenu({
  href,
  label,
  games,
  className,
}: {
  href: string
  label: string
  games: { slug: string; name: string }[]
  className?: string
}) {
  if (games.length === 0) {
    return (
      <Link href={href} className={className}>
        {label}
      </Link>
    )
  }

  return (
    <div className="group relative">
      <Link href={href} className={`${className ?? ""} inline-flex items-center gap-1`}>
        {label}
        <ChevronDown className="size-3.5" aria-hidden="true" />
      </Link>
      <div className="invisible absolute top-full left-0 z-50 pt-2 opacity-0 transition-opacity duration-150 group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100">
        <div className="w-[32rem] max-w-[90vw] rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg">
          <p className="px-2 pb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Jogos com anúncios</p>
          <ul className="grid grid-cols-2 gap-1">
            {games.map((game) => (
              <li key={game.slug}>
                <Link
                  href={`/jogos/${game.slug}`}
                  className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm font-medium transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                >
                  <GameIcon name={game.name} slug={game.slug} size="sm" />
                  <span className="truncate">{game.name}</span>
                </Link>
              </li>
            ))}
          </ul>
          <Link
            href="/jogos"
            className="mt-2 flex items-center justify-center rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
          >
            Ver todos os jogos
          </Link>
        </div>
      </div>
    </div>
  )
}
