ALTER TABLE "invoices" ADD COLUMN "plan_code" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "payment_method" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "paypal_order_id" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "paypal_capture_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_paypal_capture_uq" ON "invoices" USING btree ("paypal_capture_id");