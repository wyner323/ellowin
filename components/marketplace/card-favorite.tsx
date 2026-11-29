"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { Heart, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { toggleFavorite } from "@/app/actions/favorites"
import { cn } from "@/lib/utils"

const base =
  "absolute top-2 right-2 z-10 flex size-9 items-center justify-center rounded-full bg-background/85 text-muted-foreground backdrop-blur-sm transition-colors hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-70"

/**
 * Coração de favoritos no canto da capa do card. Fica FORA do link do card (um botão dentro de um link não é HTML válido) e por
 * cima dele. Quem não entrou vê um link para o login que volta ao anúncio; quem entrou guarda ou tira na hora, com aviso, e o botão
 * informa o estado a leitores de tela (`aria-pressed`).
 */
export function CardFavorite({
  productId,
  title,
  initial,
  signInHref,
}: {
  productId: number
  title: string
  initial: boolean
  /** nulo quando a pessoa está logada; senão, o caminho de login que volta para o anúncio */
  signInHref: string | null
}) {
  const [favorite, setFavorite] = useState(initial)
  const [pending, start] = useTransition()

  if (signInHref) {
    return (
      <Link href={signInHref} aria-label={`Entrar para guardar nos favoritos: ${title}`} className={base}>
        <Heart className="size-[1.1rem]" aria-hidden="true" />
      </Link>
    )
  }

  return (
    <button
      type="button"
      aria-pressed={favorite}
      aria-label={favorite ? `Remover dos favoritos: ${title}` : `Guardar nos favoritos: ${title}`}
      disabled={pending}
      className={cn(base, favorite && "text-destructive hover:text-destructive")}
      onClick={() =>
        start(async () => {
          const result = await toggleFavorite(productId)
          if (result.ok && typeof result.favorite === "boolean") {
            setFavorite(result.favorite)
            toast.success(result.message ?? (result.favorite ? "Guardado." : "Removido."))
          } else {
            toast.error(result.error ?? "Não foi possível alterar os favoritos.")
          }
        })
      }
    >
      {pending ? (
        <Loader2 className="size-[1.1rem] animate-spin" aria-hidden="true" />
      ) : (
        <Heart className={cn("size-[1.1rem]", favorite && "fill-current")} aria-hidden="true" />
      )}
    </button>
  )
}
