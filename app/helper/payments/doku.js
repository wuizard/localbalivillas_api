const crypto = require('crypto');
const axios = require('axios');
const { v4: uuid } = require('uuid');

// DOKU Checkout: a hosted payment page, the same shape as a Xendit invoice.
// Not "Kirim DOKU" - that product sends money out, it does not collect it.
const CHECKOUT_PATH = '/checkout/v1/payment';

// Minutes the guest has to pay before DOKU expires the page.
const PAYMENT_DUE_MINUTES = 60;

/**
 * DOKU_BASE_URL with the scheme guaranteed. Axios resolves a scheme-less value like
 * `api.doku.com` against http://localhost, so the request silently goes to this
 * server's own nginx and comes back as its 404 page.
 */
function baseURL() {
    let value = String(CONFIG.doku.baseURL || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(value)) { value = `https://${value}` }
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || !/(^|\.)doku\.com$/i.test(parsed.hostname)) {
        throw new Error(`DOKU_BASE_URL must be an https://*.doku.com address, got "${CONFIG.doku.baseURL}"`);
    }
    return parsed.origin;
}

function digest(body) {
    return crypto.createHash('sha256').update(body, 'utf8').digest('base64');
}

/**
 * DOKU's non-SNAP signature: HMAC-SHA256 over the request headers, the path and a
 * digest of the exact body bytes. The same scheme signs the notifications DOKU
 * sends back, so one function covers both directions.
 */
function sign({ clientId, requestId, timestamp, target, body }) {
    const parts = [
        `Client-Id:${clientId}`,
        `Request-Id:${requestId}`,
        `Request-Timestamp:${timestamp}`,
        `Request-Target:${target}`,
    ];
    if (body !== undefined && body !== null && body.length) {
        parts.push(`Digest:${digest(body)}`);
    }
    const hmac = crypto.createHmac('sha256', CONFIG.doku.secretKey).update(parts.join('\n')).digest('base64');
    return `HMACSHA256=${hmac}`;
}

function safeEqual(a, b) {
    const left = Buffer.from(String(a || ''));
    const right = Buffer.from(String(b || ''));
    return left.length === right.length && crypto.timingSafeEqual(left, right);
}

module.exports = {
    name: 'doku',

    isConfigured() {
        return Boolean(CONFIG.doku && CONFIG.doku.clientId && CONFIG.doku.secretKey);
    },

    async createPayment({ orderId, amount, customer, items, successUrl, failureUrl }) {
        if (!module.exports.isConfigured()) {
            throw new Error('DOKU is selected but DOKU_CLIENT_ID / DOKU_SECRET_KEY are not set');
        }

        const total = Math.round(amount);

        // DOKU rejects an order whose line items do not add up to the amount. The
        // items we pass are pre-discount, so a coupon would break that sum - send one
        // line for what is actually charged and keep the detail in its name.
        const name = items.map((item) => item.name).filter(Boolean).join(', ').slice(0, 255) || orderId;

        const body = JSON.stringify({
            order: {
                invoice_number: orderId,
                amount: total,
                currency: 'IDR',
                callback_url: successUrl,
                callback_url_cancel: failureUrl,
                line_items: [{ name, price: total, quantity: 1 }],
            },
            payment: {
                payment_due_date: PAYMENT_DUE_MINUTES,
            },
            customer: {
                name: `${customer.firstName || ''} ${customer.lastName || ''}`.trim().slice(0, 255),
                email: customer.email,
                phone: String(customer.phone || '').replace(/\D/g, ''),
            },
        });

        const requestId = uuid();
        const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

        const response = await axios({
            method: 'POST',
            url: `${baseURL()}${CHECKOUT_PATH}`,
            headers: {
                'Content-Type': 'application/json',
                'Client-Id': CONFIG.doku.clientId,
                'Request-Id': requestId,
                'Request-Timestamp': timestamp,
                'Signature': sign({
                    clientId: CONFIG.doku.clientId,
                    requestId,
                    timestamp,
                    target: CHECKOUT_PATH,
                    body,
                }),
            },
            // Already a string, so axios sends these exact bytes - the ones we signed.
            data: body,
        });

        const payment = response.data && response.data.response && response.data.response.payment;
        if (!payment || !payment.url) {
            throw new Error('DOKU returned no payment url');
        }

        return { url: payment.url, providerRef: payment.token_id || requestId };
    },

    /**
     * Checks a notification really came from DOKU. `target` is the path DOKU posted
     * to, `rawBody` the unparsed bytes - re-serialising the parsed JSON would not
     * reproduce the digest.
     */
    verifyNotification({ headers, target, rawBody }) {
        if (!module.exports.isConfigured()) { return false }
        if (headers['client-id'] !== CONFIG.doku.clientId) { return false }

        const expected = sign({
            clientId: headers['client-id'],
            requestId: headers['request-id'],
            timestamp: headers['request-timestamp'],
            target,
            body: rawBody ? rawBody.toString('utf8') : '',
        });

        return safeEqual(expected, headers['signature']);
    },
};
