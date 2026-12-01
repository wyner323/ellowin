/**
 * Tamanhos máximos dos textos que a pessoa digita, num lugar só: o SERVIDOR recusa acima deles (a defesa de verdade) e o
 * NAVEGADOR usa o mesmo número em `maxLength`/corte, para ninguém escrever 3.000 caracteres e só descobrir ao enviar.
 * Puro (sem banco): vale nos dois lados. `lib/text-limits.test.ts` confere que cada campo e cada ação usam estas constantes.
 */

/** Mensagem do chat do pedido e do chat da disputa. */
export const MAX_CHAT_MESSAGE = 2000
/** "O que aconteceu", ao abrir uma disputa. */
export const MAX_DISPUTE_DESCRIPTION = 2000
/** Justificativa da decisão da moderação. */
export const MAX_DISPUTE_NOTE = 2000
/** Comentário da avaliação. */
export const MAX_REVIEW_COMMENT = 1000
/** Pergunta pública no anúncio. */
export const MAX_QUESTION = 500
/** Resposta do vendedor a uma pergunta. */
export const MAX_QUESTION_ANSWER = 1000
/** Dados da entrega (login, senha, código). */
export const MAX_DELIVERY_PAYLOAD = 5000
/** Nome completo (o do CPF). */
export const MAX_FULL_NAME = 100
/**
 * Senha. O hash de senha é caro de propósito: sem teto, uma senha de 1 MB (o corpo máximo de uma ação) faria o servidor gastar
 * processamento à toa a cada tentativa. 128 é o teto que o Better Auth já usa.
 */
export const MAX_PASSWORD = 128
