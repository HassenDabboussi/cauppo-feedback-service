ALTER TABLE "customer_feedback"
  ALTER COLUMN "customer_id" TYPE text USING "customer_id"::text;--> statement-breakpoint
ALTER TABLE "order_feedback_projection"
  ALTER COLUMN "customer_id" TYPE text USING "customer_id"::text;
