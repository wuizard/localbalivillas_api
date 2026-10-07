const xendit = require('./xendit');
const doku = require('./doku');

// Every provider exposes the same `createPayment` so the checkout controllers never
// know which one they are talking to. Adding a provider means a file here and an
// entry in this map.
const PROVIDERS = { xendit, doku };

// What an unset switch means. Xendit is what every order went through before the
// switch existed.
const DEFAULT_PROVIDER = 'xendit';

const SETTINGS_KEY = 'payment';

async function getActiveProvider() {
    const settings = await MODELS.Settings.findOne({ key: SETTINGS_KEY }).lean();
    const name = settings && settings.paymentGateway;
    return PROVIDERS[name] ? name : DEFAULT_PROVIDER;
}

module.exports = {
    PROVIDERS,
    DEFAULT_PROVIDER,
    SETTINGS_KEY,
    getActiveProvider,

    /**
     * Starts a payment with whichever provider the CMS has selected.
     * Returns { provider, url, providerRef } or { error } - never throws, so a
     * gateway outage cannot surface as an unhandled rejection mid-checkout.
     */
    async createPayment({
        orderId,
        amount,
        customer,
        items,
        successUrl = 'https://localbalivillas.com/',
        failureUrl = 'https://localbalivillas.com/',
    }) {
        let provider;
        try {
            if (!orderId || !amount) { throw new Error('orderId and amount are required') }
            provider = await getActiveProvider();
            const { url, providerRef } = await PROVIDERS[provider].createPayment({
                orderId, amount, customer, items, successUrl, failureUrl,
            });
            return { provider, url, providerRef };
        } catch (error) {
            const detail = error && error.response && error.response.data
                ? JSON.stringify(error.response.data)
                : (error && error.message) || error;
            console.log(`createPayment failed (${provider || 'unresolved'})`, detail);
            return { error };
        }
    },
};
