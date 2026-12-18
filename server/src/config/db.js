import mongoose from 'mongoose';

// Treat query filters as data, never as operators ({ "$ne": null } stays a literal value).
mongoose.set('sanitizeFilter', true);
mongoose.set('strictQuery', true);

export async function connectDb(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
}

export async function disconnectDb() {
  await mongoose.disconnect();
}

/** True only when the driver reports a live connection (readyState 1). */
export function isDbConnected() {
  return mongoose.connection.readyState === 1;
}
