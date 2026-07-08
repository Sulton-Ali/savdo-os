-- pre-existing duplicate open links: keep the newest pending invoice per order,
-- cancel the rest, so the unique index below can build on any dev database
UPDATE "invoices" SET "status" = 'cancelled'
WHERE "status" = 'pending'
  AND "id" NOT IN (
    SELECT DISTINCT ON ("order_id") "id" FROM "invoices"
    WHERE "status" = 'pending'
    ORDER BY "order_id", "created_at" DESC
  );--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_order_pending_uq" ON "invoices" USING btree ("order_id") WHERE "invoices"."status" = 'pending';
