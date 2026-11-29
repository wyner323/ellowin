// Cenários de dinheiro no navegador: disputa (do pedido até a decisão da moderação), a mesma disputa decidida por dois moderadores
// ao mesmo tempo, depósitos e saques simultâneos na MESMA carteira. Mesmos nomes de botão e rótulo das telas (e2e/); o dinheiro é
// conferido pelo saldo que a pessoa vê e, ao fim, pela "Conferência da carteira" (cenário `conferencia`).

import { DAILY_DEPOSIT_CAP_CENTS, DEPOSITOR, DISPUTE_PRICE_CENTS, MODERATORS, RACE_DISPUTE_SLUG, SELLER, WITHDRAWER, buyerEmail, disputeSlug } from "../accounts.mjs"
import { STEP_TIMEOUT_MS } from "./core.mjs"
import { awaitToast, openContext, stateFor } from "./scenarios.mjs"

/** Quantas sessões da MESMA conta disputam a carteira nas corridas de depósito e de saque (o saque aceita 5 pedidos por hora). */
export const RACE_SESSIONS = 4

const centsToInput = (cents) => (cents / 100).toFixed(2).replace(".", ",")

/** Saldo disponível e em custódia que a pessoa vê na carteira. */
async function readWallet(page) {
  await page.goto("/carteira")
  const value = async (label) => {
    const text = await page.getByText(label, { exact: true }).locator("xpath=following::strong[1]").textContent()
    return Number((text ?? "").replace(/\D/g, ""))
  }
  return { available: await value("Saldo disponível"), held: await value("Em custódia") }
}

/** Barreira: `arrive()` só resolve quando as `n` sessões chegaram. Quem desistir tem que chamar `arrive()` também. */
function makeBarrier(n) {
  let arrived = 0
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  return {
    arrive() {
      arrived++
      if (arrived >= n) release()
      return gate
    },
  }
}

async function postMessage(page, text) {
  await page.getByLabel("Nova mensagem").fill(text)
  await page.getByRole("button", { name: "Enviar", exact: true }).click()
  // Recarrega: só vale a mensagem que ficou GRAVADA (o texto digitado já está no campo antes de a ação terminar).
  await page.waitForTimeout(300)
  await page.reload()
  await page.getByText(text).first().waitFor()
}

/** Compra o anúncio e abre a disputa. Devolve { orderId, before } (saldo disponível e em custódia antes de comprar). */
async function buyAndDispute(ctx, page, slug, step) {
  const before = await step("saldo-antes", page, () => readWallet(page))

  const orderId = await step("compra", page, async () => {
    await page.goto(`/produtos/${slug}`)
    await page.getByRole("button", { name: "Comprar agora" }).click()
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar compra" }).click()
    await page.waitForURL(/\/pedidos\/\d+/)
    await page.getByText(/retidos em custódia/).waitFor()
    return Number(new URL(page.url()).pathname.split("/").pop())
  })

  await step("abrir-disputa", page, async () => {
    await page.getByRole("button", { name: "Tenho um problema com este pedido" }).click()
    await page.locator("#reason").click()
    await page.getByRole("option", { name: "Não recebi o produto" }).click()
    await page.locator("#description").fill(`Pedido ${orderId} sem entrega (disputa da rodada ${ctx.runId}).`)
    await page.getByRole("button", { name: "Abrir disputa" }).click()
    await page.waitForURL(/\/pedidos\/\d+\/disputa/)
  })
  return { orderId, before }
}

/** Abre o caso do pedido na fila da moderação e (se ainda não for dela) assume. Termina na tela do caso. */
async function openCase(page, orderId) {
  await page.goto("/admin/disputas")
  await page.locator("a", { hasText: new RegExp(`Pedido #${orderId}(?!\\d)`) }).first().click()
  await page.waitForURL(/\/admin\/disputas\/\d+/)
  const claim = page.getByRole("button", { name: "Assumir o caso" })
  if (await claim.isVisible().catch(() => false)) {
    await claim.click()
    await claim.waitFor({ state: "hidden" })
  }
}

