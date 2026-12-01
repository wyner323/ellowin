# Pendências que dependem de você

Lista única de tudo o que o Claude **não consegue** fazer sozinho: acessos (Vercel, GitHub, Neon, Google),
decisões de negócio ou jurídicas e verificações que exigem um login de teste. Marque `[x]` quando fizer e
avise o Claude, que então cuida do que vem depois (teste, ajuste de código, verificação no site).

Atualizado em 2026-10-11. O que já foi entregue está no histórico do Git; aqui só entra o que está em aberto.

---

## 1. Segurança e configuração (fazer primeiro)

- [ ] **Trocar o `BETTER_AUTH_SECRET` na Vercel.** O atual é fraco (7 caracteres) e aparece como aviso em todo build.
  1. Gere um novo: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
  2. Vercel → Project → Settings → Environment Variables → `BETTER_AUTH_SECRET` (Production, e Preview/Development se
     tiverem o mesmo valor fraco) → salve e faça **redeploy**. Todo mundo é deslogado, é esperado.
  3. Avise o Claude: ele confere login/logout e acrescenta um aviso no código para segredo com menos de 32 caracteres.
- [ ] **Criar o segredo `CRON_SECRET` no GitHub** (Settings → Secrets and variables → Actions), com o **mesmo valor** do
  `CRON_SECRET` da Vercel. Sem isso, a rotina de 15 em 15 minutos (reembolsos por prazo, liberações automáticas e a
  conferência do dinheiro) só roda uma vez por dia, e cada execução do workflow "SLA sweep" fica vermelha (com e-mail do GitHub) até o segredo existir.
- [ ] **Definir `DELIVERY_ENCRYPTION_KEY` na Vercel** (32 bytes em base64, mesmo gerador acima) e fazer redeploy. Depois peça
  ao Claude para criptografar os dados de entrega já gravados (`scripts/encrypt-delivery-payloads.mjs`, primeiro em
  simulação). **Guarde a chave em local seguro**: perdê-la torna os dados criptografados ilegíveis.
- [ ] **Fixar a loja de Blob do app (`ELLOWIN_BLOB_HOST`) na Vercel.** Hoje o site aceita, como foto de anúncio, avatar ou banner,
  um arquivo de QUALQUER loja do Vercel Blob (o filtro olha só o sufixo `.public.blob.vercel-storage.com` e o seu id no caminho), então
  alguém com uma loja de Blob própria foge da conferência de tipo/tamanho/limite dos uploads e pode trocar a imagem depois. Para fechar:
  1. Abra qualquer foto de anúncio no site (clique direito > copiar endereço da imagem) e pegue só o host, por exemplo
     `abc123xyz.public.blob.vercel-storage.com`.
  2. Vercel > Settings > Environment Variables > `ELLOWIN_BLOB_HOST` = esse host (Production), e faça redeploy (o `next.config` lê no build).
  3. Avise o Claude: ele confere que as fotos continuam aparecendo. A variável fecha também o curinga do otimizador de imagens e da CSP.
- [ ] **Configurar o Sentry (monitoramento de erros):** criar um projeto (plataforma Next.js), colocar
  `NEXT_PUBLIC_SENTRY_DSN` na Vercel e fazer **redeploy** (a variável é lida no build). Opcional, para erros legíveis:
  `SENTRY_ORG`, `SENTRY_PROJECT` e `SENTRY_AUTH_TOKEN`.
- [ ] **Confirmar o envio de e-mail em produção:** `RESEND_API_KEY` e `ELLOWIN_EMAIL_FROM` na Vercel e o domínio remetente
  verificado no Resend. Sem isso, os e-mails de pedido, disputa e o alerta da conferência falham em silêncio.
- [x] **Login com Google — FEITO e testado (2026-10-12):** cliente OAuth "Ellowin (site)" no Google Cloud (projeto "My First
  Project"), `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` na Vercel (Produção), Branding preenchido (início, `/termos` como
  privacidade e termos, domínio `ellowin.com.br`), app **Em produção** e login de teste com conta Google funcionou. Sobram só:
  (a) trocar o e-mail de suporte da tela de consentimento (hoje é o e-mail pessoal) em Google Auth Platform → Branding quando
  houver um e-mail do domínio; (b) guardar a chave secreta em local seguro (o Google não a mostra de novo; se perder, crie outra
  no mesmo cliente); (c) trocar o `BETTER_AUTH_SECRET` (item acima), que derruba as sessões atuais.

