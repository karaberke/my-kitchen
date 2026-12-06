ALTER TABLE "grocery_list" DROP CONSTRAINT "grocery_list_status_chk";--> statement-breakpoint
ALTER TABLE "grocery_line" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "grocery_list_household_checklist_uq" ON "grocery_list" USING btree ("household_id") WHERE "grocery_list"."status" = 'checklist';--> statement-breakpoint
ALTER TABLE "grocery_list" ADD CONSTRAINT "grocery_list_status_chk" CHECK ("grocery_list"."status" in ('draft','shopping','completed','checklist'));