const outcomeButton = (page, outcome) => page.getByRole("button", { name: outcome === "comprador" ? /^Reembolsar .* ao comprador$/ : /^Liberar .* ao vendedor$/ })

/**
 * Disputa completa do comprador `i`: compra, abre a disputa, comprador e vendedor trocam mensagens, um moderador assume e decide
 * (compradores ímpares ganham, pares perdem) e as duas partes veem a decisão. O saldo do comprador tem que fechar:
 * volta ao que era se ele ganhou, fica R$ 50,00 menor se perdeu, e nada fica em custódia.
 */
export async function disputa(ctx, i) {
  const label = `comprador-${i}`
  const outcome = i % 2 === 1 ? "comprador" : "vendedor"
  const note = `Decisão de carga (rodada ${ctx.runId}) a favor do ${outcome} no caso ${i}.`
  const step = (name, page, fn) => ctx.rec.step("disputa", label, name, page, fn)

  let buyer
  let seller
  let moderator
  try {
    const buyerState = await stateFor(ctx, "disputa", label, buyerEmail(i), i)
    const sellerState = await stateFor(ctx, "disputa", "vendedor", SELLER.email, "vendedor")
    const mod = MODERATORS[i % MODERATORS.length]
    const moderatorState = await stateFor(ctx, "disputa", mod.id, mod.email, mod.id)

    buyer = await openContext(ctx, label, { storageState: buyerState })
    const { page } = buyer
    const { orderId, before } = await buyAndDispute(ctx, page, disputeSlug(i), step)

    await step("mensagem-do-comprador", page, () => postMessage(page, `Comprador ${i}: não recebi nada (rodada ${ctx.runId}).`))

    seller = await openContext(ctx, `vendedor-${i}`, { storageState: sellerState })
    await ctx.rec.step("disputa", label, "mensagem-do-vendedor", seller.page, async () => {
      await seller.page.goto(`/pedidos/${orderId}/disputa`)
      await postMessage(seller.page, `Vendedor sobre o caso ${i}: vou verificar (rodada ${ctx.runId}).`)
    })

    moderator = await openContext(ctx, `${mod.id}-${i}`, { storageState: moderatorState })
    await ctx.rec.step("disputa", label, "moderacao-decide", moderator.page, async () => {
      await openCase(moderator.page, orderId)
      await moderator.page.getByLabel("Justificativa da decisão").fill(note)
      await outcomeButton(moderator.page, outcome).click()
      await moderator.page.getByRole("heading", { name: "Caso encerrado" }).waitFor()
    })

    await step("comprador-ve-a-decisao", page, async () => {
      await page.goto(`/pedidos/${orderId}/disputa`)
      await page.getByText(note).first().waitFor()
    })
    await ctx.rec.step("disputa", label, "vendedor-ve-a-decisao", seller.page, async () => {
      await seller.page.goto(`/pedidos/${orderId}/disputa`)
      await seller.page.getByText(note).first().waitFor()
    })

    await step("saldo-fecha", page, async () => {
      const after = await readWallet(page)
      const expected = outcome === "comprador" ? before.available : before.available - DISPUTE_PRICE_CENTS
      if (after.available !== expected) throw new Error(`saldo do comprador ${after.available}, esperado ${expected} (decisão a favor do ${outcome})`)
      // A custódia volta ao que era antes desta compra (o comprador pode ter OUTROS pedidos em andamento, que não mudam).
      if (after.held !== before.held) throw new Error(`custódia ${after.held}, esperado ${before.held} depois da decisão`)
    })
    return { ok: true, orderId, outcome }
  } catch {
    return { ok: false }
  } finally {
    for (const c of [buyer, seller, moderator]) await c?.context.close().catch(() => undefined)
  }
}

