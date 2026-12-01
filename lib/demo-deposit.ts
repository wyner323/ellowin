/**
 * Interruptor do depósito de demonstração.
 *
 * Enquanto não há gateway de pagamento, "Adicionar saldo" credita dinheiro de mentira (`addFunds`) a qualquer conta logada,
 * até R$ 10.000 por 24 h: é o que permite exercitar compra, custódia, disputa e saque simulado no site publicado. No dia em
 * que houver pagamento real, o crédito tem que vir de um webhook assinado do gateway (e idempotente pelo id do pagamento), NUNCA
 * de um clique na tela. Este interruptor existe para esse dia: `ELLOWIN_DEMO_DEPOSIT=off` (ou 0 / false / desligado) remove o
 * depósito de demonstração da tela E da ação, sem novo deploy de código.
 *
 * Ligado por padrão de propósito: desligar sozinho em produção tiraria hoje a única forma de ter saldo no site publicado.
 * Pura (sem banco), para a tela e a ação lerem o mesmo valor.
 */
const OFF_VALUES = new Set(["off", "0", "false", "no", "desligado", "nao", "não"])

export function demoDepositEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const raw = env.ELLOWIN_DEMO_DEPOSIT?.trim().toLowerCase()
  return !(raw && OFF_VALUES.has(raw))
}

export const DEMO_DEPOSIT_OFF_MESSAGE = "O depósito de demonstração está desativado. O depósito por Pix chega em breve."
