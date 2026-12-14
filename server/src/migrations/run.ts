import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import type { Db } from 'mongodb';
import { ENV } from '../config/env';
import { migrateSubscriptions } from '../services/subscriptionMigration';
import { BillingRequest } from '../models/BillingRequestModel';

const migrations = [
    { version: '001-subscriptions', run: migrateSubscriptions },
    { version: '002-billing-idempotency', run: async () => { await BillingRequest.createIndexes(); } },
];

const lockId = 'database-migrations';
const leaseMs = 5 * 60 * 1000;

export async function runMigrations(db: Db) {
    const locks = db.collection<{ _id: string; owner: string; expiresAt: Date }>('migration_locks');
    const completed = db.collection<{ _id: string; appliedAt: Date }>('schema_migrations');
    const owner = randomUUID();
    const now = new Date();
    try {
        await locks.updateOne(
            { _id: lockId, expiresAt: { $lte: now } },
            { $set: { owner, expiresAt: new Date(now.getTime() + leaseMs) } },
            { upsert: true },
        );
    } catch (error) {
        if ((error as { code?: number }).code === 11000)
            throw new Error('Another database migration is running');
        throw error;
    }

    let renewal: Promise<void> | undefined;
    let lockError: Error | undefined;
    const renew = () => {
        if (renewal || lockError) return;
        renewal = locks.updateOne(
            { _id: lockId, owner, expiresAt: { $gt: new Date() } },
            { $set: { expiresAt: new Date(Date.now() + leaseMs) } },
        ).then(result => {
            if (result.matchedCount !== 1) throw new Error('Database migration lock was lost');
        }).catch(error => {
            lockError = error instanceof Error ? error : new Error(String(error));
        }).finally(() => { renewal = undefined; });
    };
    const timer = setInterval(renew, 30_000);
    const assertLock = async () => {
        if (renewal) await renewal;
        if (lockError) throw lockError;
        const current = await locks.findOne({ _id: lockId, owner, expiresAt: { $gt: new Date() } });
        if (!current) throw new Error('Database migration lock was lost');
    };

    try {
        const applied = new Set((await completed.find({}, { projection: { _id: 1 } }).toArray()).map(row => row._id));
        for (const migration of migrations) {
            if (applied.has(migration.version)) continue;
            await assertLock();
            console.log(`Running migration ${migration.version}`);
            await migration.run();
            await assertLock();
            await completed.insertOne({ _id: migration.version, appliedAt: new Date() });
            console.log(`Completed migration ${migration.version}`);
        }
    } finally {
        clearInterval(timer);
        if (renewal) await renewal;
        await locks.deleteOne({ _id: lockId, owner });
    }
}

async function main() {
    if (!ENV.DATABASE_URL) throw new Error('DATABASE_URL is required to run migrations');
    try {
        // Build migration-owned indexes only after acquiring the database lock.
        mongoose.set('autoIndex', false);
        await mongoose.connect(ENV.DATABASE_URL);
        await runMigrations(mongoose.connection.db);
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module)
    void main().catch(error => { console.error('Database migration failed:', error); process.exitCode = 1; });
