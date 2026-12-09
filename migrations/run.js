/*
 * Copyright (C) 2025 Qopy App
 * Database migrations - run on server startup
 */

/**
 * Run all database migrations. Idempotent - safe to run multiple times.
 * @param {import('pg').Pool} pool - PostgreSQL connection pool
 */
async function runMigrations(pool) {
    const client = await pool.connect();
    try {
        // Create statistics table if it doesn't exist
        await client.query(`
            CREATE TABLE IF NOT EXISTS statistics (
                id SERIAL PRIMARY KEY,
                total_clips BIGINT DEFAULT 0,
                total_accesses BIGINT DEFAULT 0,
                quick_share_clips BIGINT DEFAULT 0,
                password_protected_clips BIGINT DEFAULT 0,
                one_time_clips BIGINT DEFAULT 0,
                normal_clips BIGINT DEFAULT 0,
                last_updated BIGINT DEFAULT 0
            )
        `);

        // Qopy Pro subscriptions (user_id references Better Auth's "user".id, created by config/auth.js)
        await client.query(`
            CREATE TABLE IF NOT EXISTS subscriptions (
                user_id TEXT PRIMARY KEY,
                mollie_customer_id TEXT UNIQUE,
                mollie_subscription_id TEXT,
                status VARCHAR(20) NOT NULL DEFAULT 'none',
                pending_payment_id TEXT,
                active_until BIGINT,
                created_at BIGINT NOT NULL,
                updated_at BIGINT NOT NULL
            )
        `);
        // Language for billing emails ('de' or 'en'), taken from the site's language switch
        await client.query(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS lang VARCHAR(2)`);
        // Every paid Mollie payment (idempotency for webhooks + bookkeeping for invoices/VAT)
        await client.query(`
            CREATE TABLE IF NOT EXISTS billing_payments (
                payment_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                amount_value VARCHAR(20),
                amount_currency VARCHAR(3),
                sequence_type VARCHAR(20),
                mollie_subscription_id TEXT,
                paid_at BIGINT,
                created_at BIGINT NOT NULL
            )
        `);

        // Device channel (Qopy Pro): per-account, end-to-end encrypted transfer between a user's
        // paired devices. The server only stores a key id (HKDF of the channel key), device token
        // hashes and opaque ciphertext files. See routes/channel.js and docs/DEVICE-CHANNEL.md.
        await client.query(`
            CREATE TABLE IF NOT EXISTS channels (
                user_id TEXT PRIMARY KEY,
                key_id VARCHAR(64) NOT NULL,
                created_at BIGINT NOT NULL
            )
        `);
        await client.query(`
            CREATE TABLE IF NOT EXISTS channel_devices (
                id VARCHAR(16) PRIMARY KEY,
                user_id TEXT NOT NULL,
                name VARCHAR(80) NOT NULL,
                kind VARCHAR(10) NOT NULL DEFAULT 'browser',
                token_hash VARCHAR(64) NOT NULL,
                created_at BIGINT NOT NULL,
                last_seen_at BIGINT,
                revoked_at BIGINT
            )
        `);
        await client.query('CREATE INDEX IF NOT EXISTS idx_channel_devices_user ON channel_devices(user_id)');
        await client.query(`
            CREATE TABLE IF NOT EXISTS channel_items (
                id BIGSERIAL PRIMARY KEY,
                user_id TEXT NOT NULL,
                code VARCHAR(8) NOT NULL,
                sender_device_id VARCHAR(16),
                file_path VARCHAR(500) NOT NULL,
                size BIGINT NOT NULL,
                once BOOLEAN NOT NULL DEFAULT FALSE,
                created_at BIGINT NOT NULL,
                expires_at BIGINT NOT NULL
            )
        `);
        await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_channel_items_user_code ON channel_items(user_id, code)');
        await client.query('CREATE INDEX IF NOT EXISTS idx_channel_items_expires ON channel_items(expires_at)');

        // Create upload_sessions table for multi-part uploads
        await client.query(`
            CREATE TABLE IF NOT EXISTS upload_sessions (
                id SERIAL PRIMARY KEY,
                upload_id VARCHAR(50) UNIQUE NOT NULL,
                filename VARCHAR(255) NOT NULL,
                original_filename VARCHAR(255) NOT NULL,
                filesize BIGINT NOT NULL,
                mime_type VARCHAR(100) NOT NULL,
                chunk_size INTEGER NOT NULL DEFAULT 5242880,
                total_chunks INTEGER NOT NULL,
                uploaded_chunks INTEGER DEFAULT 0,
                checksums TEXT[],
                status VARCHAR(20) DEFAULT 'uploading',
                expiration_time BIGINT NOT NULL,
                has_password BOOLEAN DEFAULT false,
                one_time BOOLEAN DEFAULT false,
                quick_share BOOLEAN DEFAULT false,
                is_text_content BOOLEAN DEFAULT false,
                created_at BIGINT NOT NULL,
                last_activity BIGINT NOT NULL,
                completed_at BIGINT
            )
        `);

        try {
            await client.query(`ALTER TABLE upload_sessions ADD COLUMN IF NOT EXISTS is_text_content BOOLEAN DEFAULT false`);
            await client.query(`ALTER TABLE upload_sessions DROP COLUMN IF EXISTS original_content`);
            console.log('✅ upload_sessions table migration completed');
        } catch (migrationError) {
            console.warn(`⚠️ upload_sessions migration warning: ${migrationError.message}`);
        }

        // Create file_chunks table
        await client.query(`
            CREATE TABLE IF NOT EXISTS file_chunks (
                id SERIAL PRIMARY KEY,
                upload_id VARCHAR(50) NOT NULL,
                chunk_number INTEGER NOT NULL,
                chunk_size INTEGER NOT NULL,
                storage_path VARCHAR(500) NOT NULL,
                created_at BIGINT NOT NULL,
                UNIQUE(upload_id, chunk_number),
                FOREIGN KEY (upload_id) REFERENCES upload_sessions(upload_id) ON DELETE CASCADE
            )
        `);

        try {
            const checksumColumnCheck = await client.query(`
                SELECT column_name FROM information_schema.columns
                WHERE table_name = 'file_chunks' AND column_name = 'checksum'
            `);
            if (checksumColumnCheck.rows.length > 0) {
                await client.query(`ALTER TABLE file_chunks DROP COLUMN checksum`);
                console.log('🗑️ Removed checksum column from file_chunks');
            }
        } catch (e) {
            console.warn(`⚠️ checksum migration: ${e.message}`);
        }

        // Create clips table
        await client.query(`
            CREATE TABLE IF NOT EXISTS clips (
                id SERIAL PRIMARY KEY,
                clip_id VARCHAR(10) UNIQUE NOT NULL,
                password_hash VARCHAR(255),
                one_time BOOLEAN DEFAULT false,
                quick_share BOOLEAN DEFAULT false,
                expiration_time BIGINT NOT NULL,
                access_count INTEGER DEFAULT 0,
                max_accesses INTEGER DEFAULT 1,
                created_at BIGINT NOT NULL
            )
        `);

        try {
            await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS content_type VARCHAR(20) DEFAULT 'text'`);
            await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS file_metadata JSONB`);
            await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS file_path VARCHAR(500)`);
            await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS original_filename VARCHAR(255)`);
            await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS mime_type VARCHAR(100)`);
            await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS filesize BIGINT`);
            await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS is_file BOOLEAN DEFAULT false`);
            await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS is_expired BOOLEAN DEFAULT false`);
            await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS accessed_at BIGINT`);
            await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS access_code_hash VARCHAR(255)`);
            await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS requires_access_code BOOLEAN DEFAULT false`);
            await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS quick_share BOOLEAN DEFAULT false`);

            await client.query(`UPDATE clips SET is_expired = true WHERE expiration_time < $1 AND is_expired = false`, [Date.now()]);
            await client.query(`UPDATE clips SET content_type = 'file' WHERE file_path IS NOT NULL AND content_type = 'text'`);

            const unusedColumnsCheck = await client.query(`
                SELECT column_name FROM information_schema.columns
                WHERE table_name = 'clips' AND column_name IN ('content', 'client_ip', 'last_accessed', 'upload_id', 'max_accesses')
            `);
            const existingUnusedColumns = unusedColumnsCheck.rows.map(row => row.column_name);
            for (const columnName of existingUnusedColumns) {
                if (columnName === 'upload_id') {
                    try { await client.query(`DROP INDEX IF EXISTS idx_clips_upload_id`); } catch (e) { /* ignore */ }
                }
                try {
                    await client.query(`ALTER TABLE clips DROP COLUMN ${columnName}`);
                    console.log(`🗑️ Removed unused ${columnName} from clips`);
                } catch (e) {
                    console.warn(`⚠️ Could not drop ${columnName}: ${e.message}`);
                }
            }
        } catch (alterError) {
            console.warn(`⚠️ Clips table extension: ${alterError.message}`);
        }

        // Drop client_ip from upload_sessions (privacy: never read, only used for rate limiting at request time)
        try {
            const clientIpCheck = await client.query(`
                SELECT column_name FROM information_schema.columns
                WHERE table_name = 'upload_sessions' AND column_name = 'client_ip'
            `);
            if (clientIpCheck.rows.length > 0) {
                await client.query(`DROP INDEX IF EXISTS idx_upload_sessions_client_ip`);
                await client.query(`ALTER TABLE upload_sessions DROP COLUMN client_ip`);
                console.log('🗑️ Removed client_ip from upload_sessions (privacy improvement)');
            }
        } catch (e) {
            console.warn(`⚠️ Could not drop client_ip from upload_sessions: ${e.message}`);
        }

        const statsCheck = await client.query('SELECT COUNT(*) as count FROM statistics');
        if (parseInt(statsCheck.rows[0].count) === 0) {
            await client.query(`
                INSERT INTO statistics (total_clips, total_accesses, quick_share_clips, password_protected_clips, one_time_clips, normal_clips, last_updated)
                VALUES (0, 0, 0, 0, 0, 0, $1)
            `, [Date.now()]);
            console.log('📊 Statistics table initialized');
        }

        await client.query(`
            CREATE TABLE IF NOT EXISTS upload_statistics (
                id SERIAL PRIMARY KEY,
                date DATE NOT NULL,
                total_uploads INTEGER DEFAULT 0,
                total_file_size BIGINT DEFAULT 0,
                completed_uploads INTEGER DEFAULT 0,
                failed_uploads INTEGER DEFAULT 0,
                text_clips INTEGER DEFAULT 0,
                file_clips INTEGER DEFAULT 0,
                avg_upload_time INTEGER DEFAULT 0,
                UNIQUE(date)
            )
        `);

        const indexes = [
            'CREATE INDEX IF NOT EXISTS idx_upload_sessions_upload_id ON upload_sessions(upload_id)',
            'CREATE INDEX IF NOT EXISTS idx_upload_sessions_status_expiration ON upload_sessions(status, expiration_time)',
            'CREATE INDEX IF NOT EXISTS idx_upload_sessions_created_at ON upload_sessions(created_at)',
            'CREATE INDEX IF NOT EXISTS idx_file_chunks_upload_chunk ON file_chunks(upload_id, chunk_number)',
            'CREATE INDEX IF NOT EXISTS idx_file_chunks_created_at ON file_chunks(created_at)',
            'CREATE INDEX IF NOT EXISTS idx_upload_statistics_date ON upload_statistics(date)',
            'CREATE INDEX IF NOT EXISTS idx_clips_content_type ON clips(content_type)',
            'CREATE INDEX IF NOT EXISTS idx_clips_file_path ON clips(file_path)',
            // Partial index: covers the most common query pattern (active clips by clip_id)
            'CREATE INDEX IF NOT EXISTS idx_clips_active ON clips(clip_id) WHERE is_expired = false',
            // Partial index: speeds up periodic cleanup of expired clips
            'CREATE INDEX IF NOT EXISTS idx_clips_expiration_active ON clips(expiration_time) WHERE is_expired = false',
            // Composite index: speeds up expired upload session cleanup queries
            'CREATE INDEX IF NOT EXISTS idx_upload_sessions_status_activity ON upload_sessions(status, last_activity)'
        ];
        for (const q of indexes) {
            try { await client.query(q); } catch (e) { console.warn(`⚠️ Index: ${e.message}`); }
        }

        // Drop legacy artifacts left over from older schema versions (the removed
        // user-accounts feature and pre-partial-index era). The current code neither
        // creates nor uses these. New databases skip everything via IF EXISTS; long-lived
        // databases (e.g. production) get cleaned up so all environments converge.
        try {
            // Legacy tables from the removed user-accounts feature (unused, typically empty).
            // CASCADE only removes each table's own dependents (its FKs); the active `clips`
            // table is a referenced parent and is never affected by dropping these.
            await client.query('DROP TABLE IF EXISTS access_logs CASCADE');
            await client.query('DROP TABLE IF EXISTS user_clips CASCADE');
            await client.query('DROP TABLE IF EXISTS users CASCADE');

            // Redundant/legacy indexes. clip_id and statistics.id are already covered by their
            // UNIQUE / PRIMARY KEY indexes; the others are superseded by the partial indexes above.
            for (const idx of ['idx_clips_clip_id', 'idx_clips_created_at', 'idx_clips_expiration', 'idx_clips_is_expired', 'idx_statistics_id']) {
                await client.query(`DROP INDEX IF EXISTS ${idx}`);
            }

            // Widen legacy bcrypt-era password_hash VARCHAR(60) to match the current schema (255).
            // No-op where the column is already VARCHAR(255); widening never rewrites the table.
            await client.query(`ALTER TABLE clips ALTER COLUMN password_hash TYPE VARCHAR(255)`);

            console.log('🗑️ Legacy schema cleanup completed (removed unused tables/indexes)');
        } catch (legacyCleanupError) {
            console.warn(`⚠️ Legacy schema cleanup warning: ${legacyCleanupError.message}`);
        }

        await client.query(`
            CREATE OR REPLACE FUNCTION cleanup_expired_uploads() RETURNS void AS $$
            BEGIN
                DELETE FROM upload_sessions WHERE expiration_time < EXTRACT(EPOCH FROM NOW()) * 1000;
                DELETE FROM file_chunks WHERE upload_id NOT IN (SELECT upload_id FROM upload_sessions);
            END;
            $$ LANGUAGE plpgsql
        `);

        await client.query(`
            CREATE OR REPLACE FUNCTION update_upload_stats() RETURNS TRIGGER AS $$
            BEGIN
                IF TG_OP = 'INSERT' THEN
                    INSERT INTO upload_statistics (date, total_uploads, total_file_size)
                    VALUES (CURRENT_DATE, 1, NEW.filesize)
                    ON CONFLICT (date) DO UPDATE SET total_uploads = upload_statistics.total_uploads + 1, total_file_size = upload_statistics.total_file_size + NEW.filesize;
                    RETURN NEW;
                END IF;
                IF TG_OP = 'UPDATE' AND NEW.status = 'completed' AND OLD.status != 'completed' THEN
                    INSERT INTO upload_statistics (date, completed_uploads) VALUES (CURRENT_DATE, 1)
                    ON CONFLICT (date) DO UPDATE SET completed_uploads = upload_statistics.completed_uploads + 1;
                    RETURN NEW;
                END IF;
                RETURN NULL;
            END;
            $$ LANGUAGE plpgsql
        `);

        await client.query(`DROP TRIGGER IF EXISTS trigger_upload_stats ON upload_sessions`);
        await client.query(`
            CREATE TRIGGER trigger_upload_stats
                AFTER INSERT OR UPDATE ON upload_sessions
                FOR EACH ROW EXECUTE FUNCTION update_upload_stats()
        `);

        await client.query(`
            INSERT INTO upload_statistics (date, total_uploads, total_file_size, completed_uploads, failed_uploads, text_clips, file_clips, avg_upload_time)
            VALUES (CURRENT_DATE, 0, 0, 0, 0, 0, 0, 0)
            ON CONFLICT (date) DO NOTHING
        `);

        try {
            const tableExists = await client.query(`SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'clips')`);
            if (tableExists.rows[0].exists) {
                const currentDef = await client.query(`
                    SELECT character_maximum_length FROM information_schema.columns
                    WHERE table_name = 'clips' AND column_name = 'clip_id'
                `);
                if (currentDef.rows.length > 0 && currentDef.rows[0].character_maximum_length < 10) {
                    await client.query('ALTER TABLE clips ALTER COLUMN clip_id TYPE VARCHAR(10)');
                }
            }
        } catch (e) {
            console.warn(`⚠️ clip_id migration: ${e.message}`);
        }

        console.log('✅ Database migrations completed successfully');
    } finally {
        client.release();
    }
}

module.exports = { runMigrations };
