import { sql } from "drizzle-orm"
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core"

/* ---------------------------------------------------------------------------
 * Better Auth tables (nomes e colunas exatamente como o Better Auth espera)
 * ------------------------------------------------------------------------ */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("emailVerified").notNull().default(false),
  image: text("image"),
  /**
   * Apelido público, escolhido pelo próprio usuário — aparece no chat, nas
   * avaliações e nos anúncios no lugar do nome real. `name` continua sendo o
   * nome legal (o mesmo do CPF), usado só internamente e pela moderação.
   */
  displayName: text("displayName"),
  /** Frase curta exibida no perfil público (loja) e nas telas de conta. */
  bio: text("bio"),
  /** Capa da loja pública — só relevante para vendedores aprovados. */
  bannerUrl: text("bannerUrl"),
  /** Uma das chaves de ACCENT_COLORS (lib/accent-colors.ts); null = cor padrão da marca. */
  accentColor: text("accentColor"),
  /** user | moderator | admin */
  role: text("role").notNull().default("user"),
  /** Última atividade autenticada — status online/offline no perfil público. Atualizado (com throttle) em getUserId(). */
  lastActiveAt: timestamp("lastActiveAt", { withTimezone: true }),
  /**
   * Conta anonimizada a pedido do titular (LGPD, direito de exclusão) — ver
   * lib/account-deletion.ts. `name`/`email`/`displayName` viram placeholders,
   * login fica impossível, mas a linha permanece (pedidos e avaliações
   * apontam para ela) e o CPF/documento continuam guardados pelo prazo legal
   * de retenção fiscal e antifraude.
   */
  deletedAt: timestamp("deletedAt", { withTimezone: true }),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("user_display_name_unique_idx").on(sql`lower(${t.displayName})`).where(sql`${t.displayName} is not null`),
  // O e-mail é gravado em minúsculas pelo app, mas a coluna `unique` diferencia caixa: um caminho que não passasse pelo app (Google,
  // script, semente) poderia criar "Ana@x.com" ao lado de "ana@x.com". Migração 0018.
  uniqueIndex("user_email_lower_unique_idx").on(sql`lower(${t.email})`),
])

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
}, (t) => [
  index("session_userId_idx").on(t.userId),
])

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("accountId").notNull(),
  providerId: text("providerId").notNull(),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("accessToken"),
  refreshToken: text("refreshToken"),
  idToken: text("idToken"),
  accessTokenExpiresAt: timestamp("accessTokenExpiresAt", { withTimezone: true }),
  refreshTokenExpiresAt: timestamp("refreshTokenExpiresAt", { withTimezone: true }),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("account_userId_idx").on(t.userId),
])

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
})

/* ---------------------------------------------------------------------------
 * Tabelas do Ellowin
 * ------------------------------------------------------------------------ */

export const profile = pgTable("profile", {
  id: serial("id").primaryKey(),
  userId: text("userId")
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: "cascade" }),
  fullName: text("fullName").notNull(),
  phone: text("phone"),
  cpf: text("cpf"),
  birthDate: text("birthDate"),
  phoneVerified: boolean("phoneVerified").notNull().default(false),
  cpfVerified: boolean("cpfVerified").notNull().default(false),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // Um CPF, uma conta: o app já confere antes de gravar, mas a conferência sozinha deixa duas inscrições simultâneas passarem.
  // Conta excluída (anonimizada) mantém o CPF pelo prazo legal, então o CPF dela continua ocupado. Migração 0018.
  uniqueIndex("profile_cpf_unique_idx").on(t.cpf).where(sql`${t.cpf} is not null`),
])

