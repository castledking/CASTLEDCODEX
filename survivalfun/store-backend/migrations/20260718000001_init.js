/**
 * Initial schema for the SurvivalFun store.
 * JSON payloads are stored as text so the schema works on SQLite,
 * PostgreSQL, and MySQL/MariaDB. Money is always integer minor units.
 */
export async function up(knex) {
  await knex.schema.createTable('package_categories', (t) => {
    t.increments('id').primary();
    t.string('name', 100).notNullable();
    t.string('slug', 100).notNullable().unique();
    t.text('description');
    t.integer('sort_order').notNullable().defaultTo(0);
    t.boolean('active').notNullable().defaultTo(true);
    t.string('created_at', 32).notNullable();
    t.string('updated_at', 32).notNullable();
  });

  await knex.schema.createTable('packages', (t) => {
    t.increments('id').primary();
    t.string('slug', 100).notNullable().unique();
    t.string('name', 150).notNullable();
    t.string('short_description', 300);
    t.text('full_description');
    t.integer('category_id').notNullable().references('id').inTable('package_categories');
    t.integer('price_cents').notNullable();
    t.string('currency', 3).notNullable().defaultTo('USD');
    t.integer('original_price_cents');
    t.boolean('active').notNullable().defaultTo(true);
    t.boolean('featured').notNullable().defaultTo(false);
    t.string('image', 500);
    t.integer('sort_order').notNullable().defaultTo(0);
    // one_time | recurring_placeholder (subscriptions are schema-ready, not implemented)
    t.string('purchase_type', 30).notNullable().defaultTo('one_time');
    t.integer('duration_days');
    // OFFLINE_ALLOWED | ONLINE_REQUIRED
    t.string('player_requirement', 30).notNullable().defaultTo('OFFLINE_ALLOWED');
    t.integer('max_quantity').notNullable().defaultTo(1);
    t.text('commands').notNullable(); // JSON array of command templates
    t.text('reversal_commands'); // JSON array of command templates
    t.text('benefits'); // JSON array of customer-facing benefit strings
    t.text('metadata'); // JSON object
    t.string('provider_product_ref', 200);
    t.string('created_at', 32).notNullable();
    t.string('updated_at', 32).notNullable();
    t.index(['category_id', 'active']);
  });

  await knex.schema.createTable('customers', (t) => {
    t.increments('id').primary();
    t.string('username_entered', 40).notNullable();
    t.string('username_normalized', 40).notNullable().unique();
    t.string('edition', 10).notNullable().defaultTo('java'); // java | bedrock
    t.string('java_uuid', 36);
    t.string('email', 320);
    t.string('created_at', 32).notNullable();
    t.string('updated_at', 32).notNullable();
  });

  await knex.schema.createTable('orders', (t) => {
    t.string('id', 36).primary(); // internal immutable UUID
    t.string('reference', 20).notNullable().unique(); // public order reference e.g. SF-AB12CD34
    t.string('public_token', 64).notNullable().unique(); // random status-lookup token
    t.string('provider', 20).notNullable(); // paypal | stripe | manual
    t.string('provider_order_id', 200).unique(); // PayPal order id
    t.string('provider_session_id', 200).unique(); // Stripe checkout session id
    t.string('provider_payment_id', 200); // Stripe payment_intent / PayPal payment
    t.string('provider_capture_id', 200).unique(); // PayPal capture id / Stripe charge id
    t.integer('customer_id').references('id').inTable('customers');
    t.string('username', 40).notNullable();
    t.string('username_normalized', 40).notNullable();
    t.string('edition', 10).notNullable().defaultTo('java');
    t.string('java_uuid', 36);
    t.integer('package_id').notNullable().references('id').inTable('packages');
    t.text('package_snapshot').notNullable(); // JSON snapshot at purchase time
    t.integer('amount_cents').notNullable(); // total = unit price * quantity
    t.string('currency', 3).notNullable();
    t.integer('quantity').notNullable().defaultTo(1);
    t.string('payment_status', 30).notNullable().defaultTo('CREATED');
    t.string('fulfillment_status', 30).notNullable().defaultTo('NOT_READY');
    t.string('refund_status', 30); // null | REFUND_RECORDED | REVERSAL_PENDING | REVERSED
    t.boolean('needs_review').notNullable().defaultTo(false);
    t.text('failure_reason');
    t.text('admin_notes');
    t.string('ip', 64); // for fraud review only; see privacy policy
    t.string('user_agent', 300);
    t.string('created_at', 32).notNullable();
    t.string('paid_at', 32);
    t.string('fulfilled_at', 32);
    t.string('refunded_at', 32);
    t.string('updated_at', 32).notNullable();
    t.index(['payment_status']);
    t.index(['fulfillment_status']);
    t.index(['username_normalized']);
    t.index(['created_at']);
  });

  await knex.schema.createTable('payment_events', (t) => {
    t.increments('id').primary();
    t.string('provider', 20).notNullable();
    t.string('provider_event_id', 200).notNullable();
    t.string('event_type', 100).notNullable();
    t.boolean('signature_valid').notNullable();
    t.string('status', 20).notNullable().defaultTo('received'); // received | processed | skipped | failed
    t.string('order_id', 36).references('id').inTable('orders');
    t.text('summary'); // sanitized minimal payload extract (ids/amounts only)
    t.text('error'); // sanitized failure details
    t.string('received_at', 32).notNullable();
    t.string('processed_at', 32);
    t.unique(['provider', 'provider_event_id']);
    t.index(['status']);
  });

  await knex.schema.createTable('fulfillment_jobs', (t) => {
    t.string('id', 36).primary();
    t.string('order_id', 36).notNullable().references('id').inTable('orders');
    t.integer('package_id').notNullable().references('id').inTable('packages');
    t.string('kind', 20).notNullable().defaultTo('delivery'); // delivery | reversal
    t.string('server_id', 60).notNullable();
    t.text('commands').notNullable(); // JSON array of fully-substituted commands
    t.string('player_requirement', 30).notNullable().defaultTo('OFFLINE_ALLOWED');
    t.string('username', 40).notNullable();
    t.string('status', 30).notNullable().defaultTo('QUEUED');
    t.integer('attempt_count').notNullable().defaultTo(0);
    t.string('lease_owner', 60);
    t.string('lease_token', 64);
    t.string('lease_expires_at', 32);
    t.text('last_error');
    t.string('available_at', 32).notNullable();
    t.string('expires_at', 32);
    t.string('created_at', 32).notNullable();
    t.string('claimed_at', 32);
    t.string('completed_at', 32);
    t.string('updated_at', 32).notNullable();
    // one initial delivery job and at most one reversal job per order
    t.unique(['order_id', 'kind']);
    t.index(['status', 'server_id', 'available_at']);
  });

  await knex.schema.createTable('fulfillment_attempts', (t) => {
    t.increments('id').primary();
    t.string('job_id', 36).notNullable().references('id').inTable('fulfillment_jobs');
    t.string('server_id', 60).notNullable();
    t.integer('attempt_number').notNullable();
    t.text('commands'); // JSON array attempted
    t.text('results'); // JSON array of per-command results (sanitized)
    t.string('started_at', 32).notNullable();
    t.string('completed_at', 32);
    t.index(['job_id']);
  });

  await knex.schema.createTable('refunds', (t) => {
    t.increments('id').primary();
    t.string('order_id', 36).notNullable().references('id').inTable('orders');
    t.string('provider', 20).notNullable();
    t.string('provider_refund_id', 200).unique();
    t.string('kind', 30).notNullable(); // refund | partial_refund | dispute | chargeback | admin_reversal
    t.integer('amount_cents');
    t.string('currency', 3);
    t.string('status', 30).notNullable().defaultTo('recorded'); // recorded | needs_review | reversal_pending | reversed
    t.text('notes');
    t.string('created_at', 32).notNullable();
    t.string('updated_at', 32).notNullable();
    t.index(['order_id']);
  });

  await knex.schema.createTable('bridge_nonces', (t) => {
    t.increments('id').primary();
    t.string('server_id', 60).notNullable();
    t.string('nonce', 64).notNullable();
    t.string('seen_at', 32).notNullable();
    t.unique(['server_id', 'nonce']);
    t.index(['seen_at']);
  });

  await knex.schema.createTable('admin_sessions', (t) => {
    t.string('token_hash', 64).primary(); // sha256 of the session token
    t.string('username', 100).notNullable();
    t.string('csrf_token', 64).notNullable();
    t.string('created_at', 32).notNullable();
    t.string('expires_at', 32).notNullable();
  });

  await knex.schema.createTable('audit_log', (t) => {
    t.increments('id').primary();
    t.string('actor', 100).notNullable();
    t.string('action', 100).notNullable();
    t.string('entity_type', 50);
    t.string('entity_id', 100);
    t.text('details'); // JSON, sanitized
    t.string('created_at', 32).notNullable();
    t.index(['created_at']);
  });
}

export async function down(knex) {
  const tables = [
    'audit_log', 'admin_sessions', 'bridge_nonces', 'refunds',
    'fulfillment_attempts', 'fulfillment_jobs', 'payment_events',
    'orders', 'customers', 'packages', 'package_categories',
  ];
  for (const t of tables) await knex.schema.dropTableIfExists(t);
}
