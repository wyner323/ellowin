# Teste de carga e de segurança (agentes)

Dois corredores: o **HTTP** (quatro agentes, abaixo) e o de **navegador** (seção própria mais adiante, para o que exige sessão: login, compra, corrida da última unidade). Os quatro agentes HTTP são em Node puro (sem instalar nada: usam o `fetch` do Node) que testam um **deploy de preview** do Ellowin com um **banco descartável**. Nunca a produção.

| Agente | O que faz | Volume |
|---|---|---|
| `sondagem` | De fora e sem login, confere 18 pontos: cabeçalhos, CSP com nonce, `.map`, arquivos internos, server action de outra origem, rotas do Better Auth desativadas, cron sem segredo, uploads sem login, painéis sem login, entradas malformadas, XSS refletido, métodos estranhos, CORS, 404 sem rastro de pilha, `security.txt`. | ~100 pedidos |
| `abuso` | Quatro rajadas pequenas (60 sugestões, 20 cron sem segredo, 20 uploads sem login, 30 buscas sem cache): a recusa continua a mesma e sem 5xx? | ~150 pedidos |
| `leitura` | Visitante navegando (home, catálogo, categorias, jogos, anúncios, lojas, ajuda), com os anúncios descobertos no sitemap do alvo. | pelo perfil |
| `busca` | Busca com termo, ordem, faixa de preço, categoria, página e as sugestões do campo de busca. | pelo perfil |

A carga é **modelo aberto**: os pedidos chegam na taxa do perfil mesmo que o servidor fique lento (como visitantes de verdade). Se o alvo passa de 25% de erros nas últimas 50 respostas, ou o p95 passa de 15 s, o corredor **para sozinho**.

## Agentes HTTP: perfis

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

3. **Dados sintéticos** (recusa qualquer banco que já tenha usuário). Para o agente de navegador acrescente `--compradores N` e a senha das contas sintéticas (invente uma de 12+ caracteres; ela só vale neste banco descartável e fica só no seu terminal):

   ```powershell
   $env:LOADTEST_DATABASE_URL = "COLE-A-URL-DO-BANCO-NOVO"
   $env:LOADTEST_PASSWORD = "SENHA-INVENTADA-DE-12-OU-MAIS"
   corepack pnpm loadtest:seed --banco-descartavel --compradores 10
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

## Agente de navegador (sessões de verdade)

Playwright com várias sessões ao mesmo tempo, usando os mesmos botões e rótulos dos testes de ponta a ponta (`e2e/`). Cobre o que o corredor HTTP não alcança (as server actions):

| Cenário | O que faz | O que reprova |
|---|---|---|
| `jornada` | Cada comprador, em paralelo: entra, navega, abre o anúncio, compra (dinheiro em custódia), o vendedor entrega, o comprador confirma e avalia, o vendedor responde e um visitante vê a avaliação. | qualquer passo que falhe, erro de JavaScript, resposta 5xx |
| `ultima-unidade` | Todos clicam em "Confirmar compra" no mesmo instante no anúncio de **uma** unidade. | diferente de exatamente 1 vencedor, ou perdedor sem recusa na tela |
| `conferencia` | O admin abre a "Conferência da carteira" (a mesma checagem que roda em produção) depois da movimentação. | qualquer inconsistência de dinheiro |
| `disputa` | Cada comprador, em paralelo: compra, abre a disputa, comprador e vendedor trocam mensagens, um moderador assume e decide (compradores ímpares ganham, pares perdem) e as duas partes veem a decisão. O saldo do comprador tem que fechar: volta ao que era se ganhou, fica R$ 50,00 menor se perdeu, e a custódia volta ao que era. | passo que falhe, saldo ou custódia que não fecha |
| `disputa-concorrente` | Dois moderadores decidem a **mesma** disputa no mesmo instante, um a favor de cada lado. | diferente de 1 decisão que vale e 1 recusada ("já foi encerrada"), ou saldo que não bate com a decisão que ficou |
| `deposito` | 4 sessões da **mesma** carteira depositam R$ 3.000,00 ao mesmo tempo; o teto diário de R$ 10.000,00 vale para a soma. | número de depósitos que valeram diferente do esperado (3), ou saldo final errado |
| `saque` | 4 sessões da **mesma** carteira (R$ 500,00) pedem saque de R$ 300,00 ao mesmo tempo. | mais de 1 saque valendo, ou saldo final errado |
| `forca-bruta` | Senha errada na mesma conta e em várias contas inexistentes: o limite de tentativas tem que aparecer. **Bloqueia o login deste IP por ~10 min.** | não bloquear |

```powershell
$env:LOADTEST_PASSWORD = "A-MESMA-SENHA-DO-SEMEADOR"
corepack pnpm loadtest:browser --alvo https://SEU-PREVIEW.vercel.app --sessoes 5
# só alguns cenários / outro navegador:
corepack pnpm loadtest:browser --alvo https://SEU-PREVIEW.vercel.app --sessoes 5 --cenarios jornada,conferencia --canal chrome
```

- **Navegador:** o padrão é o Chromium do Playwright (`pnpm exec playwright install chromium` baixa uma vez); `--canal chrome` usa o Chrome instalado.
- **Limites:** até 20 sessões; **acima de 10 exige `--avisei-vercel`**. O login tem limite por IP (30 em 10 min) e cada sessão, o vendedor, o admin, os dois moderadores, o sacador e o depositante gastam uma entrada (cada conta entra uma vez por rodada): repetir a rodada em seguida esbarra nesse limite, e o relatório diz isso ("login recusado pelo limite de tentativas deste IP"). Espere ~10 min.
- **Uma rodada por banco para a corrida:** a última unidade só existe uma vez. Para repetir a corrida, semeie um banco novo. A `jornada` pode repetir (cada rodada usa texto próprio; há 5 unidades por anúncio de jornada).
- Mesmas travas do corredor HTTP (produção recusada, selo de teste, catálogo sintético) antes de abrir o navegador. Capturas de tela das falhas ficam em `loadtest/results/…-navegador-capturas/`.
- A parte "Avisos (passaram, mas olhe)" do relatório lista o que só deu certo ao recarregar a página.

### Rodar tudo na sua máquina (sem Vercel nem Neon)

Com um Postgres descartável local (o mesmo `PG_TEST_URL` dos testes de concorrência) e `pnpm build` feito:

```powershell
$env:PG_TEST_URL = "postgresql://postgres:postgres@localhost:5432/postgres"
$env:LOADTEST_PASSWORD = "SENHA-INVENTADA-DE-12-OU-MAIS"
corepack pnpm loadtest:local --compradores 8        # semeia o banco ellowin_lt e sobe o app em http://localhost:3200

