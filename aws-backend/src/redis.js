const crypto = require('crypto');
const IORedis = require('ioredis');

const CACHE_TTL_SECONDS = Number(process.env.CACHE_TTL_SECONDS) || 120;
const B2_URL_CACHE_TTL_SECONDS = Number(process.env.B2_URL_CACHE_TTL_SECONDS) || 5400;
const TOKEN_VER_CACHE_TTL_SECONDS = Number(process.env.TOKEN_VER_CACHE_TTL_SECONDS) || 60;
const CACHE_MAX_VALUE_BYTES = Number(process.env.CACHE_MAX_VALUE_BYTES) || 256 * 1024;
const VERSION_KEY_TTL_SECONDS = 30 * 24 * 3600; // 30 days

let cacheClient = null;
let overrideClient = null;

function getRedisUrl() {
    return (process.env.REDIS_URL || '').trim();
}

function isRedisConfigured() {
    return Boolean(overrideClient || getRedisUrl());
}

function setCacheClientForTest(client) {
    overrideClient = client || null;
}

function getCacheClient() {
    if (overrideClient) return overrideClient;
    const url = getRedisUrl();
    if (!url) return null;

    if (!cacheClient) {
        cacheClient = new IORedis(url, {
            lazyConnect: true,
            enableOfflineQueue: false,
            connectTimeout: 2000,
            maxRetriesPerRequest: 1,
            retryStrategy: (times) => Math.min(times * 250, 5000)
        });
        cacheClient.on('error', (err) => {
            if (!process.env.SUPPRESS_REDIS_LOGS) {
                console.warn('  ⚠️ Redis cache error:', err.message);
            }
        });
        cacheClient.connect().catch(() => {});
    }
    return cacheClient;
}

function isRedisReady() {
    if (overrideClient) return true;
    return Boolean(cacheClient && cacheClient.status === 'ready');
}

function createQueueConnection() {
    const url = getRedisUrl();
    if (!url) return null;
    const conn = new IORedis(url, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
        retryStrategy: (times) => Math.min(times * 300, 5000)
    });
    conn.on('error', (err) => {
        if (!process.env.SUPPRESS_REDIS_LOGS) {
            console.warn('  ⚠️ Redis queue connection error:', err.message);
        }
    });
    return conn;
}

async function cacheGetString(key) {
    if (!key || !isRedisReady()) return null;
    const client = getCacheClient();
    if (!client) return null;
    try {
        return await client.get(key);
    } catch (_) {
        return null;
    }
}

async function cacheSetString(key, value, ttlSeconds = CACHE_TTL_SECONDS) {
    if (!key || typeof value !== 'string' || !isRedisReady()) return false;
    if (Buffer.byteLength(value, 'utf8') > CACHE_MAX_VALUE_BYTES) return false;
    const client = getCacheClient();
    if (!client) return false;
    try {
        const ttl = Math.max(5, Math.floor(Number(ttlSeconds) || CACHE_TTL_SECONDS));
        await client.set(key, value, 'EX', ttl);
        return true;
    } catch (_) {
        return false;
    }
}

async function cacheGetJson(key) {
    const raw = await cacheGetString(key);
    if (!raw) return null;
    try {
        return JSON.parse(raw);
    } catch (_) {
        return null;
    }
}

async function cacheSetJson(key, value, ttlSeconds = CACHE_TTL_SECONDS) {
    if (value === undefined || value === null) return false;
    try {
        const serialized = JSON.stringify(value);
        return await cacheSetString(key, serialized, ttlSeconds);
    } catch (_) {
        return false;
    }
}

async function cacheDel(key) {
    if (!key || !isRedisReady()) return;
    const client = getCacheClient();
    if (!client) return;
    try {
        await client.del(key);
    } catch (_) {}
}

function hashKeyPart(input) {
    return crypto.createHash('sha256').update(String(input || '')).digest('hex').slice(0, 24);
}

async function getCacheVersion(scopeKey) {
    const raw = await cacheGetString(`cweb:ver:${scopeKey}`);
    return raw || '0';
}

async function bumpCacheVersion(scopeKey) {
    if (!scopeKey || !isRedisReady()) return;
    const client = getCacheClient();
    if (!client) return;
    try {
        const key = `cweb:ver:${scopeKey}`;
        const next = await client.incr(key);
        if (next === 1) {
            await client.expire(key, VERSION_KEY_TTL_SECONDS);
        }
    } catch (_) {}
}

async function bumpUserCache(userId) {
    if (!userId) return;
    await bumpCacheVersion(`user:${userId}`);
}

async function bumpGlobalCache() {
    await bumpCacheVersion('global');
}

async function buildVersionedCacheKey(prefix, { userId = '', extra = '' } = {}) {
    const [globalVer, userVer] = await Promise.all([
        getCacheVersion('global'),
        userId ? getCacheVersion(`user:${userId}`) : Promise.resolve('0')
    ]);
    const suffix = extra ? `:${hashKeyPart(extra)}` : '';
    return `cweb:${prefix}:g${globalVer}:u${userVer}${userId ? `:${hashKeyPart(userId)}` : ''}${suffix}`;
}

function getB2UrlCacheKey(objectKey) {
    return `cweb:b2url:${hashKeyPart(objectKey)}`;
}

function getTokenVersionCacheKey(userId) {
    return `cweb:tv:${userId}`;
}

async function invalidateTokenVersionCache(userId) {
    if (!userId) return;
    await cacheDel(getTokenVersionCacheKey(userId));
}

async function closeRedis() {
    if (cacheClient) {
        try {
            await cacheClient.quit();
        } catch (_) {
            cacheClient.disconnect();
        }
        cacheClient = null;
    }
}

module.exports = {
    CACHE_TTL_SECONDS,
    B2_URL_CACHE_TTL_SECONDS,
    TOKEN_VER_CACHE_TTL_SECONDS,
    isRedisConfigured,
    isRedisReady,
    setCacheClientForTest,
    getCacheClient,
    createQueueConnection,
    cacheGetString,
    cacheSetString,
    cacheGetJson,
    cacheSetJson,
    cacheDel,
    hashKeyPart,
    getCacheVersion,
    bumpCacheVersion,
    bumpUserCache,
    bumpGlobalCache,
    buildVersionedCacheKey,
    getB2UrlCacheKey,
    getTokenVersionCacheKey,
    invalidateTokenVersionCache,
    closeRedis
};
