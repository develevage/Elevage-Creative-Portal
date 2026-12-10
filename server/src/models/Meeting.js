import mongoose from 'mongoose';
import { MEETING_STATUS, MEETING_MODES } from '../utils/config.js';
import { audit } from './AuditLog.js';

const { Schema } = mongoose;

/*
 * A client meeting, organised by Business Development.
 *
 * Before the meeting it carries the agenda, the time and who is coming.
 * Afterwards the organiser writes the minutes, and can schedule a follow-up —
 * `followUp` and `followUpOf` chain the two together so the whole
 * conversation with a client can be read back in order.
 */
const meetingSchema = new Schema(
  {
    code: { type: String, unique: true },
    client: { type: Schema.Types.ObjectId, ref: 'Client', required: true },
    title: { type: String, required: true, trim: true },
    agenda: { type: String, trim: true },           // what the meeting is for

    scheduledAt: { type: Date, required: true },
    durationMins: { type: Number, default: 30, min: 5, max: 600 },
    mode: { type: String, enum: Object.keys(MEETING_MODES), default: 'in_person' },
    location: { type: String, trim: true },         // address, or the video link

    organizer: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    // Teammates from the portal who are attending
    participants: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    clientAttendees: { type: String, trim: true },  // people from the client side (free text)

    status: { type: String, enum: Object.keys(MEETING_STATUS), default: 'scheduled' },

    /* ---------- filled in after the meeting ---------- */
    minutes: { type: String, trim: true },          // what was discussed
    outcome: { type: String, trim: true },          // the decision in one line
    nextSteps: { type: String, trim: true },
    completedAt: Date,
    completedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },

    /* ---------- follow-up chain ---------- */
    followUp: { type: Schema.Types.ObjectId, ref: 'Meeting', default: null },     // the next meeting
    followUpOf: { type: Schema.Types.ObjectId, ref: 'Meeting', default: null },   // the one before

    cancelledAt: Date,
    cancelReason: { type: String, trim: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

meetingSchema.index({ client: 1, scheduledAt: -1 });
meetingSchema.index({ scheduledAt: 1, status: 1 });
meetingSchema.index({ participants: 1, scheduledAt: -1 });

// End of the slot — used to decide whether a meeting is still "upcoming"
meetingSchema.virtual('endsAt').get(function endsAt() {
  return new Date(+this.scheduledAt + (this.durationMins || 30) * 60000);
});
meetingSchema.set('toJSON', { virtuals: true });
meetingSchema.set('toObject', { virtuals: true });

meetingSchema.methods.log = function log(user, message) {
  audit({ user: user?._id || user || null, entity: 'meeting', entityId: this._id, code: this.code, message });
};

export default mongoose.model('Meeting', meetingSchema);