/**
 * Duas pessoas da moderação decidem a MESMA disputa no mesmo instante, uma a favor de cada lado. Só uma decisão pode valer:
 * a outra recebe "já foi encerrada". O saldo do comprador tem que bater com a decisão que ficou (nunca as duas).
 */
export async function disputaConcorrente(ctx) {
  const label = "comprador-1"
  const step = (name, page, fn) => ctx.rec.step("disputa-concorrente", label, name, page, fn)
  const contexts = []
  const result = { decided: 0, refused: 0, refusals: [], winner: null }

  try {
    const buyerState = await stateFor(ctx, "disputa-concorrente", label, buyerEmail(1), 1)
    const buyer = await openContext(ctx, label, { storageState: buyerState })
    contexts.push(buyer)
    const { orderId, before } = await buyAndDispute(ctx, buyer.page, RACE_DISPUTE_SLUG, step)

    const sides = [
      { mod: MODERATORS[0], outcome: "comprador" },
      { mod: MODERATORS[1], outcome: "vendedor" },
    ]
    const barrier = makeBarrier(sides.length)

    await Promise.all(
      sides.map(async ({ mod, outcome }) => {
        let armed = false
        try {
          const state = await stateFor(ctx, "disputa-concorrente", mod.id, mod.email, mod.id)
          const c = await openContext(ctx, `${mod.id}-corrida`, { storageState: state })
          contexts.push(c)
          await ctx.rec.step("disputa-concorrente", mod.id, "preparar", c.page, async () => {
            await openCase(c.page, orderId)
            await c.page.getByLabel("Justificativa da decisão").fill(`Decisão simultânea de ${outcome} (rodada ${ctx.runId}).`)
          })
          armed = true
          await barrier.arrive()
          await ctx.rec.step("disputa-concorrente", mod.id, "decidir", c.page, async () => {
            await outcomeButton(c.page, outcome).click()
            const closed = c.page.getByRole("heading", { name: "Caso encerrado" }).waitFor({ timeout: STEP_TIMEOUT_MS }).then(() => ({ decided: true }), () => null)
            const alert = c.page
              .getByRole("alert")
              .filter({ hasText: /encerrada/ })
              .first()
              .waitFor({ timeout: STEP_TIMEOUT_MS })
              .then(async () => ({ decided: false, text: ((await c.page.getByRole("alert").filter({ hasText: /encerrada/ }).first().textContent()) ?? "").trim().slice(0, 120) }), () => null)
            const got = await Promise.race([closed, alert])
            if (!got) throw new Error("nem decisão nem recusa na tela")
            if (got.decided) result.decided++
            else {
              result.refused++
              result.refusals.push(got.text)
            }
          })
        } catch {
          // o passo que falhou já está gravado
        } finally {
          if (!armed) await barrier.arrive() // quem não conseguiu preparar não pode travar a outra sessão
        }
      }),
    )

    await step("saldo-bate-com-a-decisao-final", buyer.page, async () => {
      await buyer.page.goto(`/pedidos/${orderId}/disputa`)
      const text = (await buyer.page.getByText(/Disputa encerrada a favor do (comprador|vendedor)/).first().textContent()) ?? ""
      const winner = /favor do comprador/.test(text) ? "comprador" : "vendedor"
      result.winner = winner
      const after = await readWallet(buyer.page)
      const expected = winner === "comprador" ? before.available : before.available - DISPUTE_PRICE_CENTS
      if (after.available !== expected) throw new Error(`saldo ${after.available}, esperado ${expected} (decisão que ficou: ${winner})`)
      if (after.held !== before.held) throw new Error(`custódia ${after.held}, esperado ${before.held}`)
    })
  } catch {
    // o passo que falhou já está gravado
  } finally {
    for (const c of contexts) await c.context.close().catch(() => undefined)
  }
  return result
}

