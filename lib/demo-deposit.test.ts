import { describe, expect, it } from "vitest"
import { DEMO_DEPOSIT_OFF_MESSAGE, demoDepositEnabled } from "@/lib/demo-deposit"

describe("demoDepositEnabled", () => {
  it("fica LIGADO por padrão: sem a variável, vazia ou com outro valor (o site publicado não perde o saldo de demonstração sozinho)", () => {
    for (const value of [undefined, "", "  ", "on", "1", "true", "sim", "qualquer coisa"]) {
      expect(demoDepositEnabled({ ELLOWIN_DEMO_DEPOSIT: value }), String(value)).toBe(true)
    }
    expect(demoDepositEnabled({})).toBe(true)
  })

  it("desliga com off / 0 / false / no / desligado, sem importar caixa nem espaço", () => {
    for (const value of ["off", "OFF", " Off ", "0", "false", "FALSE", "no", "desligado", "nao", "não"]) {
      expect(demoDepositEnabled({ ELLOWIN_DEMO_DEPOSIT: value }), value).toBe(false)
    }
  })

  it("a mensagem não promete o que o site não tem (sem prazo nem 'garantia')", () => {
    expect(DEMO_DEPOSIT_OFF_MESSAGE).toMatch(/desativado/)
    expect(DEMO_DEPOSIT_OFF_MESSAGE).not.toMatch(/garantia|24\/7|em minutos|\d+ (dias|horas)/i)
  })
})
