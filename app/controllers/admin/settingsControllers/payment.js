const { PROVIDERS, SETTINGS_KEY, getActiveProvider } = require('../../../helper/payments');

function providerList() {
    return Object.keys(PROVIDERS).map((name) => ({
        name,
        // The CMS greys out a provider whose keys are missing on this server.
        configured: PROVIDERS[name].isConfigured(),
    }));
}

module.exports = {
    getPaymentSettings: async (req, res) => {
        try {
            OUTPUT.responseSuccess(res, {
                paymentGateway: await getActiveProvider(),
                providers: providerList(),
            });
        } catch (error) {
            OUTPUT.responseError(res, error);
        }
    },

    updatePaymentSettings: async (req, res) => {
        try {
            const { paymentGateway } = req.body || {};

            if (!PROVIDERS[paymentGateway]) {
                throw { statusCode: 400, message: `Payment gateway must be one of: ${Object.keys(PROVIDERS).join(', ')}` };
            }
            // Refused here rather than discovered by the next guest at checkout.
            if (!PROVIDERS[paymentGateway].isConfigured()) {
                throw { statusCode: 400, message: `${paymentGateway.toUpperCase()} is not set up yet. Contact the tech team to enable it.` };
            }

            await MODELS.Settings.findOneAndUpdate(
                { key: SETTINGS_KEY },
                {
                    paymentGateway,
                    updatedBy: req.admin && req.admin._id,
                    updatedDate: new Date(),
                },
                { upsert: true, new: true, setDefaultsOnInsert: true },
            );

            console.log(`payment gateway set to ${paymentGateway} by ${req.admin && req.admin.username}`);

            OUTPUT.responseSuccess(res, {
                paymentGateway,
                providers: providerList(),
            });
        } catch (error) {
            OUTPUT.responseError(res, error);
        }
    },
};
