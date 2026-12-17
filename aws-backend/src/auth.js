const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { isCloudflareAccessEnabled, verifyCloudflareAccessRequest } = require('./cloudflareAccess');

const JWT_SECRET = process.env.JWT_SECRET || '';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

let tokenVersionChecker = null;

function setTokenVersionChecker(fn) {
    tokenVersionChecker = typeof fn === 'function' ? fn : null;
}

function getJwtSecret() {
    if (!JWT_SECRET || JWT_SECRET.length < 16) {
        throw new Error('JWT_SECRET must be set (minimum 16 characters).');
    }
    return JWT_SECRET;
}

function hashSecret(plainText) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(String(plainText), salt, 64).toString('hex');
    return `${salt}:${derived}`;
}

function verifySecret(plainText, storedHash) {
    if (!plainText || !storedHash || !storedHash.includes(':')) return false;
    const [salt, keyHex] = storedHash.split(':');
    const expected = Buffer.from(keyHex, 'hex');
    const actual = crypto.scryptSync(String(plainText), salt, 64);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
}

function signToken(user) {
    return jwt.sign(
        {
            sub: user.id,
            role: user.role,
            rollNumber: user.rollNumber,
            facultyId: user.facultyId || undefined,
            email: user.email,
            tv: Number(user.tokenVersion || 0)
        },
        getJwtSecret(),
        { expiresIn: JWT_EXPIRES_IN }
    );
}

function signStepToken(payload) {
    return jwt.sign(
        { ...payload, purpose: 'auth-step' },
        getJwtSecret(),
        { expiresIn: '10m' }
    );
}

function verifyStepToken(token) {
    const decoded = jwt.verify(token, getJwtSecret());
    if (decoded?.purpose !== 'auth-step') {
        throw new Error('Invalid step token purpose.');
    }
    return decoded;
}

function verifyToken(token) {
    return jwt.verify(token, getJwtSecret());
}

function extractBearerToken(req) {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
        return authHeader.slice(7).trim();
    }
    return null;
}

async function isTokenVersionValid(decoded) {
    if (!tokenVersionChecker || !decoded?.sub) return true;
    const currentVersion = await tokenVersionChecker(decoded.sub);
    if (currentVersion === null || currentVersion === undefined) return false;
    return Number(decoded.tv || 0) === Number(currentVersion);
}

async function requireAuth(req, res, next) {
    const token = extractBearerToken(req);
    if (!token) {
        return res.status(401).json({ error: 'Authentication required.' });
    }
    try {
        const decoded = verifyToken(token);
        if (!(await isTokenVersionValid(decoded))) {
            return res.status(401).json({ error: 'Session invalidated. Please sign in again.' });
        }
        if (decoded.role === 'ADMIN' && isCloudflareAccessEnabled()) {
            try {
                req.cfAccess = await verifyCloudflareAccessRequest(req);
            } catch (cfErr) {
                return res.status(cfErr.statusCode || 403).json({
                    error: cfErr.message || 'Cloudflare Zero Trust Access verification required.'
                });
            }
        }
        req.user = decoded;
        return next();
    } catch (err) {
        return res.status(401).json({ error: 'Invalid or expired session token.' });
    }
}

function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Administrator privileges required.' });
    }
    return next();
}

function requireAdminOrFaculty(req, res, next) {
    if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'FACULTY')) {
        return res.status(403).json({ error: 'Faculty or Admin privileges required.' });
    }
    return next();
}

async function socketAuthMiddleware(socket, next) {
    const token = socket.handshake?.auth?.token || null;
    if (!token) {
        return next(new Error('Authentication required'));
    }
    try {
        const decoded = verifyToken(token);
        if (!(await isTokenVersionValid(decoded))) {
            return next(new Error('Session invalidated'));
        }
        if (decoded.role === 'ADMIN' && isCloudflareAccessEnabled()) {
            await verifyCloudflareAccessRequest(socket.request);
        }
        socket.user = decoded;
        return next();
    } catch (err) {
        return next(new Error('Invalid or expired token'));
    }
}

function validateStrongPassword(password) {
    const p = typeof password === 'string' ? password : '';
    if (p.length < 8) return 'Password must be at least 8 characters long.';
    if (!/[A-Z]/.test(p)) return 'Password must include at least 1 uppercase letter.';
    if (!/[a-z]/.test(p)) return 'Password must include at least 1 lowercase letter.';
    if (!/[0-9]/.test(p)) return 'Password must include at least 1 number.';
    if (!/[^A-Za-z0-9\s]/.test(p)) return 'Password must include at least 1 special symbol.';
    if (/\s/.test(p)) return 'Password must not contain spaces.';
    return null;
}

module.exports = {
    hashSecret,
    verifySecret,
    validateStrongPassword,
    setTokenVersionChecker,
    signToken,
    signStepToken,
    verifyStepToken,
    verifyToken,
    requireAuth,
    requireAdmin,
    requireAdminOrFaculty,
    socketAuthMiddleware
};