export const sellerApplication = pgTable("seller_application", {
  id: serial("id").primaryKey(),
  userId: text("userId")
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: "cascade" }),
  storeName: text("storeName"),
  storeSlug: text("storeSlug"),
  category: text("category"),
  description: text("description"),
  documentType: text("documentType"),
  documentNumber: text("documentNumber"),
  documentFrontName: text("documentFrontName"),
  selfieName: text("selfieName"),
  pixKeyType: text("pixKeyType"),
  pixKey: text("pixKey"),
  /** Última vez que a chave Pix mudou — saque fica bloqueado por 24h depois (ver requestWithdrawal). */
  pixKeyChangedAt: timestamp("pixKeyChangedAt", { withTimezone: true }),
  bankHolder: text("bankHolder"),
  acceptedTerms: boolean("acceptedTerms").notNull().default(false),
  currentStep: integer("currentStep").notNull().default(1),
  level: integer("level").notNull().default(1),
  status: text("status").notNull().default("em_andamento"),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("seller_application_store_slug_unique_idx").on(sql`lower(${t.storeSlug})`).where(sql`${t.storeSlug} is not null`),
])

export const otpCode = pgTable("otp_code", {
  id: serial("id").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(),
  destination: text("destination").notNull(),
  code: text("code").notNull(),
  attempts: integer("attempts").notNull().default(0),
  consumedAt: timestamp("consumedAt", { withTimezone: true }),
  expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("otp_code_lookup_idx").on(t.userId, t.channel, t.createdAt),
])

/* ---------------------------------------------------------------------------
 * Marketplace: carteira com custódia (escrow)
 *
 * Todos os valores monetários são inteiros em centavos para evitar erros de
 * ponto flutuante. `heldCents` é o dinheiro em custódia: já saiu do saldo
 * disponível do comprador mas ainda não foi liberado ao vendedor.
 * ------------------------------------------------------------------------ */

export const wallet = pgTable("wallet", {
  id: serial("id").primaryKey(),
  userId: text("userId")
    .notNull()
    .unique()
    .references(() => user.id),
  availableCents: integer("availableCents").notNull().default(0),
  heldCents: integer("heldCents").notNull().default(0),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // Rede de segurança: mesmo que um bug de aplicação tente, o banco recusa saldo negativo.
  check("wallet_available_nonneg", sql`${t.availableCents} >= 0`),
  check("wallet_held_nonneg", sql`${t.heldCents} >= 0`),
])

/** Extrato imutável: uma linha por movimentação, nunca atualizada. */
export const walletTransaction = pgTable("wallet_transaction", {
  id: serial("id").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => user.id),
  orderId: integer("orderId"),
  /** deposito | saque | compra | custodia | venda | reembolso | taxa */
  kind: text("kind").notNull(),
  amountCents: integer("amountCents").notNull(),
  balanceAfterCents: integer("balanceAfterCents").notNull(),
  description: text("description"),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("wallet_tx_user_created_idx").on(t.userId, t.createdAt),
  check("wallet_tx_balance_nonneg", sql`${t.balanceAfterCents} >= 0`),
])

/* ---------------------------------------------------------------------------
 * Marketplace: produtos e variantes
 * ------------------------------------------------------------------------ */

export const product = pgTable("product", {
  id: serial("id").primaryKey(),
  sellerId: text("sellerId")
    .notNull()
    .references(() => user.id),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  categorySlug: text("categorySlug").notNull(),
  game: text("game"),
  description: text("description").notNull().default(""),
  /** automatica | manual */
  deliveryType: text("deliveryType").notNull().default("manual"),
  deliveryTime: text("deliveryTime").notNull().default("ate 24h"),
  /** Só preenchido quando categorySlug = "contas" — ver lib/account-origin.ts. */
  accountOrigin: text("accountOrigin"),
  /**
   * Atributos estruturados do jogo (região, rank...): chave → valor, ambos de um
   * conjunto fechado definido em lib/game-attributes.ts e revalidado no servidor.
   */
  attributes: jsonb("attributes").$type<Record<string, string>>().notNull().default({}),
  /** ativo | pausado */
  status: text("status").notNull().default("ativo"),
  ratingSum: integer("ratingSum").notNull().default(0),
  ratingCount: integer("ratingCount").notNull().default(0),
  salesCount: integer("salesCount").notNull().default(0),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("product_seller_idx").on(t.sellerId),
  index("product_category_idx").on(t.categorySlug),
])