- [ ] **Google Search Console (o que faz os anúncios aparecerem no Google).** O código já entrega sitemap, dados estruturados e títulos
  com preço; falta o Google saber que o site existe. O Google **não** aceita aviso instantâneo como o Bing (o IndexNow que o site já usa),
  então o caminho é este, uma vez só:
  1. Acesse https://search.google.com/search-console → **Adicionar propriedade** → "Domínio" → `ellowin.com.br` e confirme pelo DNS
     (registro TXT no painel de onde o domínio está registrado).
  2. Em **Sitemaps**, envie `https://ellowin.com.br/sitemap.xml`. Ele lista só o que vale indexar (anúncios ativos, categorias e jogos com
     anúncio ou texto próprio) e se atualiza sozinho a cada visita.
  3. Em **Inspeção de URL**, cole o endereço de um anúncio e clique em **Solicitar indexação** (vale para alguns por dia; use nos mais
     importantes: a home, `/jogos`, as 4 categorias).
  4. Depois de alguns dias, em **Aprimoramentos → Produtos** o Google mostra se os dados estruturados dos anúncios estão válidos; se
     aparecer erro, mande para o Claude ajustar.
  5. Opcional: conta no **Bing Webmaster Tools** (importar do Search Console em 1 clique). O IndexNow já avisa o Bing a cada anúncio
     publicado, mas o painel mostra se está funcionando.
  Quanto tempo leva: o Google costuma indexar páginas novas em dias a semanas e só sobe no ranking com o tempo, links e avaliações;
  ninguém consegue garantir posição. **Google Shopping (Merchant Center) não incluí de propósito:** as regras dele restringem venda de
  contas de jogo e moedas virtuais; só vale a pena depois de ler a política atual.

- [ ] **Aplicar as migrações 0009 (visualizações dos anúncios) e 0010 (meta do mês) no banco de produção.** Criam a tabela `product_view_daily` (um contador por anúncio por dia,
  sem IP nem dado pessoal), que alimenta as visitas e a taxa de conversão do painel do vendedor, e a tabela `seller_goal` (a meta de receita do mês de cada vendedor). Um só `pnpm db:migrate` aplica as duas. Enquanto não for aplicada, o site funciona normalmente:
  as visitas aparecem como "—", o cartão "Meta do mês" não aparece e o erro de contagem vai para o Sentry. Como aplicar: no seu terminal, na pasta do projeto, `pnpm db:migrate`
  (ele mostra o banco de destino e pede a confirmação digitando "sim"). Depois, as visitas começam a ser contadas a partir da próxima abertura de anúncio.
  A tabela é só de contadores; se quiser mencionar isso nos `/termos` ou na política de privacidade, é decisão sua (não é dado pessoal).

- [ ] **Migrações 0012 (respostas às avaliações) e 0013 (favoritos).** Entram no mesmo `pnpm db:migrate` das anteriores. Até serem aplicadas o site funciona: a aba "Avaliações" do vendedor mostra as avaliações e avisa que as respostas ainda
  não estão disponíveis, o botão "Guardar nos favoritos" não aparece e a página /favoritos avisa que ainda não está disponível; nada de público quebra.
