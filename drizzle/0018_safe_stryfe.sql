-- Identidade unica no banco: um e-mail (sem diferenciar caixa) e um CPF por conta.
-- O app ja recusa os dois antes de gravar (lib/validation + registerUser), mas a conferencia sozinha deixa duas inscricoes
-- simultaneas passarem, e um caminho que nao passa pelo app (Google, script, semente) pode gravar "Ana@x.com" ao lado de "ana@x.com".
--
-- Cada indice so e criado se NAO houver duplicata ja gravada: com duplicata, um CREATE UNIQUE INDEX falharia e derrubaria esta
-- e todas as migracoes pendentes junto. Nesse caso a migracao segue, avisa com WARNING (veja a saida do `pnpm db:migrate`) e o
-- indice fica por criar: corrija as linhas repetidas e rode o CREATE UNIQUE INDEX indicado na mensagem (PENDENCIAS.md).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "profile" WHERE "cpf" IS NOT NULL GROUP BY "cpf" HAVING count(*) > 1) THEN
    RAISE WARNING 'profile_cpf_unique_idx NAO foi criado: ha CPF repetido em "profile". Corrija e rode: CREATE UNIQUE INDEX "profile_cpf_unique_idx" ON "profile" USING btree ("cpf") WHERE "cpf" IS NOT NULL;';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "profile_cpf_unique_idx" ON "profile" USING btree ("cpf") WHERE "cpf" IS NOT NULL;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "user" GROUP BY lower("email") HAVING count(*) > 1) THEN
    RAISE WARNING 'user_email_lower_unique_idx NAO foi criado: ha e-mail repetido (sem diferenciar caixa) em "user". Corrija e rode: CREATE UNIQUE INDEX "user_email_lower_unique_idx" ON "user" USING btree (lower("email"));';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "user_email_lower_unique_idx" ON "user" USING btree (lower("email"));
  END IF;
END $$;
