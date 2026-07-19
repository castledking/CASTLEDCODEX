/** Unified order state machine shared by PayPal, Stripe, and manual orders. */

export const PAYMENT = Object.freeze({
  CREATED: 'CREATED',
  PENDING: 'PENDING',
  PAID: 'PAID',
  FAILED: 'FAILED',
  CANCELED: 'CANCELED',
  REFUNDED: 'REFUNDED',
  PARTIALLY_REFUNDED: 'PARTIALLY_REFUNDED',
  DISPUTED: 'DISPUTED',
  CHARGEBACK: 'CHARGEBACK',
});

export const FULFILLMENT = Object.freeze({
  NOT_READY: 'NOT_READY',
  QUEUED: 'QUEUED',
  CLAIMED: 'CLAIMED',
  RUNNING: 'RUNNING',
  SUCCEEDED: 'SUCCEEDED',
  PARTIALLY_SUCCEEDED: 'PARTIALLY_SUCCEEDED',
  FAILED: 'FAILED',
  REQUIRES_REVIEW: 'REQUIRES_REVIEW',
  REVERSED: 'REVERSED',
});

const PAYMENT_TRANSITIONS = {
  CREATED: ['PENDING', 'PAID', 'FAILED', 'CANCELED'],
  PENDING: ['PAID', 'FAILED', 'CANCELED'],
  PAID: ['REFUNDED', 'PARTIALLY_REFUNDED', 'DISPUTED', 'CHARGEBACK'],
  PARTIALLY_REFUNDED: ['REFUNDED', 'DISPUTED', 'CHARGEBACK'],
  DISPUTED: ['PAID', 'REFUNDED', 'CHARGEBACK'],
  CHARGEBACK: [],
  REFUNDED: [],
  FAILED: ['PAID'], // late async success after a transient failure record
  CANCELED: [],
};

const FULFILLMENT_TRANSITIONS = {
  NOT_READY: ['QUEUED', 'REQUIRES_REVIEW'],
  QUEUED: ['CLAIMED', 'REQUIRES_REVIEW'],
  CLAIMED: ['RUNNING', 'QUEUED', 'SUCCEEDED', 'PARTIALLY_SUCCEEDED', 'FAILED', 'REQUIRES_REVIEW'],
  RUNNING: ['SUCCEEDED', 'PARTIALLY_SUCCEEDED', 'FAILED', 'QUEUED', 'REQUIRES_REVIEW'],
  FAILED: ['QUEUED', 'REQUIRES_REVIEW'],
  PARTIALLY_SUCCEEDED: ['QUEUED', 'REQUIRES_REVIEW', 'REVERSED'],
  SUCCEEDED: ['REVERSED', 'REQUIRES_REVIEW'],
  REQUIRES_REVIEW: ['QUEUED', 'SUCCEEDED', 'FAILED', 'REVERSED'],
  REVERSED: [],
};

export class StateError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StateError';
  }
}

export function assertPaymentTransition(from, to) {
  if (from === to) return false; // idempotent no-op
  const allowed = PAYMENT_TRANSITIONS[from];
  if (!allowed || !allowed.includes(to)) {
    throw new StateError(`Illegal payment transition ${from} -> ${to}`);
  }
  return true;
}

export function assertFulfillmentTransition(from, to) {
  if (from === to) return false;
  const allowed = FULFILLMENT_TRANSITIONS[from];
  if (!allowed || !allowed.includes(to)) {
    throw new StateError(`Illegal fulfillment transition ${from} -> ${to}`);
  }
  return true;
}

/** Customer-facing status label used by the order status page. */
export function publicStatus(order) {
  if (order.needs_review) return 'Needs review';
  switch (order.payment_status) {
    case PAYMENT.CREATED:
    case PAYMENT.PENDING:
      return 'Awaiting payment confirmation';
    case PAYMENT.FAILED:
      return 'Payment failed';
    case PAYMENT.CANCELED:
      return 'Canceled';
    case PAYMENT.REFUNDED:
    case PAYMENT.PARTIALLY_REFUNDED:
      return 'Refunded';
    case PAYMENT.DISPUTED:
    case PAYMENT.CHARGEBACK:
      return 'Needs review';
    case PAYMENT.PAID:
      break;
    default:
      return 'Needs review';
  }
  switch (order.fulfillment_status) {
    case FULFILLMENT.SUCCEEDED:
      return 'Delivered';
    case FULFILLMENT.QUEUED:
    case FULFILLMENT.CLAIMED:
    case FULFILLMENT.RUNNING:
      return 'Queued for delivery';
    case FULFILLMENT.PARTIALLY_SUCCEEDED:
    case FULFILLMENT.FAILED:
    case FULFILLMENT.REQUIRES_REVIEW:
      return 'Needs review';
    default:
      return 'Payment received';
  }
}
