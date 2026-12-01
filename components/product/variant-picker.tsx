"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { toast } from "sonner"
import { Check, Clock, Gift, KeyRound, Loader2, Lock, Minus, Package, Plus, Repeat, ShieldCheck, Star, Wallet, Zap } from "lucide-react"
import { purchase } from "@/app/actions/orders"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { useIdempotencyKey } from "@/components/use-idempotency-key"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { BuyerField, PackIcon } from "@/lib/category-rules"
import { stockHint } from "@/lib/card-info"
import { formatCents } from "@/lib/money"
import { maxSelectableQuantity } from "@/lib/purchase-limits"
import { cn } from "@/lib/utils"

type Variant = {
  id: number
  label: string
  priceCents: number
  stock: number
  deliveryNote: string | null
}

/** Ícone decorativo no alto do bloco de pacote (a moeda é desenhada, os demais são ícones do tema). */
function PackGlyph({ icon }: { icon: PackIcon }) {
  if (icon === "coin") {
    return (
      <span
        aria-hidden="true"
        className="mb-1 size-7 rounded-full bg-gradient-to-br from-gold to-gold/70 shadow-[inset_0_-3px_0_oklch(0_0_0_/_0.12)]"
      />
    )
  }
  const Icon = icon === "gift" ? Gift : icon === "repeat" ? Repeat : icon === "key" ? KeyRound : Package
  return (
    <span aria-hidden="true" className="mb-1 flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
      <Icon className="size-4" />
    </span>
  )
}

/**
 * Seleção do item específico, no estilo GGMax: o comprador escolhe uma das
 * opções do anúncio e cada uma tem preço e estoque próprios.
 *
 * O servidor recalcula o preço cobrado; o preço exibido vai junto só como
 * confirmação do que o comprador viu (a compra é recusada se ele mudou).
 */
