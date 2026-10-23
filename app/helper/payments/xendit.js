const axios = require('axios');

module.exports = {
    name: 'xendit',

    isConfigured() {
        return Boolean(CONFIG.xenditSecretAPIKey);
    },

    /**
     * Creates a Xendit invoice. Returns the hosted page URL and Xendit's invoice id.
     * Throws on failure - the caller decides what an unpayable order means.
     */
    async createPayment({ orderId, amount, customer, items, successUrl, failureUrl }) {
        const authToken = Buffer.from(`${CONFIG.xenditSecretAPIKey}:`).toString('base64');
        const response = await axios({
            method: 'POST',
            url: 'https://api.xendit.co/v2/invoices',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Basic ${authToken}`,
            },
            data: {
                external_id: orderId,
                amount,
                currency: 'IDR',
                customer: {
                    given_names: customer.firstName,
                    surname: customer.lastName || '',
                    email: customer.email,
                    mobile_number: customer.phone,
                },
                customer_notification_preference: {
                    invoice_paid: ['email', 'whatsapp']
                },
                success_redirect_url: successUrl,
                failure_redirect_url: failureUrl,
                items: items.map((item) => ({
                    name: item.name,
                    quantity: item.quantity,
                    price: item.price,
                    category: item.category,
                })),
            },
        });

        return { url: response.data.invoice_url, providerRef: response.data.id };
    },
};
