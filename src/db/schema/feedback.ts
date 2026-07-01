import { sql } from 'drizzle-orm'
import {
  check,
  doublePrecision,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'

export const feedbackStatusEnum = pgEnum('feedback_status', [
  'SUBMITTED',
  'READ',
  'ARCHIVED',
])

export const orderStatusEnum = pgEnum('order_status', [
  'PENDING',
  'ACCEPTED',
  'PREPARING',
  'READY',
  'SERVED',
  'PAID',
  'CANCELLED',
])

export const orderFeedbackProjection = pgTable('order_feedback_projection', {
  orderId: uuid('order_id').primaryKey(),
  organizationId: text('organization_id'),
  restaurantId: uuid('restaurant_id').notNull(),
  restaurantName: text('restaurant_name'),
  restaurantLogoUrl: text('restaurant_logo_url'),
  customerId: text('customer_id').notNull(),
  participantUserIds: text('participant_user_ids').array(),
  status: orderStatusEnum('status').notNull(),
  serviceMode: text('service_mode'),
  tableNumber: text('table_number'),
  totalPrice: doublePrecision('total_price'),
  itemCount: integer('item_count'),
  acceptedById: text('accepted_by_id'),
  servedAt: timestamp('served_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
})

export const customerFeedback = pgTable(
  'customer_feedback',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    customerId: text('customer_id').notNull(),
    restaurantId: uuid('restaurant_id').notNull(),
    orderId: uuid('order_id')
      .unique()
      .references(() => orderFeedbackProjection.orderId),
    content: text('content'),
    rating: integer('rating').notNull(),
    status: feedbackStatusEnum('status').notNull().default('SUBMITTED'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      'customer_feedback_rating_check',
      sql`${table.rating} >= 1 AND ${table.rating} <= 5`,
    ),
  ],
)