/**
 * Fotos do anúncio, ordenadas. A de menor `sortOrder` é a capa (aparece no
 * card da vitrine). Guardamos só a URL pública do Vercel Blob — o arquivo já
 * chega comprimido do navegador.
 */
export const productImage = pgTable("product_image", {
  id: serial("id").primaryKey(),
  productId: integer("productId")
    .notNull()
    .references(() => product.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  sortOrder: integer("sortOrder").notNull().default(0),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("product_image_product_idx").on(t.productId, t.sortOrder),
])

/** O "item específico" que o comprador escolhe: cada variante tem preço próprio. */
export const productVariant = pgTable("product_variant", {
  id: serial("id").primaryKey(),
  productId: integer("productId")
    .notNull()
    .references(() => product.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  priceCents: integer("priceCents").notNull(),
  stock: integer("stock").notNull().default(0),
  deliveryNote: text("deliveryNote"),
  sortOrder: integer("sortOrder").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("variant_product_idx").on(t.productId),
  check("variant_price_positive", sql`${t.priceCents} > 0`),
  check("variant_stock_nonneg", sql`${t.stock} >= 0`),
])

/**
 * Lote de estoque: cada envio de itens do vendedor (`addStock`) vira um lote com o próprio status. Em categorias que exigem
 * análise (lib/category-rules.ts `stockReview`), o lote nasce `pendente` e só entra à venda quando a moderação o aprova;
 * `quarentena` e `recusado` tiram o resto do lote da venda. Itens antigos (sem lote) valem como aprovados.
 */
export const stockBatch = pgTable("stock_batch", {
  id: serial("id").primaryKey(),
  variantId: integer("variantId")
    .notNull()
    .references(() => productVariant.id, { onDelete: "cascade" }),
  sellerId: text("sellerId")
    .notNull()
    .references(() => user.id),
  itemCount: integer("itemCount").notNull(),
  /** pendente | aprovado | recusado | quarentena */
  status: text("status").notNull().default("aprovado"),
  /** Origem do estoque declarada pelo vendedor neste envio (texto livre, opcional). */
  statement: text("statement"),
  reviewedBy: text("reviewedBy").references(() => user.id),
  reviewedAt: timestamp("reviewedAt", { withTimezone: true }),
  reviewNote: text("reviewNote"),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("stock_batch_status_idx").on(t.status, t.id),
  index("stock_batch_seller_idx").on(t.sellerId),
  check("stock_batch_status_valid", sql`${t.status} in ('pendente', 'aprovado', 'recusado', 'quarentena')`),
  check("stock_batch_count_positive", sql`${t.itemCount} > 0`),
])

/**
 * Estoque de entrega automática (docs/entrega-automatica.md): um código, chave ou login por linha, cifrado em repouso.
 * `payload` só existe enquanto o item está disponível: a compra MOVE o conteúdo para `order.deliveryPayload`
 * (cifrado de novo para o pedido) e zera esta coluna, então o segredo nunca fica em dois lugares. `orderId` nulo =
 * disponível; preenchido = vendido, e um item vendido nunca volta ao estoque (o código já foi exibido).
 * `payloadHash` (HMAC) barra o mesmo item cadastrado duas vezes sem guardar nada legível; `mask` é o que o painel mostra.
 */
export const deliveryStockItem = pgTable("delivery_stock_item", {
  id: serial("id").primaryKey(),
  variantId: integer("variantId")
    .notNull()
    .references(() => productVariant.id, { onDelete: "cascade" }),
  sellerId: text("sellerId")
    .notNull()
    .references(() => user.id),
  payload: text("payload"),
  payloadHash: text("payloadHash").notNull(),
  mask: text("mask").notNull(),
  orderId: integer("orderId")
    .unique()
    .references(() => order.id),
  /** Lote em que o item entrou; nulo = item anterior aos lotes (vale como aprovado). */
  batchId: integer("batchId").references(() => stockBatch.id),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  soldAt: timestamp("soldAt", { withTimezone: true }),
}, (t) => [
  uniqueIndex("delivery_stock_variant_hash_idx").on(t.variantId, t.payloadHash),
  index("delivery_stock_available_idx").on(t.variantId, t.id).where(sql`${t.orderId} is null`),
  index("delivery_stock_seller_idx").on(t.sellerId),
  check("delivery_stock_payload_when_available", sql`(${t.orderId} is null) = (${t.payload} is not null)`),
])

/**
 * Pergunta pública feita no anúncio antes da compra — visível a qualquer
 * visitante, respondida só pelo vendedor dono do anúncio. Reduz o "tenho uma
 * dúvida antes de comprar" sem precisar abrir um pedido/chat.
 */
export const productQuestion = pgTable("product_question", {
  id: serial("id").primaryKey(),
  productId: integer("productId")
    .notNull()
    .references(() => product.id, { onDelete: "cascade" }),
  askerId: text("askerId")
    .notNull()
    .references(() => user.id),
  question: text("question").notNull(),
  answer: text("answer"),
  answeredAt: timestamp("answeredAt", { withTimezone: true }),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("product_question_product_idx").on(t.productId),
])

/**
 * Meta de receita do mês de um vendedor (em centavos). Tabela própria, e não uma coluna de `seller_application`,
 * para o painel poder usá-la sem que as muitas leituras da candidatura dependam da migração.
 */
export const sellerGoal = pgTable("seller_goal", {
  userId: text("userId")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  monthlyGoalCents: integer("monthlyGoalCents").notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("seller_goal_positive", sql`${t.monthlyGoalCents} > 0`),
])

/**
 * Visualizações da página de um anúncio, contadas por dia (dia de Brasília): só um contador agregado, sem IP, sem
 * cookie e sem identificar quem viu. Alimenta a taxa de conversão (visitas → pedidos) no painel do vendedor.
 * Não conta o próprio dono nem robôs (ver lib/product-views.ts).
 */
export const productViewDaily = pgTable("product_view_daily", {
  productId: integer("productId")
    .notNull()
    .references(() => product.id, { onDelete: "cascade" }),
  /** Dia no fuso de Brasília (a data de calendário que o vendedor vê no painel). */
  day: date("day").notNull(),
  views: integer("views").notNull().default(0),
}, (t) => [
  primaryKey({ columns: [t.productId, t.day] }),
])

/* ---------------------------------------------------------------------------
 * Marketplace: pedidos, avaliações e disputas
 * ------------------------------------------------------------------------ */

export const order = pgTable("order", {
  id: serial("id").primaryKey(),
  buyerId: text("buyerId")
    .notNull()
    .references(() => user.id),
  sellerId: text("sellerId")
    .notNull()
    .references(() => user.id),
  productId: integer("productId")
    .notNull()
    .references(() => product.id),
  variantId: integer("variantId")
    .notNull()
    .references(() => productVariant.id),
  /** Snapshots: o pedido preserva o que foi comprado mesmo se o anúncio mudar. */
  productTitle: text("productTitle").notNull(),
  variantLabel: text("variantLabel").notNull(),
  amountCents: integer("amountCents").notNull(),
  feeCents: integer("feeCents").notNull().default(0),
  sellerNetCents: integer("sellerNetCents").notNull().default(0),
  /** aguardando_entrega | entregue | concluido | em_disputa | reembolsado | cancelado */
  status: text("status").notNull().default("aguardando_entrega"),
  deliveryPayload: text("deliveryPayload"),
  deliveredAt: timestamp("deliveredAt", { withTimezone: true }),
  /** Prazo prometido, congelado a partir de product.deliveryTime na compra — mesmo motivo de productTitle/variantLabel acima. Null pra entrega automática ou pedidos anteriores a esta coluna. */
  deliveryDueAt: timestamp("deliveryDueAt", { withTimezone: true }),
  autoReleaseAt: timestamp("autoReleaseAt", { withTimezone: true }),
  completedAt: timestamp("completedAt", { withTimezone: true }),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("order_buyer_idx").on(t.buyerId),
  index("order_seller_idx").on(t.sellerId),
  index("order_status_auto_release_idx").on(t.status, t.autoReleaseAt),
  index("order_status_delivery_due_idx").on(t.status, t.deliveryDueAt),
  check("order_amount_positive", sql`${t.amountCents} > 0`),
  check("order_split_nonneg", sql`${t.feeCents} >= 0 and ${t.sellerNetCents} >= 0`),
])

/** Uma avaliação por pedido concluído — alimenta o ranking do vendedor. */
export const review = pgTable("review", {
  id: serial("id").primaryKey(),
  orderId: integer("orderId")
    .notNull()
    .unique()
    .references(() => order.id),
  productId: integer("productId")
    .notNull()
    .references(() => product.id),
  sellerId: text("sellerId")
    .notNull()
    .references(() => user.id),
  buyerId: text("buyerId")
    .notNull()
    .references(() => user.id),
  rating: integer("rating").notNull(),
  comment: text("comment"),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("review_product_idx").on(t.productId),
  index("review_seller_idx").on(t.sellerId),
  check("review_rating_range", sql`${t.rating} between 1 and 5`),
])

export const dispute = pgTable("dispute", {
  id: serial("id").primaryKey(),
  orderId: integer("orderId")
    .notNull()
    .unique()
    .references(() => order.id),
  openedBy: text("openedBy")
    .notNull()
    .references(() => user.id),
  reason: text("reason").notNull(),
  description: text("description").notNull().default(""),
  /** aberta | em_analise | resolvida_comprador | resolvida_vendedor | cancelada */
  status: text("status").notNull().default("aberta"),
  /** SLA: suporte fala no mesmo dia (24h), vendedor tem 48h úteis, resolução em 48h. */
  firstContactDueAt: timestamp("firstContactDueAt", { withTimezone: true }).notNull(),
  sellerResponseDueAt: timestamp("sellerResponseDueAt", { withTimezone: true }).notNull(),
  resolutionDueAt: timestamp("resolutionDueAt", { withTimezone: true }).notNull(),
  sellerFirstResponseAt: timestamp("sellerFirstResponseAt", { withTimezone: true }),
  moderatorId: text("moderatorId").references(() => user.id),
  resolution: text("resolution"),
  resolvedAt: timestamp("resolvedAt", { withTimezone: true }),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("dispute_status_response_due_idx").on(t.status, t.sellerResponseDueAt),
])

/**
 * Chat do pedido: comprador e vendedor combinam a entrega antes de qualquer
 * disputa. Só as duas partes têm acesso — a moderação entra pelo chat da
 * disputa, que é o canal formal de escalonamento.
 */
export const orderMessage = pgTable("order_message", {
  id: serial("id").primaryKey(),
  orderId: integer("orderId")
    .notNull()
    .references(() => order.id, { onDelete: "cascade" }),
  authorId: text("authorId").references(() => user.id),
  /** buyer | seller | system */
  authorRole: text("authorRole").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("order_message_order_idx").on(t.orderId),
])

/**
 * Anúncios que o comprador guardou. Privado: só a própria pessoa lê, o vendedor não vê quem favoritou. `baselineCents`
 * é o menor preço À VENDA do anúncio na última conferência (centavos): quando um preço editado fica abaixo dele, a pessoa
 * recebe o aviso de queda de preço e a base desce; se o preço sobe, a base sobe junto (uma queda futura volta a avisar).
 * Nulo = o anúncio não estava à venda quando foi favoritado.
 */
export const favorite = pgTable("favorite", {
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  productId: integer("productId")
    .notNull()
    .references(() => product.id, { onDelete: "cascade" }),
  baselineCents: integer("baselineCents"),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.productId] }),
  index("favorite_product_idx").on(t.productId),
  check("favorite_baseline_positive", sql`${t.baselineCents} is null or ${t.baselineCents} > 0`),
])

