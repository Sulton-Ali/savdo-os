CREATE TYPE "public"."channel_pairing_status" AS ENUM('pending', 'started', 'connected', 'expired');--> statement-breakpoint
CREATE TABLE "channel_pairings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"status" "channel_pairing_status" DEFAULT 'pending' NOT NULL,
	"telegram_user_id" text,
	"channel_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "merchant_users_merchant_phone_uq";--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "webhook_secret" text;--> statement-breakpoint
ALTER TABLE "channel_pairings" ADD CONSTRAINT "channel_pairings_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_pairings" ADD CONSTRAINT "channel_pairings_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_pairings_code_uq" ON "channel_pairings" USING btree ("code");--> statement-breakpoint
CREATE INDEX "channel_pairings_merchant_idx" ON "channel_pairings" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "channel_pairings_telegram_user_idx" ON "channel_pairings" USING btree ("telegram_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_users_phone_uq" ON "merchant_users" USING btree ("phone");