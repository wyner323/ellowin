// Cenários do agente de navegador. Cada um usa a TELA, com os mesmos nomes de botão e rótulo que os testes de ponta a ponta (e2e/),
// só que com várias sessões ao mesmo tempo. O que se confere é o que a pessoa vê; o dinheiro é conferido ao fim pela tela da
// "Conferência da carteira" (a mesma checagem que roda em produção).

import { ADMIN, LAST_UNIT_SLUG, buyerEmail, journeySlug } from "../accounts.mjs"
import { STEP_TIMEOUT_MS, login } from "./core.mjs"

export async function openContext(ctx, label, { storageState } = {}) {
  const context = await ctx.browser.newContext({
    baseURL: ctx.origin,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    storageState,
    extraHTTPHeaders: ctx.headers,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(STEP_TIMEOUT_MS)
  ctx.rec.watch(page, label)
  return { context, page }
}

/** Entra uma vez com a conta e guarda a sessão (storageState), para outros contextos usarem sem gastar outro login. */
export async function loginState(ctx, scenario, label, email) {
  const { context, page } = await openContext(ctx, label)
  try {
    await ctx.rec.step(scenario, label, "login", page, () => login(page, email, ctx.password))
    return await context.storageState()
  } finally {
    await context.close()
  }
}

/**
 * Sessão guardada por conta: cada conta entra UMA vez por rodada (o login tem limite por IP). Várias chamadas ao mesmo tempo
 * esperam o mesmo login. `key` identifica a conta (o número do comprador, ou um nome).
 */
export function stateFor(ctx, scenario, label, email, key = email) {
  if (!ctx.statePromises.has(key)) {
    const promise = loginState(ctx, scenario, label, email).then((state) => {
      ctx.states.set(key, state)
      return state
    })
    promise.catch(() => ctx.statePromises.delete(key))
    ctx.statePromises.set(key, promise)
  }
  return ctx.statePromises.get(key)
}

/** Espera o próximo aviso (toast) de sucesso ou de erro. Devolve { ok, text } ou null se nenhum veio a tempo. */
export async function awaitToast(page, timeout = STEP_TIMEOUT_MS) {
  const toast = (kind) => page.locator(`[data-sonner-toast][data-type='${kind}']`).first()
  const wait = (kind, ok) =>
    toast(kind)
      .waitFor({ timeout })
      .then(async () => ({ ok, text: ((await toast(kind).textContent()) ?? "").trim().slice(0, 140) }), () => null)
  // Só um dos dois aparece; o outro estoura o prazo junto (ambos resolvem em null), então a primeira resposta vale.
  return Promise.race([wait("success", true), wait("error", false)])
}

/** Repete `fn` (que lança se ainda não deu) até dar ou estourar o prazo. Para esperar um efeito que vem de OUTRA sessão. */
async function untilTrue(fn, { timeoutMs = STEP_TIMEOUT_MS, everyMs = 1500 } = {}) {
  const deadline = Date.now() + timeoutMs
  let last
  for (;;) {
    try {
      return await fn()
    } catch (error) {
      last = error
      if (Date.now() >= deadline) throw last
      await new Promise((resolve) => setTimeout(resolve, everyMs))
    }
  }
}

/**
 * A viagem completa de uma compra, como o comprador `i`: entra, navega, compra, o vendedor entrega, confirma, avalia, o vendedor
 * responde e a resposta aparece para um visitante. Todas as jornadas rodam ao mesmo tempo e disputam a mesma carteira de vendedor.
 */
export async function jornada(ctx, i) {
  const label = `comprador-${i}`
  const slug = journeySlug(i)
  const title = `Conta de jornada ${i}`
  const comment = `Entrega rápida, tudo certo (jornada ${i}, rodada ${ctx.runId}).`
  const reply = `Obrigado pela compra (jornada ${i}, rodada ${ctx.runId}).`
  const step = (name, page, fn) => ctx.rec.step("jornada", label, name, page, fn)

  const buyer = await openContext(ctx, label)
  const { page } = buyer
  let seller
  try {
    await step("login", page, () => login(page, buyerEmail(i), ctx.password))
    ctx.states.set(i, await buyer.context.storageState())

    await step("navegacao", page, async () => {
      await page.goto("/")
      await page.locator("#conteudo").first().waitFor()
      await page.goto("/busca?q=conta")
      await page.locator("#conteudo").first().waitFor()
    })

    await step("anuncio", page, async () => {
      await page.goto(`/produtos/${slug}`)
      await page.getByRole("heading", { level: 1, name: title }).waitFor()
      await page.getByText(/Saldo disponível: R\$/).waitFor()
    })

    const orderId = await step("compra", page, async () => {
      await page.getByRole("button", { name: "Comprar agora" }).click()
      await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar compra" }).click()
      await page.waitForURL(/\/pedidos\/\d+/)
      await page.getByText(/retidos em custódia/).waitFor()
      return Number(new URL(page.url()).pathname.split("/").pop())
    })

    seller = await openContext(ctx, `vendedor-${i}`, { storageState: ctx.sellerState })
    await ctx.rec.step("jornada", label, "entrega", seller.page, async () => {
      await seller.page.goto(`/pedidos/${orderId}`)
      await seller.page.getByLabel("Dados da entrega").fill(`login: carga-${i} / senha: Segredo${i}`)
      await seller.page.getByRole("button", { name: "Registrar entrega" }).click()
    })

    await step("entrega-visivel", page, () =>
      untilTrue(async () => {
        await page.goto(`/pedidos/${orderId}`)
        await page.getByText(`login: carga-${i} / senha: Segredo${i}`).waitFor({ timeout: 2500 })
      }),
    )

    await step("confirmacao", page, async () => {
      await page.getByRole("button", { name: "Confirmar recebimento" }).click()
      await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar recebimento" }).click()
      await page.getByRole("button", { name: "5 estrelas" }).waitFor()
    })

    await step("avaliacao", page, async () => {
      await page.getByRole("button", { name: "5 estrelas" }).click()
      await page.getByLabel("Comentário da avaliação").fill(comment)
      await page.getByRole("button", { name: "Enviar avaliação" }).click()
      await page.getByText("Avaliação registrada").waitFor()
    })

    await ctx.rec.step("jornada", label, "resposta-do-vendedor", seller.page, async () => {
      await seller.page.goto(`/pedidos/${orderId}`)
      await seller.page.getByLabel("Responder (a resposta é pública)").fill(reply)
      await seller.page.getByRole("button", { name: "Publicar resposta" }).click()
      // O rótulo só vira "Editar a sua resposta" depois que a resposta foi GRAVADA e a página atualizou. Esperar pelo texto digitado
      // não vale: ele já está no campo antes de a ação terminar, e o visitante abriria a página antes do commit.
      await seller.page.getByLabel("Editar a sua resposta (pública)").waitFor()
    })

    // O visitante recarrega a página a cada segundo: separa "demorou para aparecer" (vira aviso) de "nunca apareceu" (falha).
    const visitor = await openContext(ctx, `visitante-${i}`)
    try {
      let attempts = 0
      await ctx.rec.step("jornada", label, "visitante-ve-a-avaliacao", visitor.page, () =>
        untilTrue(
          async () => {
            attempts++
            await visitor.page.goto(`/produtos/${slug}`)
            await visitor.page.getByText(comment).waitFor({ timeout: 3000 })
            await visitor.page.getByText(reply).waitFor({ timeout: 3000 })
          },
          { everyMs: 1000 },
        ),
      )
      if (attempts > 1) ctx.rec.warnings.push(`${label}: o visitante só viu a avaliação e a resposta na tentativa ${attempts} (recarregando a página)`)
    } finally {
      await visitor.context.close().catch(() => undefined)
    }
    return { ok: true, orderId }
  } catch {
    return { ok: false }
  } finally {
    await seller?.context.close().catch(() => undefined)
    await buyer.context.close().catch(() => undefined)
  }
}

/**
 * Corrida da última unidade: o anúncio tem 1 unidade e TODOS os compradores clicam em "Confirmar compra" no mesmo instante
 * (barreira). Exatamente um pode ficar com ela; os outros têm que receber uma recusa, nunca um pedido.
 */
export async function ultimaUnidade(ctx, buyers) {
  const outcomes = []
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let ready = 0
  const markReady = () => {
    ready++
    if (ready === buyers.length) release()
  }

  await Promise.all(
    buyers.map(async (i) => {
      const label = `comprador-${i}`
      const step = (name, page, fn) => ctx.rec.step("ultima-unidade", label, name, page, fn)
      let state
      try {
        state = await stateFor(ctx, "ultima-unidade", label, buyerEmail(i), i)
      } catch {
        markReady()
        return
      }
      const { context, page } = await openContext(ctx, label, { storageState: state })
      try {
        try {
          await step("abrir-dialogo", page, async () => {
            await page.goto(`/produtos/${LAST_UNIT_SLUG}`)
            await page.getByRole("button", { name: "Comprar agora" }).click()
            await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar compra" }).waitFor()
          })
        } finally {
          markReady()
        }
        await gate

        await step("disputar", page, async () => {
          await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar compra" }).click()
          const won = page.waitForURL(/\/pedidos\/\d+/, { timeout: STEP_TIMEOUT_MS }).then(() => ({ won: true }), () => null)
          const refused = page
            .locator("[data-sonner-toast][data-type='error']")
            .first()
            .waitFor({ timeout: STEP_TIMEOUT_MS })
            .then(async () => ({ won: false, text: ((await page.locator("[data-sonner-toast][data-type='error']").first().textContent()) ?? "").trim().slice(0, 120) }), () => null)
          const result = await Promise.race([won, refused])
          if (!result) throw new Error("nem pedido nem recusa na tela")
          outcomes.push({ buyer: i, ...result })
        })
      } catch {
        // o passo que falhou já está gravado
      } finally {
        await context.close().catch(() => undefined)
      }
    }),
  )

  const winners = outcomes.filter((o) => o.won)
  const refusals = outcomes.filter((o) => !o.won).map((o) => o.text)
  return { disputed: outcomes.length, winners: winners.length, refusals }
}

/** A conferência de dinheiro da produção, lida na tela do admin depois de toda a movimentação. */
export async function conferencia(ctx) {
  const label = "admin"
  const { context, page } = await openContext(ctx, label)
  try {
    await ctx.rec.step("conferencia", label, "login", page, () => login(page, ADMIN.email, ctx.password))
    await ctx.rec.step("conferencia", label, "carteira-fecha", page, async () => {
      await page.goto("/admin/conferencia")
      const ok = await page.getByText("Tudo bate").waitFor({ timeout: 15_000 }).then(() => true, () => false)
      if (!ok) {
        const checks = await page.locator("section code").allTextContents()
        throw new Error(`A conferência da carteira apontou: ${checks.join(", ") || "veja a captura de tela"}`)
      }
    })
    return { ok: true }
  } catch {
    return { ok: false }
  } finally {
    await context.close().catch(() => undefined)
  }
}

/**
 * Limites de tentativa de login, vistos pela tela: (1) a mesma conta com senha errada várias vezes; (2) várias contas inexistentes
 * de um mesmo IP (pulverização). Cada uma tem que acabar em "Muitas tentativas". ATENÇÃO: bloqueia o login deste IP por ~10 min.
 */
export async function forcaBruta(ctx) {
  const { context, page } = await openContext(ctx, "forca-bruta")
  const wrong = "SenhaErrada!99"

  const attempt = async (email) => {
    const answered = page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers())
    await page.getByLabel("Email").fill(email)
    await page.getByLabel("Senha").fill(wrong)
    await page.getByRole("button", { name: "Entrar", exact: true }).click()
    await answered
    const alert = page.getByRole("alert").filter({ hasText: /\S/ }).first()
    await alert.waitFor()
    await page.waitForTimeout(150)
    return ((await alert.textContent()) ?? "").includes("Muitas tentativas")
  }

  const run = async (name, emails) => {
    let firstBlock = null
    await ctx.rec.step("forca-bruta", "ip", name, page, async () => {
      for (let n = 0; n < emails.length; n++) {
        if (await attempt(emails[n])) {
          firstBlock = n + 1
          return
        }
      }
      throw new Error(`nenhum bloqueio em ${emails.length} tentativas`)
    })
    return firstBlock
  }

  const result = { sameAccountBlockedAt: null, sprayBlockedAt: null }
  try {
    await page.goto("/entrar")
    result.sameAccountBlockedAt = await run("mesma-conta", Array.from({ length: 12 }, () => buyerEmail(1)))
    result.sprayBlockedAt = await run("varias-contas", Array.from({ length: 45 }, (_, k) => `spray-${k}@loadtest.invalid`))
  } catch {
    // o passo que falhou já está gravado
  } finally {
    await context.close().catch(() => undefined)
  }
  return result
}