/**
 * Resposta pública do vendedor a uma avaliação (uma por avaliação, editável). Tabela própria, e não coluna de `review`,
 * para as leituras de avaliações da vitrine não dependerem desta migração: quem lê as respostas busca à parte e, sem a
 * tabela, simplesmente não mostra resposta nenhuma.
 */
export const reviewReply = pgTable("review_reply", {
  reviewId: integer("reviewId")
    .primaryKey()
    .references(() => review.id, { onDelete: "cascade" }),
  sellerId: text("sellerId")
    .notNull()
    .references(() => user.id),
  body: text("body").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("review_reply_seller_idx").on(t.sellerId),
  check("review_reply_body_length", sql`char_length(${t.body}) between 3 and 500`),
])

/** Histórico compartilhado: qualquer moderador lê o caso inteiro e dá continuidade. */
export const disputeMessage = pgTable("dispute_message", {
  id: serial("id").primaryKey(),
  disputeId: integer("disputeId")
    .notNull()
    .references(() => dispute.id, { onDelete: "cascade" }),
  authorId: text("authorId").references(() => user.id),
  /** buyer | seller | moderator | system */
  authorRole: text("authorRole").notNull(),
  body: text("body").notNull(),
  /** Nota interna: visível apenas para a moderação. */
  internal: boolean("internal").notNull().default(false),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("dispute_message_dispute_idx").on(t.disputeId),
])

