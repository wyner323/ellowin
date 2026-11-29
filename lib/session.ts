import "server-only"
import { cache } from "react"
import { headers } from "next/headers"
import { after } from "next/server"
import { and, desc, eq, sql } from "drizzle-orm"
import { auth } from "@/lib/auth"
import { db } from "@/lib/db"
import { profile, sellerApplication, user } from "@/lib/db/schema"

/**
 * Ponto único de leitura da sessão — getUserId() e getAccountState() passam
 * por aqui, então é o lugar certo pra marcar atividade, e cobre os dois sem
 * duplicar a chamada.
 */
/**
 * Uma leitura da sessão por requisição: o cabeçalho, o rodapé e a própria página chamam isto, e o `cache` do React
 * faz as três dividirem uma consulta só (antes eram até três idas ao banco para quem está logado).
 * Fora de uma requisição do servidor (testes) o `cache` não memoiza, e cada chamada lê normalmente.
 */
export const readSession = cache(async () => auth.api.getSession({ headers: await headers() }))

export async function getSession() {
  const session = await readSession()
  if (session?.user) {
    // Roda depois da resposta (via after/waitUntil do Vercel) — não atrasa a
    // page/action por causa de um detalhe cosmético, mas ainda garante que rode.
    after(() => touchLastActive(session.user.id).catch((error) => console.error("[touchLastActive]", error)))
  }
  return session
}

const TOUCH_THROTTLE_MINUTES = 2

/**
 * Marca o usuário como ativo agora, pro status online/offline do perfil
 * público (lib/time.ts). Um único UPDATE guardado por WHERE (sem ler antes) —
 * no máximo 1 escrita por usuário a cada TOUCH_THROTTLE_MINUTES, não importa
 * quantas vezes a sessão seja lida nesse intervalo.
 */
async function touchLastActive(userId: string) {
  await db
    .update(user)
    .set({ lastActiveAt: new Date() })
    .where(
      and(
        eq(user.id, userId),
        sql`(${user.lastActiveAt} is null or ${user.lastActiveAt} < now() - interval '${sql.raw(String(TOUCH_THROTTLE_MINUTES))} minutes')`,
      ),
    )
}

export async function getUserId() {
  const session = await getSession()
  if (!session?.user) throw new Error("Não autenticado")
  return session.user.id
}

/**
 * O cadastro não confirma o email sozinho (o código de 6 dígitos é um passo à
 * parte), então "email verificado" precisa ser exigido nas ações sensíveis:
 * comprar, anunciar, virar vendedor aprovado e sacar. Lê direto do banco, não
 * do objeto da sessão, pra refletir a confirmação feita há segundos.
 */
export async function isEmailVerified(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ emailVerified: user.emailVerified })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1)
  return Boolean(row?.emailVerified)
}

/**
 * Cadastro completo: CPF, telefone e data de nascimento. Quem entra pelo Google
 * chega só com nome e email, então isso precisa ser exigido nas mesmas ações
 * sensíveis (o CPF único é uma das proteções da plataforma).
 */
export async function isProfileComplete(userId: string): Promise<boolean> {
  const [p] = await db
    .select({ cpf: profile.cpf, phone: profile.phone, birthDate: profile.birthDate })
    .from(profile)
    .where(eq(profile.userId, userId))
    .limit(1)
  return Boolean(p?.cpf && p.phone && p.birthDate)
}

export function profileIncomplete(action: string) {
  return {
    ok: false as const,
    field: "profile",
    error: `Complete seu cadastro (CPF, telefone e data de nascimento) para ${action}.`,
  }
}

/** Uma checagem só para as ações sensíveis: email confirmado E cadastro completo. Devolve o erro, ou null se pode seguir. */
export async function accountBlock(userId: string, action: string) {
  if (!(await isEmailVerified(userId))) return emailNotVerified(action)
  if (!(await isProfileComplete(userId))) return profileIncomplete(action)
  return null
}

/** Resposta padrão das ações que exigem email verificado (`field: "email"` deixa a tela oferecer o atalho). */
export function emailNotVerified(action: string) {
  return {
    ok: false as const,
    field: "email",
    error: `Confirme seu email para ${action}. Enviamos um código de 6 dígitos para você.`,
  }
}

export type AccountState = {
  id: string
  name: string
  displayName: string | null
  image: string | null
  bio: string | null
  accentColor: string | null
  bannerUrl: string | null
  email: string
  emailVerified: boolean
  fullName: string
  phone: string | null
  cpf: string | null
  phoneVerified: boolean
  cpfVerified: boolean
  memberSince: Date
  seller: {
    storeName: string | null
    storeSlug: string | null
    category: string | null
    currentStep: number
    level: number
    status: string
    pixKey: string | null
    documentNumber: string | null
  } | null
}

/** Estado completo da conta, usado no painel e no wizard de vendedor. */
export async function getAccountState(): Promise<AccountState | null> {
  const session = await getSession()
  if (!session?.user) return null

  const userId = session.user.id

  const [row] = await db
    .select()
    .from(user)
    .where(eq(user.id, userId))
    .limit(1)

  const [p] = await db
    .select()
    .from(profile)
    .where(eq(profile.userId, userId))
    .limit(1)

  const [s] = await db
    .select()
    .from(sellerApplication)
    .where(eq(sellerApplication.userId, userId))
    .limit(1)

  return {
    id: userId,
    name: row?.name ?? session.user.name,
    displayName: row?.displayName ?? null,
    image: row?.image ?? null,
    bio: row?.bio ?? null,
    accentColor: row?.accentColor ?? null,
    bannerUrl: row?.bannerUrl ?? null,
    email: row?.email ?? session.user.email,
    emailVerified: row?.emailVerified ?? false,
    fullName: p?.fullName ?? row?.name ?? session.user.name,
    phone: p?.phone ?? null,
    cpf: p?.cpf ?? null,
    phoneVerified: p?.phoneVerified ?? false,
    cpfVerified: p?.cpfVerified ?? false,
    memberSince: row?.createdAt ?? new Date(),
    seller: s
      ? {
          storeName: s.storeName,
          storeSlug: s.storeSlug,
          category: s.category,
          currentStep: s.currentStep,
          level: s.level,
          status: s.status,
          pixKey: s.pixKey,
          documentNumber: s.documentNumber,
        }
      : null,
  }
}

/** Percentual de conclusão da verificação da conta (0-100). */
export function verificationProgress(state: AccountState) {
  const steps = [
    state.cpfVerified,
    state.emailVerified,
    state.phoneVerified,
    Boolean(state.seller?.documentNumber),
    Boolean(state.seller?.pixKey),
  ]
  const done = steps.filter(Boolean).length
  return Math.round((done / steps.length) * 100)
}

export { and, desc, eq }
