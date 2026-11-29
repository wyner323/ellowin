import Image from 'next/image'
import Link from 'next/link'
import {
  Clock,
  Check,
  Lock,
  Package,
  Scale,
  Search,
  TrendingUp,
  Undo2,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CategoryArt } from '@/components/category-art'
import { GameIcon } from '@/components/games/game-icon'
import { ProductCard } from '@/components/marketplace/product-card'
import { categories } from '@/lib/catalog'
import { buildHeroStats, categoryCardInfo } from '@/lib/home-stats'
import { getCategoryStats, getListedGames, getMarketStats } from '@/lib/market-stats'
import { getStorefrontCards } from '@/lib/marketplace'
import { formatCents } from '@/lib/money'

/**
 * Abertura da home: uma frase e a busca grande. Os anúncios aparecem logo abaixo (`FeaturedListings`), ainda na primeira
 * tela: quem chega quer ver o que está à venda antes de ler uma promessa. Os jogos com anúncio ficam na faixa mais abaixo.
 */
export async function Hero() {
  const stats = await getMarketStats()
  const heroStats = buildHeroStats(stats)

  return (
    <section className="border-b border-border bg-gradient-to-b from-accent/60 to-background">
      <div className="mx-auto flex w-full max-w-6xl flex-col items-start gap-5 px-4 py-9 lg:py-12">
        <h1 className="animate-in fade-in slide-in-from-bottom-2 max-w-3xl text-3xl leading-tight font-bold text-balance fill-mode-both duration-500 sm:text-4xl">
          Compre e venda itens de jogo com o pagamento retido até a entrega
        </h1>
        <p className="max-w-xl text-base leading-relaxed text-muted-foreground text-pretty">
          Contas, moedas, gift cards, recargas por ID e boosting. O valor só vai para o vendedor depois que você confirma que
          recebeu.
        </p>

        <form action="/busca" role="search" className="relative flex w-full max-w-2xl items-center gap-2">
          <Search className="pointer-events-none absolute left-4 size-5 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            name="q"
            placeholder="Qual jogo ou produto você procura?"
            aria-label="Buscar anúncios"
            className="h-12 rounded-xl pl-11 text-base"
          />
          <Button type="submit" size="lg" className="h-12 shrink-0 rounded-xl px-6">
            Buscar
          </Button>
        </form>

        {heroStats.length > 0 ? (
          <dl className="flex flex-wrap gap-x-8 gap-y-3 pt-1">
            {heroStats.map((stat) => (
              <div key={stat.label} className="flex flex-col">
                <dt className="font-display text-xl font-bold text-gold-text">{stat.value}</dt>
                <dd className="text-xs text-muted-foreground">{stat.label}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </section>
  )
}

const GUARANTEES: { icon: LucideIcon; title: string; text: string; href: string }[] = [
  { icon: Lock, title: "Pagamento retido", text: "O vendedor só recebe depois que você confirma.", href: "/ajuda#como-protege" },
  { icon: Clock, title: "Prazo no anúncio", text: "Cada anúncio mostra o prazo de entrega do vendedor.", href: "/ajuda#prazo-de-entrega" },
  { icon: Undo2, title: "Reembolso se não entregar", text: "Passou do prazo sem entrega, o valor volta para o seu saldo.", href: "/ajuda#prazo-de-entrega" },
  { icon: Scale, title: "Disputa com moderação", text: "Algo diferente do anúncio? A moderação analisa o caso.", href: "/ajuda#quando-abrir-disputa" },
]

/** Faixa de proteção logo abaixo dos anúncios: só o que o sistema faz, cada ponto com o link da resposta na central de ajuda. */
export function GuaranteeStrip() {
  return (
    <section aria-label="Como a compra é protegida" className="mx-auto w-full max-w-6xl px-4">
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {GUARANTEES.map(({ icon: Icon, title, text, href }) => (
          <li key={title}>
            <Link
              href={href}
              className="flex h-full items-start gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-success/10 text-success">
                <Icon className="size-[1.15rem]" aria-hidden="true" />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-semibold">{title}</span>
                <span className="text-xs leading-relaxed text-muted-foreground">{text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

export async function CategoryGrid() {
  const categoryStats = await getCategoryStats()

  return (
    <section className="mx-auto w-full max-w-6xl px-4 py-14" id="catalogos">
      <div className="flex flex-col gap-2">
        <h2 className="text-2xl font-bold sm:text-3xl">Catálogos da Ellowin</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Contas, moedas, itens, gift cards, recargas e mais, todas com pagamento
          intermediado e o nível do vendedor visível.
        </p>
      </div>

      <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-5">
        {categories.map((category) => {
          const info = categoryCardInfo(categoryStats[category.slug])
          return (
          <Link
            key={category.slug}
            href={`/catalogo/${category.slug}`}
            className="group flex flex-col overflow-hidden rounded-xl border border-border bg-card transition-all duration-300 hover:-translate-y-1 hover:border-primary hover:shadow-lg"
          >
            <div className="relative aspect-[4/3] overflow-hidden bg-accent">
              <CategoryArt
                category={category}
                sizes="(max-width: 640px) 100vw, 20vw"
                imageClassName="transition-transform duration-500 group-hover:scale-110"
              />
            </div>
            <div className="flex flex-1 flex-col gap-2 p-4">
              <h3 className="text-base font-semibold">{category.name}</h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {category.tagline}
              </p>
              <div className="mt-auto flex items-center justify-between pt-3">
                <span className="text-xs text-muted-foreground">{info.countLabel}</span>
                {info.fromCents !== null ? (
                  <span className="text-xs font-semibold text-gold-text">
                    a partir de {formatCents(info.fromCents)}
                  </span>
                ) : null}
              </div>
            </div>
          </Link>
          )
        })}
      </div>
    </section>
  )
}

export async function GameStrip() {
  const listedGames = await getListedGames(10)
  if (listedGames.length === 0) return null

  return (
    <section className="border-y border-border bg-muted/40">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-2 px-4 py-6">
        <span className="mr-2 text-sm font-semibold">Jogos com anúncios</span>
        {listedGames.map((game) => (
          <Link
            key={game.slug}
            href={`/jogos/${game.slug}`}
            className="flex items-center gap-2 rounded-full border border-border bg-card py-1 pl-1.5 pr-3 text-xs text-muted-foreground transition-all duration-200 hover:-translate-y-0.5 hover:border-primary hover:text-primary hover:shadow-sm"
          >
            <GameIcon name={game.name} slug={game.slug} size="sm" />
            {game.name}
          </Link>
        ))}
      </div>
    </section>
  )
}

export async function FeaturedListings() {
  // Produtos reais do banco na frente, anúncios de demonstração completando.
  const cards = await getStorefrontCards({ limit: 8 })

  return (
    <section className="mx-auto w-full max-w-6xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-2">
          <h2 className="text-2xl font-bold sm:text-3xl">Anúncios em destaque</h2>
          <p className="text-sm text-muted-foreground">
            Os anúncios mais recentes da Ellowin.
          </p>
        </div>
        <span className="flex items-center gap-4 text-sm">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <TrendingUp className="size-4 text-primary" aria-hidden="true" />
            Atualizado agora
          </span>
          <Link href="/busca" className="font-medium text-primary hover:underline">
            Ver todos
          </Link>
        </span>
      </div>

      <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {cards.slice(0, 8).map((card) => (
          <ProductCard key={card.key} card={card} />
        ))}
      </div>
    </section>
  )
}

const steps = [
  { icon: Search, title: 'Escolha um anúncio', description: 'Veja vendedor, avaliações e prazo antes de pagar.' },
  { icon: Lock, title: 'Pague com saldo', description: 'O valor fica em custódia na Ellowin; o vendedor ainda não recebe nada.' },
  { icon: Package, title: 'Receba a entrega', description: 'Automática, ou dentro do prazo que o vendedor informou no anúncio.' },
  { icon: Check, title: 'Confira e confirme', description: 'Só então o vendedor recebe. Algo errado? Abra uma disputa.' },
]

export function HowItWorks() {
  return (
    <section id="como-funciona" className="border-y border-border bg-muted/40 py-12">
      <div className="mx-auto w-full max-w-6xl px-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-2xl font-bold sm:text-3xl">Como comprar</h2>
          <div className="relative h-24 w-24 shrink-0 sm:h-28 sm:w-28">
            <Image src="/images/mascote/ello-sorrindo.png" alt="" fill sizes="112px" className="object-contain" />
          </div>
        </div>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((step, index) => (
            <li
              key={step.title}
              className="group relative flex flex-col gap-2 rounded-xl border border-border bg-card p-5 transition-all duration-300 hover:-translate-y-1 hover:border-primary/40 hover:shadow-lg"
            >
              <span className="absolute top-3 right-4 font-display text-2xl font-bold text-secondary" aria-hidden="true">
                {index + 1}
              </span>
              <step.icon className="size-6 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-semibold">{step.title}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">{step.description}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

/** Convite para vender, entre "Como comprar" e a explicação dos níveis: o vendedor sabe que a porta é aqui. */
export function SellBand() {
  return (
    <section className="mx-auto w-full max-w-6xl px-4 py-10" aria-label="Vender na Ellowin">
      <div className="flex flex-col gap-4 rounded-2xl border border-border bg-gradient-to-r from-primary/20 to-card p-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-bold">Tem estoque para vender?</h2>
          <p className="text-sm text-muted-foreground">
            Cadastre sua loja, peça aprovação nas categorias restritas e comece a anunciar.
          </p>
        </div>
        <Button render={<Link href="/vender" />} size="lg" className="shrink-0">
          Quero vender
        </Button>
      </div>
    </section>
  )
}

export function TrustSection() {
  return (
    <section id="seguranca" className="mx-auto w-full max-w-6xl px-4 py-14">
      <div className="flex flex-col gap-8 rounded-2xl border border-border bg-card p-8 lg:flex-row lg:items-center">
        <div className="flex flex-1 flex-col gap-4">
          <h2 className="text-2xl font-bold text-balance">
            Cada vendedor tem um nível de cadastro
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            O nível aparece em todo anúncio e mostra quantas etapas do cadastro o
            vendedor concluiu. Para comprar ou vender, é preciso ter CPF válido e
            e-mail confirmado.
          </p>
          <Button
            render={<Link href="/vender" />}
            className="self-start"
          >
            Começar meu cadastro de vendedor
          </Button>
        </div>

        <ul className="flex flex-1 flex-col gap-3">
          {[
            { level: 1, label: 'E-mail confirmado' },
            { level: 2, label: 'Telefone informado' },
            { level: 3, label: 'CPF e documento enviados' },
            { level: 4, label: 'Dados de saque cadastrados' },
          ].map((item) => (
            <li
              key={item.level}
              className="group flex items-center gap-3 rounded-lg border border-border bg-background p-3 transition-all duration-200 hover:border-primary/40 hover:bg-accent/40"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-gold text-xs font-bold text-gold-foreground transition-transform duration-200 group-hover:scale-110">
                N{item.level}
              </span>
              <span className="flex-1 text-sm font-medium">{item.label}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
