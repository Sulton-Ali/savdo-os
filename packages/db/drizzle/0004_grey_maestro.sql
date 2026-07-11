DROP INDEX "product_variants_merchant_sku_uq";--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "low_stock_threshold" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "product_variants_merchant_sku_uq" ON "product_variants" USING btree ("merchant_id","sku") WHERE "product_variants"."status" = 'active';