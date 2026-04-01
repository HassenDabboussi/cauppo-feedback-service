CREATE TYPE "public"."feedback_status" AS ENUM('SUBMITTED', 'READ', 'ARCHIVED');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('PENDING', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED', 'PAID', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "customer_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"order_id" uuid,
	"content" text NOT NULL,
	"rating" integer NOT NULL,
	"status" "feedback_status" DEFAULT 'SUBMITTED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_feedback_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "customer_feedback_rating_check" CHECK ("customer_feedback"."rating" >= 1 AND "customer_feedback"."rating" <= 5)
);
--> statement-breakpoint
CREATE TABLE "order_feedback_projection" (
	"order_id" uuid PRIMARY KEY NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"status" "order_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