# em outro terminal:
corepack pnpm loadtest --alvo http://localhost:3200 --agentes sondagem,abuso
corepack pnpm loadtest:browser --alvo http://localhost:3200 --sessoes 8 --avisei-vercel --canal chrome
```

(`--avisei-vercel` aqui é só para passar de 10 sessões; localmente não há Vercel para avisar.) Foi assim que os agentes foram validados contra o app real: os 18 pontos da sondagem, as rajadas, 8 jornadas completas em paralelo, a corrida da última unidade (1 vencedor, 7 recusados) e a conferência da carteira, que reprovou quando adulterei R$ 1,00 numa carteira no banco de teste.

## O que isto ainda NÃO cobre

- **Cadastro, verificação de e-mail, cancelamento de pedido e reembolso automático por prazo** no navegador: a jornada cobre compra até avaliação, a disputa cobre abertura até decisão, e as corridas cobrem última unidade, decisão simultânea, depósito e saque. O resto tem testes de corrida em Postgres real (`app/actions/concurrency.pg.test.ts`) e de ponta a ponta (`e2e/`).
- **Uma rodada por banco** vale para as corridas (a última unidade, o saque de R$ 500,00 e o teto de depósito só existem uma vez; o saque também tem limite de 5 pedidos por hora por conta). Para repetir, semeie um banco novo.
- **Rede real:** rodando na sua máquina contra `localhost`, a latência não inclui a ida e volta até os EUA nem o cache da CDN; os números de um preview da Vercel são os que valem.
- Os agentes foram validados contra um **site de mentira** (uma versão correta e uma com falhas plantadas, com a trava de cada regra quebrada de propósito) e contra o **app real em Postgres local**. Ainda não rodaram contra um **preview da Vercel**: isso acontece na primeira vez que você apontar para o seu.
