/**
 * Tabela de atributos do anúncio (rank, região, plataforma...), dentro da coluna de compra: o comprador compara o que está
 * levando ao lado do preço, sem rolar a página. Só mostra o que o vendedor declarou nos campos fechados do jogo
 * (`product.attributes`, validados por `sanitizeAttributes`); sem atributos, nada aparece.
 */
export function ProductFacts({ attributes }: { attributes: { key: string; label: string; value: string }[] }) {
  if (attributes.length === 0) return null
  return (
    <section aria-label="Detalhes do anúncio" className="rounded-xl border border-border bg-card px-4 py-1">
      <dl className="grid grid-cols-[auto_1fr] text-sm">
        {attributes.map((a) => (
          <div key={a.key} className="col-span-2 grid grid-cols-subgrid border-b border-border py-2.5 last:border-b-0">
            <dt className="pr-4 text-muted-foreground">{a.label}</dt>
            <dd className="text-right font-medium">{a.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
