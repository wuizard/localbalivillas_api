const doku = require('../../../helper/payments/doku');

/**
 * Finds the order an invoice number belongs to. Activity ids start `AB`, villa
 * ids `B` - checked in that order because `AB...` would never match a bookingId
 * anyway, but it saves a query on the more common activity path.
 */
async function findOrder(invoiceNumber) {
    const activity = await MODELS.ActivityBooking.findOne({ activityBookingId: invoiceNumber });
    if (activity) { return { kind: 'activity', order: activity } }
    const booking = await MODELS.Booking.findOne({ bookingId: invoiceNumber });
    if (booking) { return { kind: 'villa', order: booking } }
    return null;
}

module.exports = {
    /**
     * DOKU payment notification. Configured in the DOKU back office as
     * https://<api host>/api/payments/doku/notify.
     *
     * The only way an order becomes paid automatically, so it trusts nothing it
     * cannot check: the signature, the amount against what we stored, and the
     * provider the order was issued through.
     */
    notify: async (req, res) => {
        try {
            const target = req.originalUrl.split('?')[0];
            if (!doku.verifyNotification({ headers: req.headers, target, rawBody: req.rawBody })) {
                console.log('doku notify: bad signature', req.headers['request-id']);
                throw { statusCode: 401, message: 'Invalid signature' };
            }

            const body = req.body || {};
            const order = body.order || {};
            const transaction = body.transaction || {};
            const invoiceNumber = order.invoice_number;

            // A failed or expired attempt changes nothing - the guest can still pay
            // from the same link until it expires, and the order stays unpaid.
            if (transaction.status !== 'SUCCESS') {
                console.log(`doku notify: ${invoiceNumber} ${transaction.status}`);
                return OUTPUT.responseSuccess(res, true);
            }

            const found = await findOrder(invoiceNumber);
            if (!found) {
                console.log(`doku notify: unknown invoice ${invoiceNumber}`);
                throw { statusCode: 404, message: 'Order not found' };
            }

            const { kind, order: record } = found;

            if (record.paymentProvider !== 'doku') {
                console.log(`doku notify: ${invoiceNumber} was issued through ${record.paymentProvider || 'xendit'}`);
                throw { statusCode: 409, message: 'Order was not issued through DOKU' };
            }

            if (Number(order.amount) !== Math.round(record.totalPrice)) {
                console.log(`doku notify: ${invoiceNumber} amount ${order.amount} != ${record.totalPrice}`);
                throw { statusCode: 400, message: 'Amount does not match the order' };
            }

            // DOKU retries until it gets a 200, so the same notification can arrive
            // more than once. Already stamped means already handled.
            if (record.paymentInfo && record.paymentInfo.paidAt) {
                return OUTPUT.responseSuccess(res, true);
            }

            const paidAt = transaction.date ? new Date(transaction.date) : new Date();
            const paymentInfo = {
                paidAt: isNaN(paidAt.getTime()) ? new Date() : paidAt,
                amount: Number(order.amount),
                channel: (body.channel && body.channel.id) || (body.service && body.service.id) || undefined,
            };

            const status = (record.status || []).map((entry) => {
                const plain = entry.toObject ? entry.toObject() : entry;
                return plain.status === 'paid' ? { ...plain, date: paymentInfo.paidAt } : plain;
            });

            const update = { paymentInfo, status, updatedDate: new Date() };

            // Activities: paid is the next step after waiting_payment. Only move
            // forward - a notification must never undo a confirm or a cancel.
            // Villas: lastStatus drives availability and 'paid' is not a staying
            // status, so only the timeline entry is stamped there.
            if (kind === 'activity' && record.lastStatus === 'waiting_payment') {
                update.lastStatus = 'paid';
            }

            const Model = kind === 'activity' ? MODELS.ActivityBooking : MODELS.Booking;
            await Model.updateOne(
                { _id: record._id, 'paymentInfo.paidAt': { $exists: false } },
                update,
            );

            console.log(`doku notify: ${invoiceNumber} paid ${order.amount}`);
            OUTPUT.responseSuccess(res, true);
        } catch (error) {
            OUTPUT.responseError(res, error && error.statusCode ? error : { statusCode: 500, message: 'Could not process notification' });
        }
    },
};
