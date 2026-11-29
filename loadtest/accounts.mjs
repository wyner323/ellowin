// Contas e anúncios sintéticos que o semeador (seed.mjs) cria e o agente de navegador (browser.mjs) usa. Um lugar só para os dois
// concordarem sobre e-mails e slugs. A SENHA nunca fica aqui: vem de LOADTEST_PASSWORD, definida por quem prepara o preview.

export const EMAIL_DOMAIN = "loadtest.invalid"

export const buyerId = (i) => `lt-comprador-${i}`
export const buyerEmail = (i) => `lt-comprador-${i}@${EMAIL_DOMAIN}`

/** Um vendedor só para todas as jornadas: cada jornada entrega uma venda sua, e as carteiras dele disputam o mesmo lock (realista). */
export const SELLER = { id: "lt-vendedor-1", email: `lt-1@${EMAIL_DOMAIN}` }
export const ADMIN = { id: "lt-admin", email: `lt-admin@${EMAIL_DOMAIN}` }

/** Saldo de cada comprador sintético, em centavos (com o lançamento de depósito correspondente: a conferência da carteira fecha). */
export const BUYER_FUNDS_CENTS = 50_000

/** Anúncio da jornada `j` (1, 2, 3…): conta de entrega manual, R$ 50,00, estoque de sobra. */
export const journeySlug = (j) => `carga-${9000 + j}`
export const JOURNEY_PRICE_CENTS = 5000

/** Anúncio com UMA unidade, para a corrida da última unidade. */
export const LAST_UNIT_SLUG = "carga-9900"
export const LAST_UNIT_PRICE_CENTS = 5000

/** Primeiro número de pedido que a semente deixa livre: a conferência da carteira trata os pedidos 1–5 como semente antiga de demonstração. */
export const FIRST_ORDER_ID = 1000

/** Teto de sessões: o login tem limite por IP (30 em 10 min) e cada sessão, o admin e o vendedor gastam uma entrada. */
export const MAX_BROWSER_SESSIONS = 25

/** Acima disto o agente de navegador exige a confirmação de que a Vercel foi avisada. */
export const BROWSER_NOTICE_SESSIONS = 10