/**
 * Registro de "conta recuperada" contra um vendedor — base do Selo de
 * Certificação (verificador público em /verificador). Não é automático: o
 * moderador marca manualmente ao encerrar uma disputa a favor do comprador
 * (ver resolveDispute em app/actions/disputes.ts). `disputeId` único garante
 * no máximo um registro por disputa.
 */
export const sellerAccountFlag = pgTable("seller_account_flag", {
  id: serial("id").primaryKey(),
  sellerId: text("sellerId")
    .notNull()
    .references(() => user.id),
  disputeId: integer("disputeId")
    .notNull()
    .unique()
    .references(() => dispute.id),
  moderatorId: text("moderatorId")
    .notNull()
    .references(() => user.id),
  note: text("note").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("seller_account_flag_seller_idx").on(t.sellerId),
])

/**
 * Emails de acompanhamento já enviados (lib/notify.ts). O índice único em
 * (usuário, tipo, referência) garante que o mesmo aviso não saia duas vezes,
 * mesmo com varreduras repetidas ou cliques duplos.
 */
export const notificationLog = pgTable(
  "notification_log",
  {
    id: serial("id").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    refId: text("refId").notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("notification_log_unique_idx").on(t.userId, t.kind, t.refId)],
)

/**
 * Tentativas de login/cadastro, uma linha por tentativa — base do limitador de
 * taxa em lib/rate-limit.ts. O do Better Auth não serve aqui: só roda no
 * handler HTTP (não nas chamadas `auth.api.*` das server actions) e guarda o
 * contador em memória, que não é compartilhada entre as instâncias serverless.
 */
