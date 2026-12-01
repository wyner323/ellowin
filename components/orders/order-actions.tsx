"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { CheckCircle2, Loader2, PackageCheck, XCircle } from "lucide-react"
import { cancelOrder, confirmReceipt, markDelivered } from "@/app/actions/orders"
import { CannedReplies } from "@/components/seller/canned-replies"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { DELIVERY_TEMPLATES, appendReply } from "@/lib/canned-replies"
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
import { MAX_DELIVERY_PAYLOAD } from "@/lib/text-limits"

/**
 * Ações de um pedido, filtradas por papel:
 * - vendedor registra a entrega enquanto o pedido aguarda entrega;
 * - comprador confirma o recebimento e libera a custódia;
 * - ambos podem cancelar antes de qualquer entrega.
 */
export function OrderActions({
  orderId,
  status,
  isBuyer,
  isSeller,
}: {
  orderId: number
  status: string
  isBuyer: boolean
  isSeller: boolean
}) {
  const router = useRouter()
  const [payload, setPayload] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function run(action: () => Promise<{ ok: boolean; error?: string; message?: string }>) {
    setError(null)
    start(async () => {
      const result = await action()
      if (!result.ok) {
        const message = result.error ?? "Não foi possível concluir a ação."
        setError(message)
        toast.error(message)
        return
      }
      if (result.message) toast.success(result.message)
      router.refresh()
    })
  }

  const canCancel = status === "aguardando_entrega" && (isBuyer || isSeller)

  return (
    <div className="flex flex-col gap-4">
      {isSeller && status === "aguardando_entrega" ? (
        <div className="flex flex-col gap-2">
          <label htmlFor="payload" className="text-sm font-medium">
            Dados da entrega
          </label>
          <CannedReplies label="Modelos" replies={DELIVERY_TEMPLATES} onPick={(text) => setPayload((current) => appendReply(current, text))} disabled={pending} />
          <Textarea
            id="payload"
            value={payload}
            onChange={(e) => setPayload(e.target.value)}
            placeholder="Login, senha, código de resgate ou instruções combinadas com o comprador."
            rows={4}
            maxLength={MAX_DELIVERY_PAYLOAD}
            disabled={pending}
          />
          <Button
            onClick={() => run(() => markDelivered({ orderId, payload }))}
            disabled={pending || payload.trim().length < 4}
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <PackageCheck className="size-4" />
            )}
            Registrar entrega
          </Button>
        </div>
      ) : null}

      {isBuyer && status === "entregue" ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            Confira os dados recebidos antes de confirmar. A confirmação libera o
            pagamento ao vendedor e não pode ser desfeita.
          </p>
          <AlertDialog>
            <AlertDialogTrigger
              render={
                <Button disabled={pending}>
                  {pending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="size-4" />
                  )}
                  Confirmar recebimento
                </Button>
              }
            />
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Confirmar recebimento?</AlertDialogTitle>
                <AlertDialogDescription>
                  O pagamento é liberado para o vendedor imediatamente e essa ação não
                  pode ser desfeita.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Voltar</AlertDialogCancel>
                <AlertDialogAction onClick={() => run(() => confirmReceipt(orderId))}>
                  Confirmar recebimento
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      ) : null}

      {canCancel ? (
        <AlertDialog>
          <AlertDialogTrigger
            render={
              <Button variant="outline" disabled={pending}>
                {pending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <XCircle className="size-4" />
                )}
                Cancelar pedido
              </Button>
            }
          />
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Cancelar este pedido?</AlertDialogTitle>
              <AlertDialogDescription>
                O valor pago volta para o saldo do comprador e o pedido é encerrado.
                Essa ação não pode ser desfeita.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Voltar</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={() => run(() => cancelOrder(orderId))}
              >
                Cancelar pedido
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
