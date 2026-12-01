CREATE TABLE "idempotency_key" (
	"userId" text NOT NULL,
	"action" text NOT NULL,
	"key" text NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"response" jsonb,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_key_userId_action_key_pk" PRIMARY KEY("userId","action","key"),
	CONSTRAINT "idempotency_key_status_check" CHECK ("idempotency_key"."status" in ('pendente', 'concluido'))
);
--> statement-breakpoint
ALTER TABLE "idempotency_key" ADD CONSTRAINT "idempotency_key_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idempotency_key_created_idx" ON "idempotency_key" USING btree ("createdAt");