- [ ] **Migração 0015 (categorias novas, aprovação de vendedor, análise de estoque, dados do comprador).** Entra no mesmo `pnpm db:migrate`. Cria `seller_category_approval`, `stock_batch` (+ coluna `batchId` nos itens) e `order_buyer_info`, e **aprova automaticamente quem já tinha anúncio de gift card** (para as vendas atuais não pararem). Até ser aplicada: gift cards seguem abertos como antes, as categorias novas restritas (recargas, assinaturas, keys, redes sociais) ficam fechadas e a compra não pede dados do comprador. Depois de aplicada, a moderação trabalha em `/admin/categorias` (pedidos dos vendedores) e `/admin/estoque` (lotes pendentes): é trabalho humano novo, com fila. Decisões suas: (1) se a análise de estoque fica ligada para todos os vendedores de gift card (é o padrão) ou só para os novos; (2) o texto das regras de cada categoria está em `lib/category-rules.ts` e vale revisar com um advogado, principalmente **redes sociais** (várias redes proíbem vender conta nos próprios termos) e **cursos** (direito autoral).
- [ ] **Migração 0014 (regras de valor no banco).** Também entra no `pnpm db:migrate`: CHECK de preço > 0, estoque ≥ 0, valor/taxa/líquido do pedido, nota de 1 a 5 e saldo do extrato ≥ 0. Elas nascem `NOT VALID` (valem para toda linha nova ou alterada, sem reprovar a migração por dado antigo). Depois de migrar, rode uma vez no console SQL da Neon, para conferir o histórico: `ALTER TABLE "product_variant" VALIDATE CONSTRAINT variant_price_positive; ... variant_stock_nonneg; ALTER TABLE "order" VALIDATE CONSTRAINT order_amount_positive; ... order_split_nonneg; ALTER TABLE "review" VALIDATE CONSTRAINT review_rating_range; ALTER TABLE "wallet_transaction" VALIDATE CONSTRAINT wallet_tx_balance_nonneg;`. Se alguma falhar, o erro mostra que há uma linha antiga fora da regra: me avise em vez de apagar a constraint.

- [ ] **Ligar a entrega automática (estoque de itens cifrados).** O código já está no ar, mas a opção "Automática" só aparece para o vendedor quando as duas coisas abaixo existem; sem elas o site segue
  como hoje, com entrega manual. Ordem:
  1. Definir `DELIVERY_ENCRYPTION_KEY` na Vercel (item de segurança acima) e rodar `node scripts/encrypt-delivery-payloads.mjs` para cifrar os dados de entrega antigos. **Guarde uma cópia da chave fora da Vercel:**
     se ela se perder, os itens cadastrados no estoque não podem mais ser lidos.
  2. `pnpm db:migrate` (a migração 0011 cria a tabela do estoque e **converte os anúncios "automáticos" antigos para entrega manual com prazo de 24 horas**: eles só tinham o rótulo, o vendedor entregava à mão e o pedido
     nascia sem prazo, então nunca era reembolsado por atraso). Se quiser saber quantos serão convertidos antes, peça que eu conte (só leitura).
  Depois disso, vendedores aprovados de **gift cards e contas** podem escolher "Automática" no anúncio e cadastrar os itens em Meus anúncios → Estoque. Qualquer vendedor aprovado pode usar (sem trava de vendas);
  vale acompanhar a taxa de disputa dos vendedores automáticos. Desenho completo: `docs/entrega-automatica.md`.

## 2. Dados de demonstração no banco de produção

- [ ] **Corrigir as vendas inflamadas dos anúncios de exemplo 1 a 6.** O Claude foi impedido de escrever no banco de
  produção, então rode no console da Neon (ou libere uma regra de permissão para ele rodar):

  ```sql
  BEGIN;
  UPDATE "product" p
     SET "salesCount" = (SELECT count(*)::int FROM "order" o
                          WHERE o."productId" = p."id" AND o."status" = 'concluido')
   WHERE p."id" BETWEEN 1 AND 6;
  SELECT "id", "salesCount" FROM "product" WHERE "id" BETWEEN 1 AND 6 ORDER BY "id";
  COMMIT;
  ```

  Resultado esperado para os ids 1 a 6: **2, 0, 2, 1, 2, 0** (hoje: 129, 64, 941, 1523, 88, 42).
- [ ] **Duas contas de exemplo (`@ellowin.dev`) compartilham o mesmo CPF.** Isso impede criar um índice único de CPF no
  banco (hoje a unicidade só é conferida pelo app, e uma corrida poderia duplicar). Escolha qual conta alterar ou
  apagar (uma delas é dona dos anúncios de exemplo ativos). Depois o Claude cria o índice.

## 3. Decisões suas (negócio e jurídico)