export const authAttempt = pgTable(
  "auth_attempt",
  {
    id: serial("id").primaryKey(),
    key: text("key").notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("auth_attempt_key_created_idx").on(t.key, t.createdAt)],
)

/**
 * Denúncia de anúncio ou de usuário — canal para golpe, conta invadida
 * revendida, assédio ou anúncio enganoso. Sempre aponta para EXATAMENTE um
 * alvo (produto OU usuário, nunca os dois nem nenhum — garantido pelo CHECK).
 * Fila de moderação em app/admin/denuncias; ver lib/reports.ts pros motivos
 * (puro) e lib/report-queries.ts pras consultas.
 */
export const report = pgTable(
  "report",
  {
    id: serial("id").primaryKey(),
    reporterId: text("reporterId")
      .notNull()
      .references(() => user.id),
    /** anuncio | usuario */
    targetType: text("targetType").notNull(),
    targetProductId: integer("targetProductId").references(() => product.id),
    targetUserId: text("targetUserId").references(() => user.id),
    reason: text("reason").notNull(),
    description: text("description").notNull(),
    /** aberta | em_analise | resolvida | arquivada */
    status: text("status").notNull().default("aberta"),
    moderatorId: text("moderatorId").references(() => user.id),
    resolutionNote: text("resolutionNote"),
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolvedAt", { withTimezone: true }),
  },
  (t) => [
    index("report_status_idx").on(t.status),
    index("report_target_product_idx").on(t.targetProductId),
    index("report_target_user_idx").on(t.targetUserId),
    check(
      "report_target_matches_type",
      sql`(${t.targetType} = 'anuncio' AND ${t.targetProductId} IS NOT NULL AND ${t.targetUserId} IS NULL)
          OR (${t.targetType} = 'usuario' AND ${t.targetUserId} IS NOT NULL AND ${t.targetProductId} IS NULL)`,
    ),
  ],
)

