ALTER TABLE "customer_feedback"
  ADD CONSTRAINT "customer_feedback_order_id_order_feedback_projection_order_id_fk"
  FOREIGN KEY ("order_id") REFERENCES "order_feedback_projection"("order_id");
