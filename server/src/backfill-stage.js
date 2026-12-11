// One-off: give every existing client record a pipeline stage.
// Run once from server/ before starting with the new code:  node src/backfill-stage.js
//
// Everything already in the collection was created as a client (CLT-####), so
// they all become stage:'client'. New records added from the Leads page will
// start as leads on their own. Safe to re-run.
import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from './config/db.js';
import Client from './models/Client.js';

await connectDB();

const missing = await Client.countDocuments({ stage: { $exists: false } });
if (!missing) {
  console.log('Every record already has a stage — nothing to do.');
} else {
  const r = await Client.updateMany({ stage: { $exists: false } }, { $set: { stage: 'client' } });
  console.log(`Marked ${r.modifiedCount} existing record(s) as clients.`);
}

const counts = await Client.aggregate([{ $group: { _id: '$stage', n: { $sum: 1 } } }]);
counts.forEach((c) => console.log(`  ${c._id}: ${c.n}`));

await mongoose.disconnect();
console.log('Done.');