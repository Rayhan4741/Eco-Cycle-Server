import mongoose from "mongoose";
import { MongoClient, Db } from "mongodb";
import { env } from "./env.js";

let mongoClient: MongoClient | null = null;
let nativeDb: Db | null = null;

export async function connectDatabase(uriOverride?: string): Promise<{
  client: MongoClient;
  db: Db;
}> {
  const uri = uriOverride || env.MONGODB_URI;

  if (!mongoClient) {
    mongoClient = new MongoClient(uri);
    await mongoClient.connect();
    nativeDb = mongoClient.db();
  }

  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(uri);
  }

  return { client: mongoClient, db: nativeDb! };
}

export function getNativeDb(): Db {
  if (!nativeDb) {
    throw new Error("Database not connected. Call connectDatabase() first.");
  }
  return nativeDb;
}

export function getMongoClient(): MongoClient {
  if (!mongoClient) {
    throw new Error("Database not connected. Call connectDatabase() first.");
  }
  return mongoClient;
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (mongoClient) {
    await mongoClient.close();
    mongoClient = null;
    nativeDb = null;
  }
}
