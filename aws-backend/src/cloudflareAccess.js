const crypto = require('crypto');
const jwt = require('jsonwebtoken');

let cachedJwks = null;
let jwksExpiresAt = 0;

function getTeamIssuer() {
    const raw = (process.env.CF_ACCESS_TEAM_DOMAIN || '').trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
    if (!raw) return '';
    if (raw.startsWith('https://')) return raw;
    if (raw.startsWith('http://')) return `https://${raw.slice(7)}`;
    if (raw.includes('.cloudflareaccess.com')) return `https://${raw}`;
    return `https://${raw}.cloudflareaccess.com`;
}

function getExpectedAudiences() {
    return (process.env.CF_ACCESS_AUD || '')
        .split(',')
        .map(s => s.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
}

function getAllowedAdminEmails() {
    return (process.env.CF_ACCESS_ALLOWED_EMAILS || '')
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);
}

function isCloudflareAccessConfigured() {
    return Boolean(getTeamIssuer() && getExpectedAudiences().length > 0);
}

function isCloudflareAccessEnabled() {
    const flag = (process.env.CF_ACCESS_REQUIRED || '').trim().toLowerCase();
    if (flag === 'false' || flag === '0') return false;
    if (flag === 'true' || flag === '1') return true;
    return isCloudflareAccessConfigured();
}

function clearCloudflareKeyCache() {
    cachedJwks = null;
    jwksExpiresAt = 0;
}

async function fetchCloudflareJwks(issuer, forceRefresh = false) {
    if (!forceRefresh && cachedJwks && Date.now() < jwksExpiresAt) {
        return cachedJwks;
    }
    const res = await fetch(`${issuer}/cdn-cgi/access/certs`);
    if (!res.ok) {
        throw new Error(`Failed to fetch Cloudflare Access public keys (${res.status})`);
    }
    const cacheControl = res.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
    const data = await res.json();
    const keys = Array.isArray(data?.keys) ? data.keys : [];
    cachedJwks = keys;
    jwksExpiresAt = Date.now() + Math.max(60, maxAgeSec - 30) * 1000;
    return cachedJwks;
}

function extractCloudflareCookie(req) {
    const cookieHeader = req?.headers?.cookie;
    if (!cookieHeader || typeof cookieHeader !== 'string') return '';
    const match = cookieHeader.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
}

function extractCloudflareJwt(req) {
    const headerVal = req?.headers?.['cf-access-jwt-assertion'];
    if (typeof headerVal === 'string' && headerVal.trim()) {
        return headerVal.trim();
    }
    return extractCloudflareCookie(req);
}

async function verifyCloudflareAccessToken(token, { fetchJwks } = {}) {
    if (!isCloudflareAccessConfigured()) {
        const err = new Error('Cloudflare Zero Trust Access is required but CF_ACCESS_TEAM_DOMAIN / CF_ACCESS_AUD are not configured.');
        err.statusCode = 503;
        throw err;
    }
    if (!token || typeof token !== 'string') {
        const err = new Error('Cloudflare Access verification required.');
        err.statusCode = 403;
        throw err;
    }

    const decodedHeader = jwt.decode(token, { complete: true });
    const kid = decodedHeader?.header?.kid;
    const alg = decodedHeader?.header?.alg;
    if (!kid || alg !== 'RS256') {
        const err = new Error('Invalid Cloudflare Access token header.');
        err.statusCode = 403;
        throw err;
    }

    const issuer = getTeamIssuer();
    const loadKeys = fetchJwks || fetchCloudflareJwks;
    let keys = await loadKeys(issuer, false);
    let jwk = keys.find(k => k.kid === kid);
    if (!jwk) {
        keys = await loadKeys(issuer, true);
        jwk = keys.find(k => k.kid === kid);
    }
    if (!jwk) {
        const err = new Error('Cloudflare Access signing key not found.');
        err.statusCode = 403;
        throw err;
    }

    const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    const audiences = getExpectedAudiences();

    let payload;
    try {
        payload = jwt.verify(token, publicKey, {
            algorithms: ['RS256'],
            audience: audiences.length === 1 ? audiences[0] : audiences,
            issuer
        });
    } catch (_) {
        const err = new Error('Invalid or expired Cloudflare Access session.');
        err.statusCode = 403;
        throw err;
    }

    const cfEmail = String(payload?.email || '').trim().toLowerCase();
    const allowedEmails = getAllowedAdminEmails();
    if (allowedEmails.length > 0 && (!cfEmail || !allowedEmails.includes(cfEmail))) {
        const err = new Error('Your Cloudflare Access identity is not authorized for admin access.');
        err.statusCode = 403;
        throw err;
    }

    return {
        sub: payload?.sub || '',
        email: cfEmail,
        type: payload?.type || 'app'
    };
}

async function verifyCloudflareAccessRequest(req, opts = {}) {
    if (!isCloudflareAccessEnabled()) {
        return null;
    }
    const token = extractCloudflareJwt(req);
    return verifyCloudflareAccessToken(token, opts);
}

async function requireCloudflareAccess(req, res, next) {
    try {
        if (!isCloudflareAccessEnabled()) {
            return next();
        }
        req.cfAccess = await verifyCloudflareAccessRequest(req);
        return next();
    } catch (err) {
        return res.status(err.statusCode || 403).json({
            error: err.message || 'Cloudflare Zero Trust Access verification required.'
        });
    }
}

module.exports = {
    getTeamIssuer,
    getExpectedAudiences,
    isCloudflareAccessConfigured,
    isCloudflareAccessEnabled,
    clearCloudflareKeyCache,
    verifyCloudflareAccessToken,
    verifyCloudflareAccessRequest,
    requireCloudflareAccess
};
