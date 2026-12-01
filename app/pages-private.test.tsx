import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createTestDb, type TestDb } from "@/lib/test-db"
import { htmlToText, renderHtml } from "@/lib/test-render"
import { encryptField, hashField } from "@/lib/secret-box"
import { maskStockItem } from "@/lib/delivery-stock-lines"
import PainelEstoquePage from "@/app/painel/vendedor/produtos/[id]/estoque/page"
import { creditAvailable, withTransaction } from "@/lib/wallet"

/**
 * As telas que exigem login — pedidos, disputa, carteira, painel do vendedor,
 * moderação — renderizadas de verdade. O foco é o controle de acesso: quem não
 * está logado vai para o login, quem não é parte do pedido recebe 404, nota
 * interna de disputa não chega às partes, só o administrador abre as telas de
 * administração e os dados de entrega só aparecem decifrados para quem pode.
 */

const holder = vi.hoisted(() => ({
  db: null as unknown as TestDb["db"],
  pool: null as unknown as TestDb["pool"],
  userId: null as string | null,
}))

vi.mock("@/lib/db", () => ({
  get db() {
    return holder.db
  },
  pool: {
    query: (text: string, params?: unknown[]) => holder.pool.query(text, params),
    connect: () => holder.pool.connect(),
  },
}))
vi.mock("@/lib/auth", () => ({
  googleEnabled: true,
  auth: { api: { getSession: async () => (holder.userId ? { user: { id: holder.userId } } : null) } },
}))
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-nonce": "nonce-de-teste" }),
  cookies: async () => ({ get: () => undefined }),
}))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND")
  },
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`)
  },
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next/server", () => ({ after: () => {} }))
vi.mock("next/cache", () => ({ revalidatePath: () => {} }))
vi.mock("@/lib/notify", () => ({ notifyOrder: () => {}, notifyQuestion: () => {}, notificationsLive: () => false }))
vi.mock("@/components/site-header", () => ({ SiteHeader: () => null }))
vi.mock("@/components/site-footer", () => ({ SiteFooter: () => null }))

import PedidosPage from "@/app/pedidos/page"
import PedidoPage from "@/app/pedidos/[id]/page"
import DisputaPage from "@/app/pedidos/[id]/disputa/page"
import CarteiraPage from "@/app/carteira/page"
import ContaPage from "@/app/conta/page"
import EntrarPage from "@/app/entrar/page"
import CadastroPage from "@/app/cadastro/page"
import PainelVendedorLayout from "@/app/painel/vendedor/layout"
import PainelVendedorPage from "@/app/painel/vendedor/page"
import PainelAnalisesPage from "@/app/painel/vendedor/analises/page"
import PainelVendasPage from "@/app/painel/vendedor/vendas/page"
import AvaliacoesPage from "@/app/painel/vendedor/avaliacoes/page"
import FavoritosPage from "@/app/favoritos/page"
import EditarEmLotePage from "@/app/painel/vendedor/produtos/lote/page"
import MeusProdutosPage from "@/app/painel/vendedor/produtos/page"
import AdminLayout from "@/app/admin/layout"
import CasoDisputaPage from "@/app/admin/disputas/[id]/page"
import ConferenciaPage from "@/app/admin/conferencia/page"
import EntregaAutomaticaPage from "@/app/admin/entrega-automatica/page"
import CategoriasAdminPage from "@/app/admin/categorias/page"
import EstoqueAdminPage from "@/app/admin/estoque/page"
import CategoriasVendedorPage from "@/app/painel/vendedor/categorias/page"
import CargosPage from "@/app/admin/usuarios/page"
import FilaDisputasPage from "@/app/admin/disputas/page"
import FilaDenunciasPage from "@/app/admin/denuncias/page"

let t: TestDb

beforeAll(async () => {
  t = await createTestDb()
  holder.db = t.db
  holder.pool = t.pool
}, 60_000)

afterAll(async () => {
  await t.close()
})

const KEY = Buffer.alloc(32, 7).toString("base64")

let productId: number
let variantId: number

beforeEach(async () => {
  holder.userId = null
  process.env.DELIVERY_ENCRYPTION_KEY = KEY
  await t.query(
    `TRUNCATE "dispute_message", "order_message", "wallet_transaction", "dispute", "review", "order", "product_variant", "product", "wallet", "seller_application", "profile", "user" RESTART IDENTITY CASCADE`,
  )
  await t.query(`SELECT setval(pg_get_serial_sequence('"order"', 'id'), 100)`)
  const user = (id: string, name: string, display: string | null, role = "user") =>
    t.query(`INSERT INTO "user" ("id", "name", "email", "displayName", "role", "emailVerified") VALUES ($1, $2, $1 || '@teste.dev', $3, $4, true)`, [id, name, display, role])
  await user("ana", "Ana Maria da Silva", "AnaGames")
  await user("comprador", "Carlos Pereira Lima", "CarlosPlay")
  await user("outro", "Outro Usuario", "OutroUser")
  await user("mod", "Moderadora Legal", "ModX", "moderator")
  await user("adm", "Admin Legal", "AdmX", "admin")
  await t.query(`INSERT INTO "seller_application" ("userId", "storeName", "storeSlug", "level", "status") VALUES ('ana', 'Loja da Ana', 'loja-da-ana', 4, 'aprovado')`)
  const p = await t.query(`INSERT INTO "product" ("sellerId", "slug", "title", "categorySlug", "game") VALUES ('ana', 'conta-valorant', 'Conta Valorant', 'contas', 'Valorant') RETURNING "id"`)
  productId = p.rows[0].id as number
  const v = await t.query(`INSERT INTO "product_variant" ("productId", "label", "priceCents", "stock") VALUES ($1, 'Imortal', 10000, 3) RETURNING "id"`, [productId])
  variantId = v.rows[0].id as number
})

afterEach(() => {
  delete process.env.DELIVERY_ENCRYPTION_KEY
})

async function addOrder(opts: { buyer?: string; status?: string; title?: string; payload?: string | null } = {}) {
  const { rows } = await t.query(
    `INSERT INTO "order" ("buyerId", "sellerId", "productId", "variantId", "productTitle", "variantLabel", "amountCents", "feeCents", "sellerNetCents", "status")
     VALUES ($1, 'ana', $2, $3, $4, 'Imortal', 10000, 800, 9200, $5) RETURNING "id"`,
    [opts.buyer ?? "comprador", productId, variantId, opts.title ?? "Conta Valorant", opts.status ?? "entregue"],
  )
  const id = rows[0].id as number
  if (opts.payload) {
    await t.query(`UPDATE "order" SET "deliveryPayload" = $2 WHERE "id" = $1`, [id, encryptField(opts.payload, `order:${id}`)])
  }
  return id
}

async function addDispute(orderId: number) {
  const { rows } = await t.query(
    `INSERT INTO "dispute" ("orderId", "openedBy", "reason", "description", "status", "firstContactDueAt", "sellerResponseDueAt", "resolutionDueAt")
     VALUES ($1, 'comprador', 'diferente', 'A conta veio diferente', 'em_analise', now() + interval '1 day', now() + interval '2 days', now() + interval '3 days') RETURNING "id"`,
    [orderId],
  )
  const id = rows[0].id as number
  await t.query(`INSERT INTO "dispute_message" ("disputeId", "authorId", "authorRole", "body", "internal") VALUES ($1, 'comprador', 'buyer', 'Relato do comprador', false)`, [id])
  await t.query(`INSERT INTO "dispute_message" ("disputeId", "authorId", "authorRole", "body", "internal") VALUES ($1, 'mod', 'moderator', 'NOTA INTERNA suspeita de golpe', true)`, [id])
  return id
}

const as = (id: string | null) => {
  holder.userId = id
}
const props = <T,>(p: T) => ({ params: Promise.resolve(p) })
const sp = <T,>(q: T) => ({ searchParams: Promise.resolve(q) })
const render = async (node: Promise<React.ReactNode> | React.ReactNode) => renderHtml(await node)
const txt = async (node: Promise<React.ReactNode> | React.ReactNode) => htmlToText(await render(node))

/* ---------------------------------------------------------------------------
 * Quem não está logado vai para o login
 * ------------------------------------------------------------------------ */

describe("sem login", () => {
  it("telas privadas redirecionam para /entrar", async () => {
    const id = await addOrder()
    await expect(PedidosPage(sp({}))).rejects.toThrow("NEXT_REDIRECT:/entrar")
    await expect(PedidoPage(props({ id: String(id) }))).rejects.toThrow("NEXT_REDIRECT:/entrar")
    await expect(DisputaPage(props({ id: String(id) }))).rejects.toThrow("NEXT_REDIRECT:/entrar")
    await expect(CarteiraPage(sp({}))).rejects.toThrow("NEXT_REDIRECT:/entrar")
    await expect(ContaPage()).rejects.toThrow("NEXT_REDIRECT:/entrar")
    await expect(PainelVendedorPage()).rejects.toThrow("NEXT_REDIRECT:/entrar")
    await expect(PainelVendedorLayout({ children: null })).rejects.toThrow("NEXT_REDIRECT:/entrar")
  })

  it("moderação: sem login (ou comum) o layout manda para a home; as telas pedem cargo", async () => {
    await expect(AdminLayout({ children: null })).rejects.toThrow("NEXT_REDIRECT:/")
    as("comprador")
    await expect(AdminLayout({ children: null })).rejects.toThrow("NEXT_REDIRECT:/")
    await expect(CasoDisputaPage(props({ id: "1" }))).rejects.toThrow("Acesso restrito à moderação")
  })

  it("login e cadastro, já logado, levam para /conta", async () => {
    as("comprador")
    await expect(EntrarPage(sp({}))).rejects.toThrow("NEXT_REDIRECT:/conta")
    await expect(CadastroPage()).rejects.toThrow("NEXT_REDIRECT:/conta")
  })

  it("entrar e cadastro, sem login, abrem normalmente", async () => {
    expect(await txt(EntrarPage(sp({})))).toContain("Continuar com Google")
    expect(await render(CadastroPage())).toContain('id="conteudo"')
  })
})

/* ---------------------------------------------------------------------------
 * Pedidos
 * ------------------------------------------------------------------------ */

describe("lista de pedidos", () => {
  it("o comprador vê só os próprios pedidos", async () => {
    await addOrder({ title: "Meu Pedido Visível" })
    await addOrder({ buyer: "outro", title: "Pedido Alheio Secreto" })
    as("comprador")
    const t1 = await txt(PedidosPage(sp({})))
    expect(t1).toContain("Meu Pedido Visível")
    expect(t1).not.toContain("Pedido Alheio Secreto")
  })

  it("mostra a loja pelo nome público, nunca o nome legal do vendedor", async () => {
    await addOrder()
    as("comprador")
    const t1 = await txt(PedidosPage(sp({})))
    expect(t1).toContain("Loja da Ana")
    expect(t1).not.toContain("Ana Maria da Silva")
  })

  it("filtro de status chega da URL", async () => {
    await addOrder({ title: "Pedido Entregue", status: "entregue" })
    await addOrder({ title: "Pedido Cancelado", status: "cancelado" })
    as("comprador")
    const t1 = await txt(PedidosPage(sp({ status: "cancelado" })))
    expect(t1).toContain("Pedido Cancelado")
    expect(t1).not.toContain("Pedido Entregue")
  })
})

describe("detalhe do pedido", () => {
  it("id que não é número: 404", async () => {
    as("comprador")
    await expect(PedidoPage(props({ id: "abc" }))).rejects.toThrow("NEXT_NOT_FOUND")
    await expect(PedidoPage(props({ id: "1.5" }))).rejects.toThrow("NEXT_NOT_FOUND")
  })

  it("quem não é parte (nem moderação) recebe 404, inclusive para pedido inexistente", async () => {
    const id = await addOrder({ payload: "login: segredo123" })
    as("outro")
    await expect(PedidoPage(props({ id: String(id) }))).rejects.toThrow("NEXT_NOT_FOUND")
    await expect(PedidoPage(props({ id: "99999" }))).rejects.toThrow("NEXT_NOT_FOUND")
    as("ana") // vendedora de OUTRO pedido? não: é a dona deste; abaixo testamos outro vendedor
  })

  it("dado de entrega ilegível não derruba a página: o comprador ainda vê as ações de proteção", async () => {
    const id = await addOrder({ status: "entregue", payload: "login: abc123" })
    // o que está gravado deixa de decifrar (chave ausente): antes isso derrubava a página inteira
    await t.query(`UPDATE "order" SET "deliveryPayload" = $2 WHERE "id" = $1`, [id, "enc:v1:a:b:c"])
    as("comprador")
    const text = await txt(PedidoPage(props({ id: String(id) })))
    expect(text).toContain("Não foi possível exibir os dados da entrega")
    expect(text).toContain("Confirmar recebimento")
    expect(text).toContain("Tenho um problema com este pedido")
    expect(text).not.toContain("enc:v1:")
  })

  it("outro vendedor, mesmo com loja, não abre pedido alheio", async () => {
    await t.query(`INSERT INTO "user" ("id", "name", "email") VALUES ('bia', 'Bia', 'bia@teste.dev')`)
    await t.query(`INSERT INTO "seller_application" ("userId", "storeName", "storeSlug", "status") VALUES ('bia', 'Loja Bia', 'loja-bia', 'aprovado')`)
    const id = await addOrder()
    as("bia")
    await expect(PedidoPage(props({ id: String(id) }))).rejects.toThrow("NEXT_NOT_FOUND")
  })

  it("comprador e vendedor veem os dados de entrega DECIFRADOS", async () => {
    const id = await addOrder({ payload: "login: abc123 senha: segredo123" })
    for (const who of ["comprador", "ana"]) {
      as(who)
      const t1 = await txt(PedidoPage(props({ id: String(id) })))
      expect(t1).toContain("Dados da entrega")
      expect(t1).toContain("login: abc123 senha: segredo123")
      expect(t1).not.toContain("enc:v1:")
    }
  })

  it("moderação abre qualquer pedido, mas só lê os dados de entrega se houver disputa aberta", async () => {
    const id = await addOrder({ payload: "login: abc123" })
    as("mod")
    const semDisputa = await txt(PedidoPage(props({ id: String(id) })))
    expect(semDisputa).toContain("Conta Valorant")
    expect(semDisputa).not.toContain("Dados da entrega")
    expect(semDisputa).not.toContain("login: abc123")

    const disputeId = await addDispute(id)
    const comDisputa = await txt(PedidoPage(props({ id: String(id) })))
    expect(comDisputa).toContain("login: abc123")

    await t.query(`UPDATE "dispute" SET "status" = 'resolvida_vendedor' WHERE "id" = $1`, [disputeId])
    expect(await txt(PedidoPage(props({ id: String(id) })))).not.toContain("login: abc123")
  })

  it("sem dados de entrega, a seção não aparece", async () => {
    const id = await addOrder({ status: "aguardando_entrega" })
    as("comprador")
    expect(await txt(PedidoPage(props({ id: String(id) })))).not.toContain("Dados da entrega")
  })

  it("comprador vê a loja; vendedor vê o apelido do comprador; nunca o nome legal nem o email", async () => {
    const id = await addOrder()
    as("comprador")
    const comprador = await txt(PedidoPage(props({ id: String(id) })))
    expect(comprador).toContain("Loja da Ana")
    as("ana")
    const vendedor = await txt(PedidoPage(props({ id: String(id) })))
    expect(vendedor).toContain("CarlosPlay")
    for (const t1 of [comprador, vendedor]) {
      expect(t1).not.toContain("Carlos Pereira Lima")
      expect(t1).not.toContain("Ana Maria da Silva")
      expect(t1).not.toContain("@teste.dev")
    }
  })

  it("título do produto com HTML é escapado", async () => {
    const id = await addOrder({ title: "<img src=x onerror=alert(1)>" })
    as("comprador")
    const html = await render(PedidoPage(props({ id: String(id) })))
    expect(html).not.toContain("<img src=x")
  })
})

describe("proteger a conta recebida", () => {
  it("conta de jogo entregue: o comprador vê o passo a passo; o vendedor, pedido concluído e outras categorias não", async () => {
    const id = await addOrder({ status: "entregue", payload: "login: abc123" })
    as("comprador")
    const buyer = await txt(PedidoPage(props({ id: String(id) })))
    expect(buyer).toContain("Proteja a conta antes de confirmar")
    expect(buyer).toContain("Troque a senha")
    expect(buyer).toContain("abra uma disputa antes de confirmar")

    as("ana")
    expect(await txt(PedidoPage(props({ id: String(id) })))).not.toContain("Proteja a conta antes de confirmar")

    as("comprador")
    await t.query(`UPDATE "order" SET "status" = 'concluido' WHERE "id" = $1`, [id])
    expect(await txt(PedidoPage(props({ id: String(id) })))).not.toContain("Proteja a conta antes de confirmar")

    await t.query(`UPDATE "order" SET "status" = 'entregue' WHERE "id" = $1`, [id])
    await t.query(`UPDATE "product" SET "categorySlug" = 'gift-cards' WHERE "id" = $1`, [productId])
    expect(await txt(PedidoPage(props({ id: String(id) })))).not.toContain("Proteja a conta antes de confirmar")
  })
})

describe("disputa do pedido", () => {
  it("pedido sem disputa: 404; estranho: 404", async () => {
    const sem = await addOrder()
    const com = await addOrder({ status: "em_disputa" })
    await addDispute(com)
    as("comprador")
    await expect(DisputaPage(props({ id: String(sem) }))).rejects.toThrow("NEXT_NOT_FOUND")
    as("outro")
    await expect(DisputaPage(props({ id: String(com) }))).rejects.toThrow("NEXT_NOT_FOUND")
  })

  it("as partes NÃO veem a nota interna; a moderação vê", async () => {
    const id = await addOrder({ status: "em_disputa" })
    await addDispute(id)
    for (const who of ["comprador", "ana"]) {
      as(who)
      const t1 = await txt(DisputaPage(props({ id: String(id) })))
      expect(t1).toContain("Relato do comprador")
      expect(t1).not.toContain("NOTA INTERNA")
    }
    as("mod")
    const mod = await txt(DisputaPage(props({ id: String(id) })))
    expect(mod).toContain("Relato do comprador")
    expect(mod).toContain("NOTA INTERNA suspeita de golpe")
  })
})

/* ---------------------------------------------------------------------------
 * Carteira
 * ------------------------------------------------------------------------ */

describe("favoritos", () => {
  it("exige login e volta para a lista depois", async () => {
    as(null)
    await expect(FavoritosPage()).rejects.toThrow("NEXT_REDIRECT:/entrar?next=/favoritos")
  })

  it("lista vazia explica como guardar", async () => {
    as("comprador")
    expect(await txt(FavoritosPage())).toContain("ainda não guardou nenhum anúncio")
  })

  it("mostra só os favoritos da pessoa, com o menor preço de agora; anúncio sem estoque aparece como indisponível", async () => {
    await t.query(`INSERT INTO "favorite" ("userId", "productId", "baselineCents") VALUES ('comprador', $1, 10000)`, [productId])
    const outro = (await t.query(`INSERT INTO "product" ("sellerId", "slug", "title", "categorySlug") VALUES ('ana', 'sem-estoque', 'Anúncio Sem Estoque', 'contas') RETURNING "id"`)).rows[0].id as number
    await t.query(`INSERT INTO "product_variant" ("productId", "label", "priceCents", "stock") VALUES ($1, 'x', 5000, 0)`, [outro])
    await t.query(`INSERT INTO "favorite" ("userId", "productId") VALUES ('comprador', $1), ('outro', $2)`, [outro, productId])

    as("comprador")
    const mine = await txt(FavoritosPage())
    expect(mine).toContain("Conta Valorant")
    expect(mine).toContain("R$")
    expect(mine).toContain("Anúncio Sem Estoque")
    expect(mine).toContain("Indisponível no momento")
    expect(mine).toContain("Loja da Ana")
    expect(mine).not.toContain("Ana Maria da Silva")
    expect(mine).toContain("2 de 200")

    as("outro")
    const theirs = await txt(FavoritosPage())
    expect(theirs).toContain("Conta Valorant")
    expect(theirs).not.toContain("Anúncio Sem Estoque")
  })

  it("sem a tabela (migração pendente) avisa em vez de quebrar", async () => {
    await t.query(`DROP TABLE "favorite" CASCADE`)
    as("comprador")
    expect(await txt(FavoritosPage())).toContain("ainda não estão disponíveis")
  })
})

describe("carteira", () => {
  it("mostra o saldo do usuário e só o extrato dele", async () => {
    await withTransaction((c) => creditAvailable(c, "comprador", 12345, "deposito", "Depósito de teste"))
    await withTransaction((c) => creditAvailable(c, "outro", 99999, "deposito", "Depósito alheio"))
    as("comprador")
    const t1 = await txt(CarteiraPage(sp({})))
    expect(t1).toContain("R$ 123,45")
    expect(t1).toContain("Depósito de teste")
    expect(t1).not.toContain("Depósito alheio")
    expect(t1).not.toContain("R$ 999,99")
  })

  it("depósito de demonstração: ligado por padrão (mostra o formulário); com ELLOWIN_DEMO_DEPOSIT=off a tela só avisa que foi desativado", async () => {
    as("comprador")
    const ligado = await txt(CarteiraPage(sp({})))
    expect(ligado).toContain("Depósito simulado para testar compras")
    expect(ligado).not.toContain("desativado")

    vi.stubEnv("ELLOWIN_DEMO_DEPOSIT", "off")
    try {
      const desligado = await txt(CarteiraPage(sp({})))
      expect(desligado).toContain("O depósito de demonstração está desativado")
      expect(desligado).not.toContain("Depósito simulado para testar compras")
      expect(desligado).not.toContain("Valor em reais\n") // sem o campo de valor do depósito
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

/* ---------------------------------------------------------------------------
 * Painel do vendedor
 * ------------------------------------------------------------------------ */

describe("painel do vendedor", () => {
  it("quem não é vendedor aprovado vai para /vender (layout e página)", async () => {
    as("comprador")
    await expect(PainelVendedorLayout({ children: null })).rejects.toThrow("NEXT_REDIRECT:/vender")
    await expect(PainelVendedorPage()).rejects.toThrow("NEXT_REDIRECT:/vender")
    await t.query(`UPDATE "seller_application" SET "status" = 'em_andamento'`)
    as("ana")
    await expect(PainelVendedorLayout({ children: null })).rejects.toThrow("NEXT_REDIRECT:/vender")
    await expect(PainelVendedorPage()).rejects.toThrow("NEXT_REDIRECT:/vender") // cadastro de loja ainda não aprovado
  })

  it("análises: exigem login e vendedor aprovado; vendedor aprovado vê indicadores, gráficos e as vendas só dele", async () => {
    const search = (periodo?: string) => ({ searchParams: Promise.resolve(periodo ? { periodo } : {}) })
    as(null)
    await expect(PainelAnalisesPage(search())).rejects.toThrow("NEXT_REDIRECT:/entrar")
    as("comprador")
    await expect(PainelAnalisesPage(search())).rejects.toThrow("NEXT_REDIRECT:/vender")

    await addOrder({ title: "Venda das Análises", status: "concluido" })
    as("ana")
    const html = await render(await PainelAnalisesPage(search("7")))
    const text = htmlToText(html)
    expect((html.match(/<main/g) ?? []).length).toBe(1)
    for (const frase of ["Análises de vendas", "Receita líquida", "Pedidos", "Ticket médio", "Conversão", "Receita por dia", "Funil de vendas", "Saúde da operação", "Exportar vendas (CSV)"])
      expect(text, frase).toContain(frase)
    expect(text).toContain("Desempenho por anúncio")
    expect(text).not.toContain("Ana Maria da Silva")
    expect(text).not.toMatch(/undefined|NaN|\[object Object\]/)
    // o seletor de período marca o escolhido e leva o período para a exportação
    expect(html).toContain('aria-current="page"')
    expect(html).toContain("/painel/vendedor/vendas/exportar?periodo=7")
  })

  it("vendedor aprovado passa pelo layout e vê o painel com as vendas dele", async () => {
    await addOrder({ title: "Venda do Painel", status: "concluido" })
    as("ana")
    await expect(PainelVendedorLayout({ children: "ok" })).resolves.toBe("ok")
    const t1 = await txt(PainelVendedorPage())
    expect(t1).toContain("Painel")
    expect(t1).toContain("Meta do mês")
    expect(t1).toContain("Definir meta")
    expect(t1).not.toContain("Ana Maria da Silva")
  })

  it("painel: estoque baixo vira ação pendente (com o item e a quantidade); estoque confortável não", async () => {
    as("ana")
    // o item do teste tem 3 unidades: confortável
    expect(await txt(PainelVendedorPage())).not.toContain("estoque baixo")
    await t.query(`UPDATE "product_variant" SET "stock" = 1 WHERE "id" = $1`, [variantId])
    const t2 = await txt(PainelVendedorPage())
    expect(t2).toContain("1 item com estoque baixo")
    expect(t2).toContain("Imortal (1 un.)")
    expect(t2).toContain("Repor estoque")
    await t.query(`UPDATE "product_variant" SET "stock" = 0 WHERE "id" = $1`, [variantId])
    expect(await txt(PainelVendedorPage())).toContain("Imortal (esgotado)")
  })

  it("meus anúncios: mostra as visitas dos últimos 30 dias de cada anúncio", async () => {
    as("ana")
    await t.query(`INSERT INTO "product_view_daily" ("productId", "day", "views") VALUES ($1, (now() AT TIME ZONE 'America/Sao_Paulo')::date, 42)`, [productId])
    const t3 = await txt(MeusProdutosPage({ searchParams: Promise.resolve({}) }))
    expect(t3).toContain("Visitas (30d)")
    expect(t3).toContain("42")
  })

  describe("duplicar e editar em lote", () => {
    it("Meus anúncios oferece Duplicar em cada anúncio e o atalho para editar em lote", async () => {
      as("ana")
      const page = await txt(MeusProdutosPage({ searchParams: Promise.resolve({}) }))
      expect(page).toContain("Duplicar")
      expect(page).toContain("Editar em lote")
    })

    it("a tela de lote lista os itens ativos do vendedor, com a busca por título", async () => {
      as("ana")
      const page = await txt(EditarEmLotePage(sp({})))
      expect(page).toContain("Editar preço e estoque em lote")
      expect(page).toContain("Imortal")
      expect(page).toContain("Conta Valorant")
      expect(page).toContain("Salvar alterações")
      expect(await txt(EditarEmLotePage(sp({ q: "gift card" })))).toContain("Nenhum item encontrado")
    })

    it("quem não tem anúncios vê a tela vazia, e quem não está logado vai para o login", async () => {
      as("outro")
      expect(await txt(EditarEmLotePage(sp({})))).toContain("ainda não tem itens ativos")
      as(null)
      await expect(EditarEmLotePage(sp({}))).rejects.toThrow("NEXT_REDIRECT:/entrar")
    })
  })

  describe("entrega pela lista de vendas", () => {
    it("pedido a entregar ganha o contador e o botão de entrega; pedido já entregue e de outro vendedor não", async () => {
      as("ana")
      const waiting = await addOrder({ status: "aguardando_entrega", title: "Venda a Entregar" })
      await t.query(`UPDATE "order" SET "deliveryDueAt" = now() + interval '3 hours' WHERE "id" = $1`, [waiting])
      await addOrder({ status: "entregue", title: "Venda Já Entregue" })
      const page = await txt(PainelVendasPage(sp({})))
      expect(page).toContain("Venda a Entregar")
      expect(page).toContain("Entregar agora")
      expect(page).toMatch(/Entregar até \d{2}\/\d{2} \d{2}:\d{2}/)
      expect(page.match(/Entregar agora/g)).toHaveLength(1)
    })

    it("pedido sem prazo avisa para entregar o quanto antes", async () => {
      as("ana")
      await addOrder({ status: "aguardando_entrega" })
      expect(await txt(PainelVendasPage(sp({})))).toContain("Sem prazo definido")
    })
  })

  describe("avaliações recebidas", () => {
    const addReview = async (buyer = "comprador", comment = "Tudo certo na entrega") => {
      const orderId = await addOrder({ buyer, status: "concluido" })
      const r = await t.query(`INSERT INTO "review" ("orderId", "productId", "sellerId", "buyerId", "rating", "comment") VALUES ($1, $2, 'ana', $3, 5, $4) RETURNING "id"`, [orderId, productId, buyer, comment])
      return r.rows[0].id as number
    }

    it("exige login", async () => {
      as(null)
      await expect(AvaliacoesPage(sp({}))).rejects.toThrow()
    })

    it("lista as avaliações com o nome público do comprador e o formulário de resposta", async () => {
      as("ana")
      await addReview()
      const page = await txt(AvaliacoesPage(sp({})))
      expect(page).toContain("Tudo certo na entrega")
      expect(page).toContain("CarlosPlay")
      expect(page).not.toContain("Carlos Pereira Lima")
      expect(page).toContain("Responder (a resposta é pública)")
      expect(page).toContain("Publicar resposta")
      expect(page).toContain("Respostas prontas")
    })

    it("avaliação respondida mostra a resposta e o botão de editar; o filtro 'sem resposta' esconde as respondidas", async () => {
      as("ana")
      const answered = await addReview("comprador", "Avaliação respondida")
      await addReview("outro", "Avaliação pendente")
      await t.query(`INSERT INTO "review_reply" ("reviewId", "sellerId", "body") VALUES ($1, 'ana', 'Obrigado pela compra!')`, [answered])
      const all = await txt(AvaliacoesPage(sp({})))
      expect(all).toContain("Resposta do vendedor")
      expect(all).toContain("Obrigado pela compra!")
      expect(all).toContain("Salvar resposta")
      const pending = await txt(AvaliacoesPage(sp({ filtro: "sem-resposta" })))
      expect(pending).toContain("Avaliação pendente")
      expect(pending).not.toContain("Avaliação respondida")
    })

    it("não mostra avaliações de outro vendedor", async () => {
      await addReview()
      await t.query(`INSERT INTO "user" ("id", "name", "email", "displayName", "emailVerified") VALUES ('vend2', 'Vendedor Dois', 'v2@teste.dev', 'Vend2', true)`)
      await t.query(`INSERT INTO "seller_application" ("userId", "storeName", "storeSlug", "level", "status") VALUES ('vend2', 'Loja 2', 'loja-2', 4, 'aprovado')`)
      as("vend2")
      const page = await txt(AvaliacoesPage(sp({})))
      expect(page).toContain("Nenhuma avaliação recebida ainda")
      expect(page).not.toContain("Tudo certo na entrega")
    })

    it("o vendedor vê o formulário de resposta na página do pedido avaliado; o comprador só vê a resposta", async () => {
      const reviewId = await addReview()
      const orderId = (await t.query(`SELECT "orderId" FROM "review" WHERE "id" = $1`, [reviewId])).rows[0].orderId as number
      await t.query(`INSERT INTO "review_reply" ("reviewId", "sellerId", "body") VALUES ($1, 'ana', 'Resposta pública do vendedor')`, [reviewId])
      as("ana")
      const seller = await txt(PedidoPage(props({ id: String(orderId) })))
      expect(seller).toContain("Resposta pública do vendedor")
      expect(seller).toContain("Salvar resposta")
      as("comprador")
      const buyer = await txt(PedidoPage(props({ id: String(orderId) })))
      expect(buyer).toContain("Resposta pública do vendedor")
      expect(buyer).not.toContain("Salvar resposta")
    })
  })

  describe("estoque de entrega automática", () => {
    const addItem = async (payload: string) => {
      await t.query(
        `INSERT INTO "delivery_stock_item" ("variantId", "sellerId", "payload", "payloadHash", "mask") VALUES ($1, 'ana', $2, $3, $4)`,
        [variantId, encryptField(payload, `stock:${variantId}`), hashField(payload, `stock:${variantId}`), maskStockItem(payload)],
      )
    }

    it("exige login e só abre para o dono", async () => {
      as(null)
      await expect(PainelEstoquePage(props({ id: String(productId) }))).rejects.toThrow()
      as("outro")
      await expect(PainelEstoquePage(props({ id: String(productId) }))).rejects.toThrow()
    })

    it("anúncio manual explica que não tem estoque de itens", async () => {
      as("ana")
      const page = await txt(PainelEstoquePage(props({ id: String(productId) })))
      expect(page).toContain("entrega manual")
      expect(page).not.toContain("Cadastrar itens")
    })

    it("anúncio automático mostra contagem e só a máscara dos itens, nunca o conteúdo", async () => {
      as("ana")
      await t.query(`UPDATE "product" SET "deliveryType" = 'automatica', "categorySlug" = 'gift-cards' WHERE "id" = $1`, [productId])
      await addItem("GIFT-AAAA-1111-ZZ")
      await addItem("GIFT-BBBB-2222-YY")
      const page = await txt(PainelEstoquePage(props({ id: String(productId) })))
      expect(page).toContain("Cadastrar itens")
      expect(page).toContain("GI••••ZZ")
      expect(page).toContain("GI••••YY")
      expect(page).not.toContain("GIFT-AAAA-1111-ZZ")
      expect(page).not.toContain("enc:v1:")
      expect(page).toMatch(/2\s+disponíveis/)
    })

    it("sem a chave de cifra avisa que o cadastro está desligado", async () => {
      as("ana")
      await t.query(`UPDATE "product" SET "deliveryType" = 'automatica', "categorySlug" = 'gift-cards' WHERE "id" = $1`, [productId])
      delete process.env.DELIVERY_ENCRYPTION_KEY
      const page = await txt(PainelEstoquePage(props({ id: String(productId) })))
      expect(page).toContain("armazenamento seguro")
    })

    it("o cartão do anúncio automático em Meus anúncios traz o atalho para o estoque", async () => {
      as("ana")
      await t.query(`UPDATE "product" SET "deliveryType" = 'automatica', "categorySlug" = 'gift-cards' WHERE "id" = $1`, [productId])
      const page = await render(MeusProdutosPage({ searchParams: Promise.resolve({}) }))
      expect(page).toContain(`/painel/vendedor/produtos/${productId}/estoque`)
    })
  })

  it("meus anúncios: nota de qualidade com a dica principal e convite para o modo férias", async () => {
    as("ana")
    const page = await txt(MeusProdutosPage({ searchParams: Promise.resolve({}) }))
    expect(page).toMatch(/Anúncio (completo|bom|incompleto)/)
    expect(page).toMatch(/\d+\/100/)
    expect(page).toContain("Modo férias")
    expect(page).not.toContain("Sua loja está em férias")
  })

  it("meus anúncios: com anúncios em férias mostra o aviso para voltar a vender e o rótulo 'Em férias'", async () => {
    as("ana")
    await t.query(`UPDATE "product" SET "status" = 'ferias' WHERE "id" = $1`, [productId])
    const page = await txt(MeusProdutosPage({ searchParams: Promise.resolve({}) }))
    expect(page).toContain("Sua loja está em férias")
    expect(page).toContain("Voltar a vender")
    expect(page).toContain("Em férias")
  })
})

/* ---------------------------------------------------------------------------
 * Moderação e administração
 * ------------------------------------------------------------------------ */

describe("moderação", () => {
  it("moderador e administrador passam pelo layout", async () => {
    for (const who of ["mod", "adm"]) {
      as(who)
      const html = await render(AdminLayout({ children: <p>conteudo-interno</p> }))
      expect(html).toContain("Moderação Ellowin")
      expect(html).toContain("conteudo-interno")
    }
  })

  it("só administrador vê Conferência e Cargos; moderador é mandado para as disputas", async () => {
    as("mod")
    await expect(ConferenciaPage()).rejects.toThrow("NEXT_REDIRECT:/admin/disputas")
    await expect(CargosPage()).rejects.toThrow("NEXT_REDIRECT:/admin/disputas")
    as("comprador")
    await expect(ConferenciaPage()).rejects.toThrow("NEXT_REDIRECT:/admin/disputas")
    await expect(CargosPage()).rejects.toThrow("NEXT_REDIRECT:/admin/disputas")
    as("adm")
    expect(await txt(CargosPage())).toContain("Cargos")
    expect(await txt(ConferenciaPage())).toContain("Conferência da carteira")
  })

  it("as filas conferem o cargo por conta própria (o layout pode ser pulado numa requisição RSC)", async () => {
    // A fila só pode renderizar para moderador/admin, mesmo chamada sem passar pelo AdminLayout.
    const orderId = await addOrder({ title: "Conta Valorant FILA-SECRETA" })
    await addDispute(orderId)
    const search = { searchParams: Promise.resolve({}) }
    for (const who of [null, "comprador"]) {
      as(who)
      await expect(FilaDisputasPage(search)).rejects.toThrow("NEXT_REDIRECT:/")
      await expect(FilaDenunciasPage(search)).rejects.toThrow("NEXT_REDIRECT:/")
    }
    for (const who of ["mod", "adm"]) {
      as(who)
      expect(await txt(FilaDisputasPage(search))).toContain("FILA-SECRETA")
      expect(await txt(FilaDenunciasPage(search))).toContain("denúncias")
    }
  })

  it("entrega automática: só a equipe vê o acompanhamento, com nome de loja e sem nome legal", async () => {
    for (const who of [null, "comprador"]) {
      as(who)
      await expect(EntregaAutomaticaPage()).rejects.toThrow("NEXT_REDIRECT:/")
    }
    as("mod")
    expect(await txt(EntregaAutomaticaPage())).toContain("Nenhum pedido de entrega automática ainda")

    // 5 pedidos entregues pelo estoque, 1 em disputa: 20% e volume mínimo, então a loja fica "Em atenção".
    for (let i = 0; i < 5; i++) {
      const orderId = await addOrder({ status: "concluido", title: `Gift ${i}` })
      await t.query(`INSERT INTO "delivery_stock_item" ("variantId", "sellerId", "payload", "payloadHash", "mask", "orderId", "soldAt") VALUES ($1, 'ana', NULL, $2, '••••••', $3, now())`, [variantId, `monitor-${i}`, orderId])
      if (i === 0) await addDispute(orderId)
    }
    as("adm")
    const page = await txt(EntregaAutomaticaPage())
    expect(page).toContain("Loja da Ana")
    expect(page).toContain("Em atenção")
    expect(page).toContain("1 vendedor em atenção")
    expect(page).not.toContain("Ana Maria da Silva")
  })

  it("categorias e estoque para análise: só a equipe, mostrando o nome da loja e a máscara, nunca o código", async () => {
    for (const who of [null, "comprador", "ana"]) {
      as(who)
      await expect(CategoriasAdminPage()).rejects.toThrow("NEXT_REDIRECT:/")
      await expect(EstoqueAdminPage()).rejects.toThrow("NEXT_REDIRECT:/")
    }

    await t.query(`INSERT INTO "seller_category_approval" ("userId", "categorySlug", "status", "statement") VALUES ('ana', 'gift-cards', 'pendente', 'Compro no distribuidor X com nota fiscal')`)
    await t.query(`INSERT INTO "stock_batch" ("variantId", "sellerId", "itemCount", "status", "statement") VALUES ($1, 'ana', 1, 'pendente', 'Lote de teste do distribuidor')`, [variantId])
    const batch = (await t.query(`SELECT "id" FROM "stock_batch"`)).rows[0].id as number
    await t.query(
      `INSERT INTO "delivery_stock_item" ("variantId", "sellerId", "payload", "payloadHash", "mask", "batchId") VALUES ($1, 'ana', $2, $3, $4, $5)`,
      [variantId, encryptField("SEGREDO-DO-CODIGO-1234", `stock:${variantId}`), hashField("SEGREDO-DO-CODIGO-1234", `stock:${variantId}`), maskStockItem("SEGREDO-DO-CODIGO-1234"), batch],
    )

    as("mod")
    const categorias = await txt(CategoriasAdminPage())
    expect(categorias).toContain("Gift cards")
    expect(categorias).toContain("Loja da Ana")
    expect(categorias).toContain("Compro no distribuidor X com nota fiscal")
    const estoque = await txt(EstoqueAdminPage())
    expect(estoque).toContain("Lote de teste do distribuidor")
    expect(estoque).toContain("SE••••34")
    expect(estoque).not.toContain("SEGREDO-DO-CODIGO")
  })

  it("categorias do vendedor: pede login e mostra a situação de cada categoria restrita", async () => {
    as(null)
    await expect(CategoriasVendedorPage()).rejects.toThrow("NEXT_REDIRECT:/entrar")
    await t.query(`INSERT INTO "seller_category_approval" ("userId", "categorySlug", "status", "statement", "decidedBy", "decidedAt") VALUES ('ana', 'keys', 'aprovado', 'x', 'mod', now())`)
    await t.query(`INSERT INTO "seller_category_approval" ("userId", "categorySlug", "status", "statement", "decisionNote", "decidedBy", "decidedAt") VALUES ('ana', 'recargas', 'recusado', 'x', 'Sem comprovante', 'mod', now())`)
    as("ana")
    const page = await txt(CategoriasVendedorPage())
    expect(page).toContain("Keys de jogos")
    expect(page).toContain("Aprovado")
    expect(page).toContain("Não aprovado")
    expect(page).toContain("Sem comprovante")
    expect(page).toContain("Pedir aprovação")
  })

  it("pedido: os dados que o comprador informou aparecem para as partes e a moderação, e não para quem não é parte", async () => {
    const orderId = await addOrder({ status: "aguardando_entrega", title: "Recarga Free Fire" })
    await t.query(`UPDATE "product" SET "categorySlug" = 'recargas' WHERE "id" = $1`, [productId])
    await t.query(`INSERT INTO "order_buyer_info" ("orderId", "info") VALUES ($1, '{"playerId":"Fulano#1234","server":"Brasil"}'::jsonb)`, [orderId])
    for (const who of ["comprador", "ana"]) {
      as(who)
      const page = await txt(PedidoPage(props({ id: String(orderId) })))
      expect(page, who).toContain("Dados informados pelo comprador")
      expect(page, who).toContain("Fulano#1234")
      expect(page, who).toContain("Servidor ou região")
    }
    as("outro")
    await expect(PedidoPage(props({ id: String(orderId) }))).rejects.toThrow("NEXT_NOT_FOUND")
  })

  it("a conferência mostra 'Tudo bate' num banco consistente", async () => {
    as("adm")
    expect(await txt(ConferenciaPage())).toContain("Tudo bate")
  })

  it("caso de disputa: a moderação vê as notas internas e os dados das partes", async () => {
    const orderId = await addOrder({ status: "em_disputa" })
    const disputeId = await addDispute(orderId)
    as("mod")
    const t1 = await txt(CasoDisputaPage(props({ id: String(disputeId) })))
    expect(t1).toContain("NOTA INTERNA suspeita de golpe")
    expect(t1).toContain("Relato do comprador")
    expect(t1).toContain("Conta Valorant")
  })

  it("caso de disputa: moderador que é parte do pedido é mandado para a visão de parte, sem notas internas", async () => {
    // "mod" compra o pedido: pela tela da moderação ele leria a nota interna escrita por outro moderador.
    const orderId = await addOrder({ status: "em_disputa", buyer: "mod" })
    const disputeId = await addDispute(orderId)
    await t.query(`UPDATE "dispute_message" SET "authorId" = 'adm' WHERE "internal" = true`)
    as("mod")
    await expect(CasoDisputaPage(props({ id: String(disputeId) }))).rejects.toThrow(`NEXT_REDIRECT:/pedidos/${orderId}/disputa`)
    const parte = await txt(DisputaPage(props({ id: String(orderId) })))
    expect(parte).not.toContain("NOTA INTERNA")
    // outro moderador continua vendo o caso inteiro
    as("adm")
    expect(await txt(CasoDisputaPage(props({ id: String(disputeId) })))).toContain("NOTA INTERNA suspeita de golpe")
  })

  it("caso de disputa: dados de entrega só enquanto a disputa está aberta", async () => {
    const orderId = await addOrder({ status: "em_disputa", payload: "login: abc123 senha: segredo" })
    const disputeId = await addDispute(orderId)
    as("mod")
    expect(await txt(CasoDisputaPage(props({ id: String(disputeId) })))).toContain("login: abc123 senha: segredo")
    await t.query(`UPDATE "dispute" SET "status" = 'cancelada' WHERE "id" = $1`, [disputeId])
    expect(await txt(CasoDisputaPage(props({ id: String(disputeId) })))).not.toContain("segredo")
  })

  it("caso inexistente ou id inválido: 404", async () => {
    as("mod")
    await expect(CasoDisputaPage(props({ id: "999" }))).rejects.toThrow("NEXT_NOT_FOUND")
    await expect(CasoDisputaPage(props({ id: "abc" }))).rejects.toThrow("NEXT_NOT_FOUND")
  })
})
