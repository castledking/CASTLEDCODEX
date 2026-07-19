import { config } from '../config.js';
import { centsToDecimalString } from '../money.js';
import { log } from '../logger.js';

/**
 * Minimal PayPal Orders v2 REST client. The official Node SDK for Orders v2
 * is deprecated, so this talks to the REST API directly with fetch.
 * The client secret never leaves the server.
 */
export function createPayPalClient({ fetchImpl = fetch } = {}) {
  let token = null;
  let tokenExpiresAt = 0;

  async function getAccessToken() {
    if (token && Date.now() < tokenExpiresAt - 60_000) return token;
    const auth = Buffer.from(`${config.paypal.clientId}:${config.paypal.clientSecret}`).toString('base64');
    const res = await fetchImpl(`${config.paypal.apiBase}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`PayPal token request failed: ${res.status}`);
    const body = await res.json();
    token = body.access_token;
    tokenExpiresAt = Date.now() + (body.expires_in || 300) * 1000;
    return token;
  }

  async function api(method, path, { body, idempotencyKey } = {}) {
    const accessToken = await getAccessToken();
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    };
    if (idempotencyKey) headers['PayPal-Request-Id'] = idempotencyKey;
    const res = await fetchImpl(`${config.paypal.apiBase}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error body */ }
    if (!res.ok) {
      log.error('paypal.api_error', { path, status: res.status, name: json?.name });
      const err = new Error(`PayPal API ${path} failed with ${res.status}`);
      err.status = res.status;
      err.details = json?.name;
      throw err;
    }
    return json;
  }

  return {
    /** Create a PayPal order for an internal order. */
    async createOrder(order, pkgName) {
      return api('POST', '/v2/checkout/orders', {
        idempotencyKey: `create-${order.id}`,
        body: {
          intent: 'CAPTURE',
          purchase_units: [{
            reference_id: order.id,
            custom_id: order.id,
            invoice_id: order.reference,
            description: `${pkgName} x${order.quantity} — Survival Fun Store`.slice(0, 127),
            amount: {
              currency_code: order.currency,
              value: centsToDecimalString(order.amount_cents),
            },
          }],
        },
      });
    },

    async captureOrder(paypalOrderId, internalOrderId) {
      return api('POST', `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`, {
        idempotencyKey: `capture-${internalOrderId}`,
        body: {},
      });
    },

    async getOrder(paypalOrderId) {
      return api('GET', `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`);
    },

    async refundCapture(captureId, { amountCents, currency, internalOrderId }) {
      const body = amountCents
        ? { amount: { value: centsToDecimalString(amountCents), currency_code: currency } }
        : {};
      return api('POST', `/v2/payments/captures/${encodeURIComponent(captureId)}/refund`, {
        idempotencyKey: `refund-${internalOrderId}-${amountCents || 'full'}`,
        body,
      });
    },

    /**
     * Verify a webhook delivery using PayPal's verify-webhook-signature API
     * (PayPal's supported verification procedure). Returns true only for
     * SUCCESS against the configured PAYPAL_WEBHOOK_ID.
     */
    async verifyWebhookSignature({ headers, rawBody }) {
      if (!config.paypal.webhookId) return false;
      let event;
      try { event = JSON.parse(rawBody.toString('utf8')); } catch { return false; }
      const required = ['paypal-transmission-id', 'paypal-transmission-time', 'paypal-cert-url', 'paypal-auth-algo', 'paypal-transmission-sig'];
      for (const h of required) if (!headers[h]) return false;
      try {
        const result = await api('POST', '/v1/notifications/verify-webhook-signature', {
          body: {
            transmission_id: headers['paypal-transmission-id'],
            transmission_time: headers['paypal-transmission-time'],
            cert_url: headers['paypal-cert-url'],
            auth_algo: headers['paypal-auth-algo'],
            transmission_sig: headers['paypal-transmission-sig'],
            webhook_id: config.paypal.webhookId,
            webhook_event: event,
          },
        });
        return result?.verification_status === 'SUCCESS';
      } catch (err) {
        log.error('paypal.webhook_verify_error', { error: err.message });
        return false;
      }
    },
  };
}
