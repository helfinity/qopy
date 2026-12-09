/*
 * Copyright (C) 2025 Qopy App
 * 
 * This file is part of Qopy.
 * 
 * Qopy is dual-licensed:
 * 
 * 1. GNU Affero General Public License v3.0 (AGPL-3.0)
 *    For open source use. See LICENSE-AGPL for details.
 * 
 * 2. Commercial License
 *    For proprietary/commercial use. Contact qopy.quiet156@passmail.net
 * 
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 */

const redis = require('redis');

/**
 * Centralized Redis connection manager (singleton pattern).
 * Provides a single shared connection used by all services, preventing the memory leaks
 * that occurred when individual services each created their own connections.
 *
 * Key design decisions:
 * - Singleton: only one instance exists, accessed via module-level `redisManager` export
 * - Graceful degradation: all methods silently fall back when Redis is unavailable
 * - Heartbeat: periodic PING detects stale TCP connections before they cause errors
 * - Centralized shutdown: `disconnect()` is called once during process exit
 */
class RedisManager {
    constructor() {
        this.client = null;
        this.connected = false;
        this.retryAttempts = 0;
        this.maxRetries = 3;
        // Track event listeners to prevent memory leaks
        this.eventListeners = new Map();
        this.isShuttingDown = false;
        this.lastErrorLogTime = 0;
        this.errorLogThrottleMs = 15000; // Log same-type errors at most every 15s
    }

    async connect() {
        try {
            // Railway.app Redis configuration
            const redisUrl = process.env.REDIS_URL || process.env.REDISCLOUD_URL;

            if (redisUrl) {
                console.log('🔗 Connecting to Redis...');
                this.client = redis.createClient({
                    url: redisUrl,
                    socket: {
                        connectTimeout: 5000, // 5 second connection timeout
                        reconnectStrategy: (retries) => {
                            if (retries > this.maxRetries) {
                                if (Date.now() - this.lastErrorLogTime >= this.errorLogThrottleMs) {
                                    console.warn('⚠️ Redis max retries reached - continuing without cache');
                                }
                                return false; // Stop reconnecting
                            }
                            return Math.min(retries * 100, 3000);
                        }
                    }
                });

                // Track and attach event listeners with cleanup capability
                const errorHandler = (err) => {
                    this.connected = false;
                    const now = Date.now();
                    if (now - this.lastErrorLogTime >= this.errorLogThrottleMs) {
                        this.lastErrorLogTime = now;
                        console.warn('⚠️ Redis Client Error:', err.message || err);
                    }
                    // Don't cleanup or exit - just mark as disconnected
                    // The app can continue without Redis cache
                };
                this.client.on('error', errorHandler);
                this.eventListeners.set('error', errorHandler);

                const connectHandler = () => {
                    console.log('✅ Redis connected');
                    this.connected = true;
                    this.retryAttempts = 0;
                };
                this.client.on('connect', connectHandler);
                this.eventListeners.set('connect', connectHandler);

                const readyHandler = () => {
                    console.log('✅ Redis ready');
                    this.connected = true;
                };
                this.client.on('ready', readyHandler);
                this.eventListeners.set('ready', readyHandler);

                const endHandler = () => {
                    console.log('⚠️ Redis connection ended');
                    this.connected = false;
                    // Clean up listeners when connection ends
                    this.cleanup();
                };
                this.client.on('end', endHandler);
                this.eventListeners.set('end', endHandler);

                // Connect with a 10s timeout to prevent blocking server startup.
                // If Redis is down, the app falls back to in-memory caching gracefully.
                const connectPromise = this.client.connect();
                const timeoutPromise = new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('Connection timeout')), 10000)
                );

                await Promise.race([connectPromise, timeoutPromise]);

