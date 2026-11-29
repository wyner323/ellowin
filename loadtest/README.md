# Teste de carga e de segurança (agentes)

Quatro agentes em Node puro (sem instalar nada: usam o `fetch` do Node) que testam um **deploy de preview** do Ellowin com um **banco descartável**. Nunca a produção.

| Agente | O que faz | Volume |
|---|---|---|
| `sondagem` | De fora e sem login, confere 18 pontos: cabeçalhos, CSP com nonce, `.map`, arquivos internos, server action de outra origem, rotas do Better Auth desativadas, cron sem segredo, uploads sem login, painéis sem login, entradas malformadas, XSS refletido, métodos estranhos, CORS, 404 sem rastro de pilha, `security.txt`. | ~100 pedidos |
| `abuso` | Quatro rajadas pequenas (60 sugestões, 20 cron sem segredo, 20 uploads sem login, 30 buscas sem cache): a recusa continua a mesma e sem 5xx? | ~150 pedidos |
| `leitura` | Visitante navegando (home, catálogo, categorias, jogos, anúncios, lojas, ajuda), com os anúncios descobertos no sitemap do alvo. | pelo perfil |
| `busca` | Busca com termo, ordem, faixa de preço, categoria, página e as sugestões do campo de busca. | pelo perfil |

A carga é **modelo aberto**: os pedidos chegam na taxa do perfil mesmo que o servidor fique lento (como visitantes de verdade). Se o alvo passa de 25% de erros nas últimas 50 respostas, ou o p95 passa de 15 s, o corredor **para sozinho**.

## Perfis

| Perfil | Pico | Duração | Pede aviso à Vercel |
|---|---|---|---|
| `fumaca` | 2 req/s | 30 s | não |
| `rampa` | 25 req/s | 3 min | não |
| `estresse` | 100 req/s | 5 min | **sim** |
| `pico` | 80 req/s (salto) | ~2 min | **sim** |

## As travas (todas falham fechado, todas têm teste)

1. **Produção recusada.** `ellowin.com.br` e qualquer subdomínio, sempre. Só entram máquina local, `*.vercel.app` e hosts em `LOADTEST_ALLOW_HOSTS`. IP direto, `http` fora da máquina local e usuário/senha na URL são recusados.
2. **O alvo precisa se anunciar.** O deploy só responde com o cabeçalho `x-ellowin-loadtest: ready` se tiver `ELLOWIN_LOADTEST=1` **e** não for produção (`proxy.ts`). Um alias de produção nunca envia o cabeçalho, então é barrado.
3. **O banco por trás precisa ser descartável.** O corredor lê o sitemap do alvo: se algum anúncio não for sintético (`carga-<número>`, ou os dois da semente do E2E), recusa. É isso que pega um preview que herdou a `DATABASE_URL` de produção.
4. **Perfil pesado exige `--avisei-vercel`.** Você confirma que a Vercel foi avisada.
5. **Tudo no mesmo caminho.** O cliente só resolve caminhos contra a origem do alvo; um caminho nunca troca o host. Redirecionamentos não são seguidos.
6. **O tráfego se identifica** (`User-Agent: EllowinLoadTest/1.0`).

## Preparar o preview (uma vez, só você pode)

> Por que um projeto novo e não um *branch* da Neon: um branch copia os dados reais (CPF, telefones). O teste usa dados inventados.

1. **Neon:** crie um **projeto novo e vazio** (ex.: `ellowin-loadtest`) e copie a URL de conexão dele.
2. **Migrações no banco novo** (a variável do terminal vale mais que a do `.env.local`; o script mostra o host e pede "sim"):

   ```powershell
   $env:DATABASE_URL = "COLE-A-URL-DO-BANCO-NOVO"
   corepack pnpm db:migrate
   ```

3. **Dados sintéticos** (recusa qualquer banco que já tenha usuário):

   ```powershell
   $env:LOADTEST_DATABASE_URL = "COLE-A-URL-DO-BANCO-NOVO"
   corepack pnpm loadtest:seed --banco-descartavel
   ```