- [x] **Página pública da loja de uma conta excluída — feito (2026-10-17):** depois da exclusão (LGPD), `/loja/<nome>` e os anúncios
  pausados da conta passam a dar 404 e o avatar e o banner são apagados do Blob. As linhas continuam no banco (retenção legal); só
  deixam de ser públicas. Se a retenção exigir manter algo público, é só dizer.
- [x] **Moderação e os dados de entrega — resolvido por padrão (2026-10-12):** moderador e administrador (quando não são
  parte do pedido) só leem os "Dados da entrega" decifrados **enquanto a disputa do pedido está aberta** (`aberta` ou
  `em_analise`); sem disputa ou com a disputa encerrada, veem o pedido mas não as credenciais. Comprador e vendedor leem
  sempre. É a opção de menor acesso que ainda permite julgar. Se preferir outra (manter tudo aberto à moderação, ou
  esconder sempre), é só dizer: é uma constante e um teste.
- [x] **Texto do código de telefone — ajustado (2026-10-12):** o e-mail e o aviso na tela agora dizem "Ainda não enviamos
  códigos por SMS, por isso ele chega por email" (antes citavam "ambiente de testes", e isso chegava a clientes reais).
  Quando houver SMS de verdade (item de KYC/SMS), o canal e o texto mudam juntos; se quiser outra redação, é só dizer.
- [ ] **Conflito de interesse na moderação de denúncias** (mudança já publicada em `be45763`): moderador que é parte
  do caso (quem denunciou, o denunciado ou o dono do anúncio) não assume nem decide a denúncia, a mesma regra que
  as disputas já tinham. Confirme que é isso mesmo que você quer.
- [ ] **Nome da proteção ao comprador** (como TradeShield ou GamerProtect nos concorrentes). Verifique se não há marca
  registrada. Hoje o bloco na página do anúncio é "Como protegemos sua compra", sem nome.
- [x] **Janela de conferência contada da entrega** (feito em 2026-10-17): a liberação automática ao vendedor é **7 dias
  depois da entrega**, e o código, a central de ajuda e a página dos jogos já dizem isso. Pedidos entregues antes dessa
  data mantêm o prazo antigo (7 dias da compra). Os `/termos` foram ajustados (próximo item).
- [ ] **Revisar o texto jurídico de `/termos` com um advogado.** Em 2026-10-18 o Claude, a seu pedido, corrigiu os três
  trechos que contradiziam o sistema (liberação automática: 7 dias após a entrega; cadastro de vendedor em etapas, sem
  "níveis com limites"; "central de segurança" trocada por "canal de contato da Central de ajuda") e incluiu que a moderação vê
  os dados de entrega durante uma disputa aberta. É correção de fato, não revisão jurídica. Atenção: o texto diz que os dados de
  entrega "ficam cifrados no banco", o que só é verdade depois de definir `DELIVERY_ENCRYPTION_KEY` (item acima).
- [ ] **Canal de contato e horário do suporte.** Defina o e-mail (e o horário, sem prometer 24/7 sem equipe) e coloque
  `ELLOWIN_SUPPORT_EMAIL` (e, se quiser, `ELLOWIN_SUPPORT_HOURS`, por exemplo "Segunda a sexta, das 9h às 18h") na
  Vercel. Não precisa de redeploy. Até lá a Central de ajuda diz que ainda não há canal direto.
- [ ] **Plano da Neon e a primeira requisição lenta.** A primeira visita depois de um período parado levou cerca de
  5,7 s (o banco "dorme"). Confirme a cota de horas de computação do seu plano antes de qualquer ping de
  manutenção. **Não** trocar `.github/workflows/sla-sweep.yml` para rodar a cada 5 minutos sem essa confirmação:
  esgotar a cota suspende o banco e derruba o site.

## 4. Para destravar verificações que o Claude não consegue fazer sozinho

- [ ] **Um login de teste de comprador e outro de vendedor** (contas de teste, não as de verdade). Com elas o Claude
  verifica no site publicado o que hoje só está coberto por testes automáticos: o fluxo de compra (diálogos e avisos),
  criar um anúncio com rank e região, o painel do vendedor e a carteira.
