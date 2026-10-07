module.exports = function(Schema, mongoose, deepPopulate) {
    // One document per `key`. Runtime switches the CMS flips without a deploy -
    // read on every use rather than cached, because more than one instance serves
    // traffic and a cache would leave some of them on the old value.
    const settingsSchema = new Schema({
      key: {
        type: String,
        unique: true,
        index: true
      },
      // Which provider new orders are charged through. Existing orders keep the
      // provider stored on them.
      paymentGateway: String,
      updatedBy: {
        type: Schema.ObjectId,
        ref: 'Admins'
      },
      createdDate: {
        type: Date,
        default: Date.now,
      },
      updatedDate: {
        type: Date,
        default: Date.now,
      },
    });

    settingsSchema.plugin(deepPopulate);

    const settingsModel = mongoose.model('Settings', settingsSchema);

    return settingsModel;
};
