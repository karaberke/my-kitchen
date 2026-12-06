CREATE TABLE "grocery_aisle_preference" (
	"household_id" uuid NOT NULL,
	"name_normalized" text NOT NULL,
	"category" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grocery_aisle_preference_household_id_name_normalized_pk" PRIMARY KEY("household_id","name_normalized"),
	CONSTRAINT "grocery_aisle_preference_category_chk" CHECK ("grocery_aisle_preference"."category" in ('Produce','Meat & fish','Dairy & eggs','Bakery','Pantry','Spices','Frozen','Beverages','Household','Other'))
);
--> statement-breakpoint
ALTER TABLE "grocery_aisle_preference" ADD CONSTRAINT "grocery_aisle_preference_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE cascade ON UPDATE no action;