4. **Vercel → um branch só para isso** (ex.: `loadtest`), e em *Settings → Environment Variables* defina com escopo **Preview** e esse branch:
   - `ELLOWIN_LOADTEST` = `1`
   - `DATABASE_URL` = a do banco novo. **Sobrescreva também** `DATABASE_URL_UNPOOLED`, `POSTGRES_URL`, `POSTGRES_URL_NON_POOLING`, `POSTGRES_PRISMA_URL`, `POSTGRES_URL_NO_SSL` e as `PG*`/`NEON*` que a integração da Neon tiver posto: variável marcada para "todos os ambientes" vaza para o preview.
   - `BETTER_AUTH_SECRET` = um valor novo e forte (nunca o de produção).
   - **Não defina** `RESEND_API_KEY`, `BLOB_READ_WRITE_TOKEN`, `CRON_SECRET`, `ELLOWIN_ADMIN_EMAIL`.
5. Faça o deploy do branch. Se a Proteção de Deploy da Vercel estiver ligada, gere o segredo de *Protection Bypass for Automation* e use-o abaixo.

## Rodar

```powershell
# Primeiro só as verificações (ninguém é pressionado):
$env:VERCEL_AUTOMATION_BYPASS_SECRET = "SEGREDO-DE-BYPASS"   # só se a Proteção de Deploy estiver ligada
corepack pnpm loadtest --alvo https://SEU-PREVIEW.vercel.app --agentes sondagem,abuso

# Fumaça (30 s) e depois rampa (3 min):
corepack pnpm loadtest --alvo https://SEU-PREVIEW.vercel.app --perfil fumaca
corepack pnpm loadtest --alvo https://SEU-PREVIEW.vercel.app --perfil rampa

# Estresse/pico: só depois de avisar a Vercel
corepack pnpm loadtest --alvo https://SEU-PREVIEW.vercel.app --perfil estresse --avisei-vercel
```

O relatório (`.md` e `.json`) fica em `loadtest/results/` (fora do Git). O código de saída é 0 se aprovou, 1 se reprovou e 2 se uma trava recusou. Reprova: qualquer verificação de segurança falha; erro (5xx/rede) acima de 1%; p95 acima de 3 s; carga interrompida pelo disjuntor; ou pedidos que o corredor não conseguiu enviar (o alvo não acompanhou o ritmo).

## Aviso à Vercel (antes de `estresse`/`pico`)

A política de uso da Vercel pede que testes de carga relevantes sejam combinados antes e recomenda fazê-los em deploys de preview. Envie pelo suporte da conta (ticket no painel) algo assim, e só rode depois da resposta:

> Vamos executar um teste de carga **no nosso deploy de preview** `https://SEU-PREVIEW.vercel.app` (projeto Ellowin), com banco de dados descartável e sem e-mails reais. Janela: DATA, das HH:MM às HH:MM (horário de Brasília). Pico: 100 requisições/s, rampa de 5 minutos, origem uma única máquina, `User-Agent: EllowinLoadTest/1.0`. Não é um teste contra a produção. Se algo parecer anormal, podemos parar na hora.

## Depois do teste

- Pause ou apague o deploy do branch `loadtest` e **apague o projeto da Neon** (ele não tem dado real, mas não precisa ficar).
- Compare rodadas: o número só vale contra o da rodada anterior no mesmo preview. Produção tem outra rede, cache de CDN e banco.

## O que isto ainda NÃO cobre (próxima etapa)

- **Ações que exigem sessão** (login, cadastro, compra, saque, disputa): são server actions do Next, que só uma página consegue chamar. Elas já têm testes de corrida em Postgres real (`app/actions/concurrency.pg.test.ts`) e de ponta a ponta (`e2e/`). O próximo agente deve ser um **navegador** (Playwright) com várias sessões em paralelo contra este mesmo preview, usando as contas sintéticas.
- **Limite de tentativas de login por IP** (`lib/rate-limit.ts`): só se vê com o agente de navegador.
- Os agentes foram validados contra um **site de mentira** (uma versão correta e uma com falhas plantadas) e a trava de cada regra foi quebrada de propósito para provar que os testes reclamam. Eles ainda **não rodaram contra o app real**: isso acontece na primeira vez que você apontar para o preview.
