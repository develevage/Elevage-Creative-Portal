import mongoose from 'mongoose';
import { CLIENT_TAGS, CLIENT_STAGES } from '../utils/config.js';
import { audit } from './AuditLog.js';

const { Schema } = mongoose;

const noteSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User' },
  text: { type: String, required: true, trim: true },
  at: { type: Date, default: Date.now },
});

/*
 * A client (or lead) owned by Business Development.
 *
 * Marketing links a requirement to one of these, which is what makes the
 * per-client analytics possible: every requirement and task rolls up to the
 * client it was raised for.
 */
const clientSchema = new Schema(
  {
    code: { type: String, unique: true },                    // LED-0001 while a lead, CLT-0001 once converted
    leadCode: { type: String, default: null },               // the LED-#### it carried before conversion
    stage: { type: String, enum: Object.keys(CLIENT_STAGES), default: 'lead' },
    name: { type: String, required: true, trim: true },      // company / client name
    contact: { type: String, trim: true },                   // person to speak to
    phone: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    industry: { type: String, trim: true },
    source: { type: String, trim: true },                    // where the lead came from

    // How warm the lead is — the headline signal for Business Development
    tag: { type: String, enum: Object.keys(CLIENT_TAGS), default: 'warm' },
    tagAt: Date,
    tagBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },

    active: { type: Boolean, default: true },
    owner: { type: Schema.Types.ObjectId, ref: 'User', default: null },   // the BD person on the account
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    // Pipeline milestones
    convertedAt: Date,
    convertedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    lostAt: Date,
    lostReason: { type: String, trim: true },

    notes: [noteSchema],
  },
  { timestamps: true }
);

clientSchema.index({ stage: 1, active: 1, tag: 1, name: 1 });
clientSchema.index({ name: 1 });

clientSchema.methods.log = function log(user, message) {
  audit({ user: user?._id || user || null, entity: 'client', entityId: this._id, code: this.code, message });
};

export default mongoose.model('Client', clientSchema);