/**
 * Aprovação do vendedor numa categoria que exige análise da moderação (lib/category-rules.ts `restricted`): gift cards,
 * recargas, assinaturas, keys e redes sociais. Uma linha por vendedor e categoria. `statement` é a declaração do vendedor
 * (de onde vem o estoque); a Ellowin não a confere, só decide se libera. `stockReview` mantém a análise do estoque novo
 * enquanto for verdadeiro (a moderação desliga para quem já provou confiança).
 */
export const sellerCategoryApproval = pgTable(
  "seller_category_approval",
  {
    id: serial("id").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    categorySlug: text("categorySlug").notNull(),
    /** pendente | aprovado | recusado */
    status: text("status").notNull().default("pendente"),
    statement: text("statement").notNull().default(""),
    decisionNote: text("decisionNote"),
    /** Id da pessoa da moderação, ou "migracao" para o que já vendia antes da análise existir. */
    decidedBy: text("decidedBy"),
    decidedAt: timestamp("decidedAt", { withTimezone: true }),
    stockReview: boolean("stockReview").notNull().default(true),
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("seller_category_approval_user_category_idx").on(t.userId, t.categorySlug),
    index("seller_category_approval_status_idx").on(t.status, t.id),
    check("seller_category_approval_status_valid", sql`${t.status} in ('pendente', 'aprovado', 'recusado')`),
  ],
)

/**
 * Dados que o comprador informou ao pagar (ID do jogador numa recarga, servidor...). Tabela à parte, e não colunas de
 * `order`, para os muitos `select()` de pedido nunca dependerem da migração. Só as duas partes e a moderação leem.
 */
export const orderBuyerInfo = pgTable("order_buyer_info", {
  orderId: integer("orderId")
    .primaryKey()
    .references(() => order.id, { onDelete: "cascade" }),
  info: jsonb("info").$type<Record<string, string>>().notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
})

/**
 * Chave de idempotência (migração 0016): a mesma tentativa de compra, saque ou depósito, repetida (duplo clique, nova tentativa
 * depois de a rede cair, duas abas), vale uma vez. `response` guarda o resultado da primeira execução para devolver às cópias.
 * Tabela própria e tolerada ausente (`lib/idempotency.ts`): sem a migração, as ações rodam sem proteção em vez de falhar.
 */
export const idempotencyKey = pgTable("idempotency_key", {
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  action: text("action").notNull(),
  key: text("key").notNull(),
  status: text("status").notNull().default("pendente"),
  response: jsonb("response"),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.action, t.key] }),
  index("idempotency_key_created_idx").on(t.createdAt),
  check("idempotency_key_status_check", sql`${t.status} in ('pendente', 'concluido')`),
])
