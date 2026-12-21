ALTER TABLE "institution_user" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "institution_user" ADD CONSTRAINT "institution_user_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;