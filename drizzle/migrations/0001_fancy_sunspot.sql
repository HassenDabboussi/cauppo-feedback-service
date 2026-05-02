ALTER TABLE "customer_feedback" ALTER COLUMN "content" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "order_feedback_projection" ADD COLUMN "table_number" text;--> statement-breakpoint
ALTER TABLE "order_feedback_projection" ADD COLUMN "total_price" double precision;--> statement-breakpoint
ALTER TABLE "order_feedback_projection" ADD COLUMN "item_count" integer;--> statement-breakpoint
ALTER TABLE "order_feedback_projection" ADD COLUMN "accepted_by_id" text;--> statement-breakpoint
ALTER TABLE "order_feedback_projection" ADD COLUMN "served_at" timestamp with time zone;