export function VariantPicker({
  variants,
  isAuthenticated,
  isOwnProduct,
  availableCents,
  buyerFields = [],
  automaticDelivery = false,
  deliveryTime = null,
  packs = false,
  packIcon = "box",
  popularVariantId = null,
}: {
  variants: Variant[]
  isAuthenticated: boolean
  isOwnProduct: boolean
  availableCents: number
  /** dados que a categoria pede ao comprador antes de pagar (ID do jogador...) */
  buyerFields?: BuyerField[]
  /** Entrega automática: a faixa do topo diz que os dados chegam no pedido, assim que o pagamento é feito. */
  automaticDelivery?: boolean
  /** Prazo do anúncio (entrega manual), mostrado na faixa do topo. */
  deliveryTime?: string | null
  /** Itens como blocos lado a lado (moedas, recargas, gift cards...); falso = lista (contas...). */
  packs?: boolean
  /** Ícone decorativo do bloco de pacote (moeda, presente...). */
  packIcon?: PackIcon
  /** Item com mais vendas concluídas (`getPopularVariantId`); recebe o selo "Mais vendido". */
  popularVariantId?: number | null
}) {
  const router = useRouter()
  const inStock = variants.filter((v) => v.stock > 0)
  const [selectedId, setSelectedId] = useState<number | null>(inStock[0]?.id ?? null)
  const [error, setError] = useState<string | null>(null)
  const [needs, setNeeds] = useState<"email" | "profile" | null>(null)
  const [pending, start] = useTransition()
  // Uma chave por tentativa de compra: duplo clique ou nova tentativa de rede viram UMA compra (lib/idempotency.ts).
  const idempotency = useIdempotencyKey()
  const [info, setInfo] = useState<Record<string, string>>({})
  const [wantedQuantity, setWantedQuantity] = useState(1)
  const pathname = usePathname()
  const missingField = buyerFields.find((f) => f.required && !(info[f.key] ?? "").trim())

  const selected = variants.find((v) => v.id === selectedId) ?? null
  // Quantidade: nunca acima do estoque do item escolhido nem do teto por compra (trocar de item reajusta sozinho).
  const maxQuantity = selected ? maxSelectableQuantity(selected.stock) : 0
  const quantity = Math.min(Math.max(wantedQuantity, 1), Math.max(maxQuantity, 1))
  const totalCents = selected ? selected.priceCents * quantity : 0
  const insufficient = selected ? availableCents < totalCents : false

  function buy() {
    if (!selected || pending) return
    setError(null)
    const key = idempotency.current()

    start(async () => {
      const result = await purchase(selected.id, selected.priceCents, buyerFields.length > 0 ? info : undefined, quantity, key)
      idempotency.reset() // a tentativa terminou (deu certo ou foi recusada): a próxima, deliberada, usa outra chave
      if (!result.ok) {
        setError(result.error ?? "Não foi possível concluir a compra.")
        setNeeds(result.field === "email" || result.field === "profile" ? result.field : null)
        // O vendedor mudou o preço: recarrega a página pra mostrar o valor atual.
        if (result.field === "price") router.refresh()
        toast.error(result.error ?? "Não foi possível concluir a compra.")
        return
      }
      toast.success(result.message ?? "Compra realizada.")
      // Várias unidades = vários pedidos: leva à lista; uma só, direto ao pedido.
      router.push(result.orderIds && result.orderIds.length > 1 ? "/pedidos" : `/pedidos/${result.orderId}`)
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <p
        className={cn(
          "flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold",
          automaticDelivery ? "bg-success/10 text-success" : "bg-secondary text-secondary-foreground",
        )}
      >
        {automaticDelivery ? (
          <>
            <Zap className="size-4 shrink-0" aria-hidden="true" />
            Entrega automática: os dados chegam no pedido
          </>
        ) : (
          <>
            <Clock className="size-4 shrink-0" aria-hidden="true" />
            {deliveryTime ? `Entrega: ${deliveryTime}` : "Pagamento retido até você confirmar"}
          </>
        )}
      </p>

      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="pb-2 text-sm font-semibold">{packs ? "Escolha o pacote" : "Escolha o item"}</legend>
        <div className={packs ? "grid grid-cols-2 gap-2" : "flex flex-col gap-2"}>

        {variants.map((variant) => {
          const disabled = variant.stock < 1
          const active = variant.id === selectedId

          const low = stockHint(variant.stock)

          if (packs) {
            return (
              <label
                key={variant.id}
                className={cn(
                  "relative flex min-w-0 cursor-pointer flex-col gap-1 rounded-xl border p-3 transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
                  active ? "border-primary bg-primary/5 ring-2 ring-primary" : "border-border bg-card hover:border-primary/60",
                  disabled && "cursor-not-allowed opacity-55 hover:border-border",
                )}
              >
                <input
                  type="radio"
                  name="variant"
                  value={variant.id}
                  checked={active}
                  disabled={disabled}
                  onChange={() => setSelectedId(variant.id)}
                  className="sr-only"
                />
                {active ? (
                  <span className="absolute top-2 right-2 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground" aria-hidden="true">
                    <Check className="size-3" />
                  </span>
                ) : null}
                {variant.id === popularVariantId ? (
                  <span className="absolute -top-2.5 left-3 inline-flex items-center gap-1 rounded-full bg-gold px-2 py-0.5 text-[0.65rem] font-semibold text-gold-foreground">
                    <Star className="size-3" aria-hidden="true" />
                    Mais vendido
                  </span>
                ) : null}
                <PackGlyph icon={packIcon} />
                <span className="pr-6 text-sm font-semibold break-words">{variant.label}</span>
                <span className="font-display text-base font-bold text-gold-text">{formatCents(variant.priceCents)}</span>
                <span className="text-xs text-muted-foreground">
                  {disabled ? "Esgotado" : (low ?? "Em estoque")}
                  {variant.deliveryNote ? ` · ${variant.deliveryNote}` : ""}
                </span>
              </label>
            )
          }

          return (
            <label
              key={variant.id}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
                active
                  ? "border-primary bg-primary/5"
                  : "border-border bg-card hover:border-primary/60",
                disabled && "cursor-not-allowed opacity-55 hover:border-border",
              )}
            >
              <input
                type="radio"
                name="variant"
                value={variant.id}
                checked={active}
                disabled={disabled}
                onChange={() => setSelectedId(variant.id)}
                className="sr-only"
              />
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded-full border",
                  active ? "border-primary bg-primary text-primary-foreground" : "border-border",
                )}
                aria-hidden="true"
              >
                {active ? <Check className="size-3" /> : null}
              </span>

              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium break-words">{variant.label}</span>
                <span className="text-xs text-muted-foreground">
                  {disabled
                    ? "Esgotado"
                    : variant.stock === 1
                      ? "1 unidade disponível"
                      : `${variant.stock} unidades disponíveis`}
                  {variant.deliveryNote ? ` · ${variant.deliveryNote}` : ""}
                </span>
              </span>

              <span className="shrink-0 font-display text-sm font-bold text-gold-text">
                {formatCents(variant.priceCents)}
              </span>
            </label>
          )
        })}
        </div>
      </fieldset>

      <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/40 p-4">
        {isAuthenticated && !isOwnProduct && selected && maxQuantity > 1 ? (
          <div className="flex items-center justify-between gap-3">
            <span id="quantidade-rotulo" className="text-sm font-medium">
              Quantidade
            </span>
            <div role="group" aria-labelledby="quantidade-rotulo" className="grid h-10 w-36 grid-cols-[2.5rem_1fr_2.5rem] overflow-hidden rounded-lg border border-input bg-background">
              <button
                type="button"
                aria-label="Diminuir quantidade"
                disabled={pending || quantity <= 1}
                onClick={() => setWantedQuantity(quantity - 1)}
                className="flex items-center justify-center bg-muted transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Minus className="size-4" aria-hidden="true" />
              </button>
              <output aria-live="polite" className="flex items-center justify-center text-sm font-semibold">
                {quantity}
              </output>
              <button
                type="button"
                aria-label="Aumentar quantidade"
                disabled={pending || quantity >= maxQuantity}
                onClick={() => setWantedQuantity(quantity + 1)}
                className="flex items-center justify-center bg-muted transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}

        <div className="flex items-baseline justify-between">
          <span className="text-sm text-muted-foreground">
            {quantity > 1 && selected ? `Total (${quantity} × ${formatCents(selected.priceCents)})` : "Total"}
          </span>
          <span className="font-display text-2xl font-bold text-gold-text">
            {selected ? formatCents(totalCents) : "—"}
          </span>
        </div>
        {quantity > 1 ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Cada unidade vira um pedido separado, com a sua própria custódia, entrega e confirmação.
          </p>
        ) : null}

        <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
          O valor fica retido em custódia. O vendedor só recebe depois que você
          confirmar a entrega.
        </p>

        {isAuthenticated && !isOwnProduct && inStock.length > 0 && buyerFields.length > 0 ? (
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3">
            <p className="text-xs leading-relaxed text-muted-foreground">
              O vendedor precisa destes dados para entregar. Só ele e a moderação veem, junto com o pedido.
            </p>
            {buyerFields.map((field) => (
              <div key={field.key} className="flex flex-col gap-1.5">
                <label htmlFor={`buyer-${field.key}`} className="text-xs font-medium">
                  {field.label}
                  {field.required ? "" : " (opcional)"}
                </label>
                <Input
                  id={`buyer-${field.key}`}
                  value={info[field.key] ?? ""}
                  onChange={(event) => setInfo((current) => ({ ...current, [field.key]: event.target.value }))}
                  maxLength={field.maxLength}
                  placeholder={field.placeholder}
                  autoComplete="off"
                  disabled={pending}
                />
              </div>
            ))}
          </div>
        ) : null}

        {!isAuthenticated ? (
          <Button render={<Link href="/entrar" />} className="w-full">
            <Lock className="size-4" />
            Entrar para comprar
          </Button>
        ) : isOwnProduct ? (
          <p className="rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground">
            Este é o seu anúncio. Você não pode comprá-lo.
          </p>
        ) : inStock.length === 0 ? (
          <Button disabled className="w-full">
            Sem estoque
          </Button>
        ) : insufficient ? (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-destructive">
              Saldo disponível de {formatCents(availableCents)} — insuficiente para
              {quantity > 1 ? "esta quantidade" : "este item"}.
            </p>
            <Button render={<Link href="/carteira" />} variant="outline" className="w-full">
              <Wallet className="size-4" />
              Adicionar saldo
            </Button>
          </div>
        ) : (
          <AlertDialog>
            <AlertDialogTrigger
              render={
                <Button disabled={pending || !selected || Boolean(missingField)} className="w-full">
                  {pending ? <Loader2 className="size-4 animate-spin" /> : null}
                  Comprar agora
                </Button>
              }
            />
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Confirmar compra?</AlertDialogTitle>
                <AlertDialogDescription>
                  {selected
                    ? quantity > 1
                      ? `${quantity} × ${selected.label}, ${formatCents(totalCents)} no total (${quantity} pedidos separados). `
                      : `${selected.label} por ${formatCents(selected.priceCents)}. `
                    : ""}
                  O valor sai do seu saldo agora e fica em custódia até você confirmar
                  o recebimento.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Voltar</AlertDialogCancel>
                <AlertDialogAction onClick={buy}>Confirmar compra</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}

        {isAuthenticated && !isOwnProduct ? (
          <p className="text-center text-xs text-muted-foreground">
            Saldo disponível: {formatCents(availableCents)}
          </p>
        ) : null}

        {error ? (
          <div role="alert" className="flex flex-col gap-2">
            <p className="text-xs text-destructive">{error}</p>
            {needs ? (
              <Button
                render={
                  <Link
                    href={`${needs === "email" ? "/verificar-email" : "/completar-cadastro"}?next=${encodeURIComponent(pathname)}`}
                  />
                }
                variant="outline"
                className="w-full"
              >
                {needs === "email" ? "Confirmar meu email" : "Completar meu cadastro"}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