                // Start periodic PING heartbeat (every 30s) to detect stale TCP connections
                // early. Without this, a silently dropped connection won't be noticed until
                // the next cache operation fails.
                this.startHeartbeat();

            } else {
                console.warn('⚠️ No Redis URL found - running without Redis cache');
                this.connected = false;
            }

        } catch (error) {
            console.warn(`⚠️ Redis connection failed: ${error.message} - continuing without cache`);
            this.connected = false;
            if (this.client) {
                try {
                    for (const [event, handler] of this.eventListeners) {
                        this.client.removeListener(event, handler);
                    }
                    this.eventListeners.clear();
                    await this.client.disconnect();
                } catch (_) { /* ignore */ }
                this.client = null;
            }
            // Don't retry - just run without Redis
            // The app should work fine without caching
        }
    }

    isConnected() {
        return this.connected && this.client && this.client.isReady;
    }

    async set(key, value, ttl = null) {
        if (!this.isConnected()) return false;
        
        try {
            if (ttl) {
                await this.client.setEx(key, ttl, JSON.stringify(value));
            } else {
                await this.client.set(key, JSON.stringify(value));
            }
            return true;
        } catch (error) {
            console.error('❌ Redis SET error:', error.message);
            return false;
        }
    }

    async get(key) {
        if (!this.isConnected()) return null;
        
        try {
            const value = await this.client.get(key);
            return value ? JSON.parse(value) : null;
        } catch (error) {
            console.error('❌ Redis GET error:', error.message);
            return null;
        }
    }

    async del(key) {
        if (!this.isConnected()) return false;
        
        try {
            await this.client.del(key);
            return true;
        } catch (error) {
            console.error('❌ Redis DEL error:', error.message);
            return false;
        }
    }

    async exists(key) {
        if (!this.isConnected()) return false;
        
        try {
            const exists = await this.client.exists(key);
            return exists === 1;
        } catch (error) {
            console.error('❌ Redis EXISTS error:', error.message);
            return false;
        }
    }

    async incr(key) {
        if (!this.isConnected()) return null;
        
        try {
            return await this.client.incr(key);
        } catch (error) {
            console.error('❌ Redis INCR error:', error.message);
            return null;
        }
    }

    async expire(key, ttl) {
        if (!this.isConnected()) return false;
        
        try {
            await this.client.expire(key, ttl);
            return true;
        } catch (error) {
            console.error('❌ Redis EXPIRE error:', error.message);
            return false;
        }
    }

    /**
     * Clean up event listeners to prevent memory leaks
     */
    cleanup() {
        if (this.isShuttingDown) return; // Prevent multiple cleanup calls
        this.isShuttingDown = true;
        
        // Stop heartbeat monitoring
        this.stopHeartbeat();
        
        console.log('🧹 Cleaning up Redis event listeners...');
        
        if (this.client && this.eventListeners.size > 0) {
            // Remove all tracked event listeners
            for (const [event, handler] of this.eventListeners) {
                try {
                    this.client.removeListener(event, handler);
                    console.log(`✅ Removed ${event} listener`);
                } catch (error) {
                    console.error(`❌ Error removing ${event} listener:`, error.message);
                }
            }
            
            // Clear the listener tracking map
            this.eventListeners.clear();
            console.log('✅ All Redis event listeners cleaned up');
        }
        
        this.connected = false;
    }

    async disconnect() {
        if (this.client) {
            try {
                // Clean up listeners before disconnecting
                this.cleanup();
                
                await this.client.disconnect();
                console.log('✅ Redis disconnected');
                
                // Reset state
                this.client = null;
                this.isShuttingDown = false;
            } catch (error) {
                console.error('❌ Redis disconnect error:', error.message);
            }
        }
    }

    // Upload session specific methods
    async storeUploadSession(uploadId, sessionData, ttl = 3600) {
        return await this.set(`upload:${uploadId}`, sessionData, ttl);
    }

    async getUploadSession(uploadId) {
        return await this.get(`upload:${uploadId}`);
    }

    async deleteUploadSession(uploadId) {
        return await this.del(`upload:${uploadId}`);
    }

    async updateUploadProgress(uploadId, chunkNumber) {
        if (!this.isConnected()) return false;
        
        try {
            const key = `upload:${uploadId}:progress`;
            await this.client.sAdd(key, chunkNumber.toString());
            await this.client.expire(key, 3600); // 1 hour TTL
            return true;
        } catch (error) {
            console.error('❌ Redis upload progress error:', error.message);
            return false;
        }
    }

    /**
     * Start health monitoring for Redis connection
     */
    startHeartbeat() {
        if (this.healthCheckInterval) {
            clearInterval(this.healthCheckInterval);
        }
        
        this.healthCheckInterval = setInterval(async () => {
            try {
                if (!this.isShuttingDown && this.client && this.connected) {
                    await this.client.ping();
                    this.lastHeartbeat = Date.now();
                }
            } catch (error) {
                console.error('❌ Redis heartbeat failed:', error.message);
                this.connected = false;
                if (!this.isShuttingDown && this.retryAttempts < this.maxRetries) {
                    setTimeout(() => this.connect(), 2000);
                }
            }
        }, 30000);
    }

    /**
     * Stop health monitoring
     */
    stopHeartbeat() {
        if (this.healthCheckInterval) {
            clearInterval(this.healthCheckInterval);
            this.healthCheckInterval = null;
        }
    }

    async getUploadProgress(uploadId) {
        if (!this.isConnected()) return null;
        
        try {
            const key = `upload:${uploadId}:progress`;
            const chunks = await this.client.sMembers(key);
            return chunks.map(chunk => parseInt(chunk));
        } catch (error) {
            console.error('❌ Redis get upload progress error:', error.message);
            return null;
        }
    }
}

// Singleton instance
const redisManager = new RedisManager();

// Graceful shutdown is handled centrally in server.js (which calls redisManager.disconnect())
// to avoid duplicate signal handlers and shutdown race conditions. No signal handlers or
// uncaught-exception handlers are registered here — the app must keep running without Redis.

module.exports = redisManager;