- [ ] **Verificação de identidade de verdade (KYC) e SMS de verdade.** Hoje o CPF só tem o dígito verificador conferido, o
  "documento" do vendedor são nomes de arquivo e o código do telefone chega por e-mail. Para ser real precisa de um
  provedor (decisão sua ou do grupo).
- [ ] **Gateway de pagamento** (adiado por você). Quando for a hora, o Claude precisa antes de: exigir e-mail confirmado
  no depósito (hoje o depósito de demonstração só exige estar logado) e trocar a mensagem do saque "Saldo disponível
  insuficiente", que hoje aparece também para falhas que não são de saldo.

- [ ] **Preparar o preview do teste de carga** (os agentes já estão prontos em `loadtest/`, mas nunca rodaram contra o app
  real). Passo a passo em `loadtest/README.md`: um projeto novo e vazio na Neon, migrações e `pnpm loadtest:seed`, um
  branch `loadtest` na Vercel com `ELLOWIN_LOADTEST=1` e a `DATABASE_URL` do banco novo (e todas as variáveis `POSTGRES_*`
  sobrescritas). Depois, `pnpm loadtest --alvo <preview> --agentes sondagem,abuso`. Para os perfis `estresse` e `pico`, avisar
  a Vercel antes. Nunca apontar para `ellowin.com.br` (o corredor recusa).

- [ ] **Aplicar a migração 0016 (chave de idempotência)** com `pnpm db:migrate` (só cria a tabela `idempotency_key`; é seguro e pode ir a qualquer
  hora: sem ela o site funciona como antes, sem a proteção contra clique duplo em compra, saque e depósito).

- [ ] **No dia em que houver gateway de pagamento:** definir `ELLOWIN_DEMO_DEPOSIT=off` na Vercel (some o "Adicionar saldo" de mentira da tela e da ação)
  e creditar saldo só por webhook assinado do gateway, idempotente pelo id do pagamento. Hoje o interruptor está LIGADO de propósito (sem ele ninguém
  consegue saldo no site publicado). Para desligar já, basta criar a variável.

- [ ] **Aplicar a migração 0017 (datas com fuso)** com `pnpm db:migrate`. Converte as 63 colunas de data de `timestamp` para `timestamptz` sem mudar nenhum
  instante (a conversão é explícita em UTC). Pode ser aplicada antes ou depois do deploy: o código funciona nos dois estados. Em tabelas pequenas leva segundos;
  antes, se quiser, tire um backup/branch do Neon. Depois dela, uma máquina fora de UTC deixa de gravar e ler datas deslocadas.

- [ ] **Aplicar a migração 0018 (e-mail e CPF únicos no banco)** com `pnpm db:migrate`. Ela só cria cada índice se NÃO houver duplicata já gravada; se houver, a
  migração segue e imprime um WARNING com o comando exato. Para conferir antes (somente leitura) e depois:
  `SELECT lower(email), count(*) FROM "user" GROUP BY 1 HAVING count(*) > 1;` e `SELECT cpf, count(*) FROM profile WHERE cpf IS NOT NULL GROUP BY 1 HAVING count(*) > 1;`
  (contas de teste suas podem aparecer aqui). Para saber se os índices existem: `SELECT indexname FROM pg_indexes WHERE indexname IN ('profile_cpf_unique_idx','user_email_lower_unique_idx');`

## 5. Limpeza e ajustes de repositório

- [ ] Apagar à mão a pasta vazia `.claude/worktrees/elated-goldstine-196bb8` (o OneDrive a mantém travada).
- [ ] Opcional: ligar a proteção de branch no GitHub exigindo a CI verde (Settings → Branches → Branch protection rules).

---

## Coisas para lembrar no futuro (não são ações agora)

- Hoje só existem os status de vendedor "em andamento" e "aprovado". **Se um dia houver suspensão de vendedor**, é preciso
  travar `saveStoreStep` e `savePayoutStep`, que hoje devolveriam a conta a "em andamento" e reaprovariam.
- Os testes de login usam um Better Auth simulado: a criptografia real de senha, os cookies de sessão e a ligação com o
  Google só se confirmam com o login de teste acima.
- O banco de teste em memória tem uma única conexão, então a corrida entre duas transações simultâneas não é testada.