/**
 * Corrida de uma carteira só: `RACE_SESSIONS` sessões da MESMA conta pedem a mesma operação no mesmo instante.
 * `expectedWinners` diz quantas podem valer; as demais têm que ser recusadas na tela. O saldo final tem que bater.
 */
async function walletRace(ctx, scenario, { account, key, openForm, confirm, expectedWinners, delta, input }) {
  const step = (name, page, fn, session = "sessao") => ctx.rec.step(scenario, session, name, page, fn)
  const contexts = []
  const outcomes = []
  const out = { attempted: 0, succeeded: 0, refusals: [], before: null, after: null, expectedWinners: null }

  try {
    const state = await stateFor(ctx, scenario, key, account.email, key)
    const probe = await openContext(ctx, `${key}-saldo`, { storageState: state })
    contexts.push(probe)
    out.before = (await step("saldo-antes", probe.page, () => readWallet(probe.page), key)).available
    out.expectedWinners = expectedWinners(out.before)

    const barrier = makeBarrier(RACE_SESSIONS)
    await Promise.all(
      Array.from({ length: RACE_SESSIONS }, async (_, k) => {
        const session = `${key}-${k + 1}`
        let armed = false
        try {
          const c = await openContext(ctx, session, { storageState: state })
          contexts.push(c)
          await step("preparar", c.page, async () => {
            await c.page.goto("/carteira")
            await openForm(c.page)
            await c.page.locator(input).fill(centsToInput(account.requestCents))
          }, session)
          armed = true
          await barrier.arrive()
          await step("pedir", c.page, async () => {
            await confirm(c.page)
            const toast = await awaitToast(c.page)
            if (!toast) throw new Error("nem sucesso nem recusa na tela")
            out.attempted++
            outcomes.push(toast)
          }, session)
        } catch {
          // o passo que falhou já está gravado
        } finally {
          if (!armed) await barrier.arrive()
        }
      }),
    )

    out.succeeded = outcomes.filter((o) => o.ok).length
    out.refusals = outcomes.filter((o) => !o.ok).map((o) => o.text)

    out.after = (await step("saldo-depois", probe.page, () => readWallet(probe.page), key)).available
    await step("saldo-fecha", probe.page, async () => {
      const expected = out.before + delta * out.succeeded
      if (out.after !== expected) throw new Error(`saldo ${out.after}, esperado ${expected} (${out.succeeded} pedido(s) valeram)`)
    }, key)
  } catch {
    // o passo que falhou já está gravado
  } finally {
    for (const c of contexts) await c.context.close().catch(() => undefined)
  }
  return out
}

/** Vários saques de R$ 300,00 da carteira de R$ 500,00 ao mesmo tempo: só um pode valer. */
export function saque(ctx) {
  return walletRace(ctx, "saque", {
    account: WITHDRAWER,
    key: "sacador",
    input: "#amount-out",
    openForm: async () => undefined,
    confirm: async (page) => {
      await page.getByRole("button", { name: "Sacar", exact: true }).click()
      await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar saque" }).click()
    },
    expectedWinners: (before) => Math.floor(before / WITHDRAWER.requestCents),
    delta: -WITHDRAWER.requestCents,
  })
}

/** Vários depósitos de R$ 3.000,00 na mesma carteira ao mesmo tempo: o teto diário de R$ 10.000,00 vale para a soma. */
export function deposito(ctx) {
  return walletRace(ctx, "deposito", {
    account: DEPOSITOR,
    key: "depositante",
    input: "#amount-in",
    openForm: async () => undefined,
    confirm: async (page) => {
      await page.getByRole("button", { name: "Adicionar", exact: true }).click()
    },
    expectedWinners: (before) => Math.max(0, Math.min(RACE_SESSIONS, Math.floor((DAILY_DEPOSIT_CAP_CENTS - before) / DEPOSITOR.requestCents))),
    delta: DEPOSITOR.requestCents,
  })
}
