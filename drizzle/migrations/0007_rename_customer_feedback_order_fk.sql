ALTER TABLE "customer_feedback"
  RENAME CONSTRAINT "customer_feedback_order_id_order_feedback_projection_order_id_f"
  TO "customer_feedback_order_projection_fk";
