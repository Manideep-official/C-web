// ============================================================
//  C-web Backend Server — MySQL 8 + Backblaze B2 + Firebase + Gmail API
// ============================================================
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const archiver = require('archiver');
const http = require('http');
const { Server: SocketIO } = require('socket.io');

const db = require('./src/db');
const {
    hashSecret,
    verifySecret,
    signToken,
    signStepToken,
    verifyStepToken,
    validateStrongPassword,
    setTokenVersionChecker,
    requireAuth,
    requireAdmin,
    socketAuthMiddleware
} = require('./src/auth');
const b2 = require('./src/b2');
const firebaseAuth = require('./src/firebaseAuth');
const gmail = require('./src/gmail');
const cloudflareAccess = require('./src/cloudflareAccess');
const redis = require('./src/redis');
const uploadQueue = require('./src/uploadQueue');
const { runSeed } = require('./src/seed');

async function getCachedUserTokenVersion(userId) {
    if (!userId) return null;
    const cacheKey = redis.getTokenVersionCacheKey(userId);
    const cached = await redis.cacheGetString(cacheKey);
    if (cached !== null) {
        return Number(cached);
    }
    const ver = await db.getUserTokenVersion(userId);
    if (ver !== null && ver !== undefined) {
        await redis.cacheSetString(cacheKey, String(ver), redis.TOKEN_VER_CACHE_TTL_SECONDS);
    }
    return ver;
}

setTokenVersionChecker(getCachedUserTokenVersion);

// ============================================================
//  CONFIGURATION
// ============================================================
const PORT = Number(process.env.PORT) || 3000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const ADMIN_URL = (process.env.ADMIN_URL || 'https://c-web-admin.octoide.in').replace(/\/+$/, '');
const OTP_COOLDOWN_SECONDS = Number(process.env.OTP_COOLDOWN_SECONDS) || 60;
const OTP_TTL_SECONDS = Number(process.env.OTP_TTL_SECONDS) || 300;
const MAX_BULK_FILES = Number(process.env.MAX_BULK_FILES) || 500;

function parseCorsOrigin() {
    if (CORS_ORIGIN === '*') return '*';
    const configured = CORS_ORIGIN.split(',').map(s => s.trim()).filter(Boolean);
    const defaults = [
        PUBLIC_URL,
        ADMIN_URL,
        'capacitor://localhost',
        'ionic://localhost',
        'http://localhost',
        'https://localhost',
        'http://localhost:5173',
        'http://127.0.0.1:5173'
    ].filter(Boolean);
    const allowed = new Set([...defaults, ...configured]);
    return (origin, callback) => {
        if (!origin || allowed.has(origin)) return callback(null, true);
        return callback(new Error('Not allowed by CORS'));
    };
}

process.on('uncaughtException', (err) => {
    console.error('  🛡️ [UNCAUGHT EXCEPTION]:', err);
});
process.on('unhandledRejection', (reason) => {
    console.error('  🛡️ [UNHANDLED REJECTION]:', reason);
});

// ============================================================
//  EXPRESS + SOCKET.IO INITIALIZATION
// ============================================================
const app = express();
const server = http.createServer(app);
const corsOrigins = parseCorsOrigin();

const io = new SocketIO(server, {
    cors: {
        origin: corsOrigins,
        methods: ['GET', 'POST']
    },
    maxHttpBufferSize: 1e6,
    pingTimeout: 60000,
    pingInterval: 25000,
    transports: ['polling', 'websocket'],
    allowUpgrades: true
});

app.set('trust proxy', 1);
app.use(compression());
app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' }
}));
app.use(cors({ origin: corsOrigins }));
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// General API rate limit
app.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5000,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Too many requests, please wait a moment.' })
}));

// Strict rate limit for authentication & OTP endpoints
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Too many authentication attempts. Please try again in 15 minutes.' })
});

function normalizeName(str) {
    return String(str || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function validateUserAttachmentsOwnership(attachments, ownerRole, userFolder, isAdmin) {
    if (isAdmin || !Array.isArray(attachments)) return;
    for (const att of attachments) {
        let key = att?.key ? String(att.key) : '';
        if (!key && typeof att?.url === 'string' && att.url.includes('/b2/')) {
            key = att.url.slice(att.url.indexOf('/b2/') + 4).split('?')[0];
        }
        if (key && !b2.isKeyOwnedByUser(key, ownerRole, userFolder)) {
            const err = new Error('Attachment key does not belong to the authenticated user.');
            err.statusCode = 403;
            throw err;
        }
    }
}

// Local fallback uploads + temp disk spool dir for BullMQ uploads
const RESOLVED_UPLOAD_DIR = path.resolve(UPLOAD_DIR);
const UPLOAD_TMP_DIR = path.join(RESOLVED_UPLOAD_DIR, 'tmp');
fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });

async function loadScopedBootstrapCached(reqUser) {
    const isAdmin = reqUser.role === 'ADMIN';
    const cacheKey = await redis.buildVersionedCacheKey('bootstrap', {
        userId: isAdmin ? '' : reqUser.sub,
        extra: isAdmin ? 'ADMIN' : reqUser.role
    });
    const cached = await redis.cacheGetJson(cacheKey);
    if (cached) return cached;

    const [users, rawCertificates] = await Promise.all([
        db.getUsersForRequester(reqUser),
        isAdmin ? db.getCertificates() : db.getCertificates({ studentId: reqUser.sub })
    ]);
    const certificates = await b2.signCertificateList(rawCertificates);
    const payload = { users, certificates };
    await redis.cacheSetJson(cacheKey, payload, redis.CACHE_TTL_SECONDS);
    return payload;
}

app.get('/uploads/:filename', requireAuth, async (req, res) => {
    try {
        const safeFile = path.basename(String(req.params.filename || ''));
        if (!safeFile || safeFile.includes('..')) {
            return res.status(400).json({ error: 'Invalid file name.' });
        }
        const metaKey = await redis.buildVersionedCacheKey('att-local', { extra: safeFile });
        let active = await redis.cacheGetJson(metaKey);
        if (!active) {
            active = await db.findActiveAttachmentByLocalUrl(`/uploads/${safeFile}`);
            if (active) await redis.cacheSetJson(metaKey, active, 180);
        }
        if (!active) {
            return res.status(404).json({ error: 'Media not found.' });
        }
        const isAdmin = req.user.role === 'ADMIN';
        const isOwner = active.student_id === req.user.sub;
        const isPeerStudent = active.owner_role === 'STUDENT' && req.user.role === 'STUDENT';
        if (!isAdmin && !isOwner && !isPeerStudent) {
            return res.status(403).json({ error: 'Access denied.' });
        }
        const fullPath = path.join(RESOLVED_UPLOAD_DIR, safeFile);
        if (!fs.existsSync(fullPath)) {
            return res.status(404).json({ error: 'File not found.' });
        }
        res.set('Cache-Control', 'private, max-age=300');
        return res.sendFile(fullPath);
    } catch (err) {
        return res.status(500).json({ error: 'Failed to read media file.' });
    }
});

// ============================================================
//  WEBSOCKET (Authenticated & Scoped)
// ============================================================
let connectedClients = 0;

io.use(socketAuthMiddleware);

io.on('connection', async (socket) => {
    connectedClients++;
    const user = socket.user;
    socket.join(`user:${user.sub}`);
    if (user.role === 'ADMIN') {
        socket.join('role:ADMIN');
    } else if (user.role === 'FACULTY') {
        socket.join('role:FACULTY');
    } else {
        socket.join('role:STUDENT');
    }

    const identityLabel = user.facultyId || user.rollNumber || user.email || user.sub;
    console.log(`  🔌 WS connected (${connectedClients} online) — ${identityLabel} [${user.role}]`);

    try {
        const payload = await loadScopedBootstrapCached(user);
        socket.emit('sync_state', payload);
    } catch (err) {
        console.warn('  ⚠️ WS initial state error:', err.message);
    }

    socket.on('disconnect', () => {
        connectedClients = Math.max(0, connectedClients - 1);
    });

    socket.on('error', (err) => {
        console.warn(`  ⚠️ Socket error (${socket.id}):`, err.message);
    });
});

function broadcastUserDelta(fullUser) {
    io.to('role:ADMIN').emit('db_delta', { users: [fullUser], certificates: [] });
    io.to(`user:${fullUser.id}`).emit('db_delta', { users: [fullUser], certificates: [] });
}

async function broadcastCertDelta(cert) {
    try {
        const signed = await b2.signCertificateAttachments(cert);
        io.to('role:ADMIN').to(`user:${cert.studentId}`).emit('db_delta', { users: [], certificates: [signed] });
    } catch (_) {
        io.to('role:ADMIN').to(`user:${cert.studentId}`).emit('db_delta', { users: [], certificates: [cert] });
    }
}

function broadcastCertDeleted(certId, ownerId) {
    const target = ownerId ? io.to('role:ADMIN').to(`user:${ownerId}`) : io.to('role:ADMIN');
    target.emit('cert_deleted', { id: certId });
}

// ============================================================
//  PRIVATE BACKBLAZE B2 MEDIA REDIRECT ROUTE (JWT Protected)
// ============================================================
app.get('/b2/*', requireAuth, async (req, res) => {
    try {
        const key = req.params[0];
        if (!key || key.includes('..') || !b2.isB2Configured()) {
            return res.status(404).json({ error: 'Media not found.' });
        }
        const metaKey = await redis.buildVersionedCacheKey('att-b2', { extra: key });
        let active = await redis.cacheGetJson(metaKey);
        if (!active) {
            active = await db.findActiveAttachmentByKey(key);
            if (active) await redis.cacheSetJson(metaKey, active, 180);
        }
        if (!active) {
            return res.status(404).json({ error: 'Media not found or deleted.' });
        }
        const isAdmin = req.user.role === 'ADMIN';
        const isOwner = active.student_id === req.user.sub;
        const isPeerStudent = active.owner_role === 'STUDENT' && req.user.role === 'STUDENT';
        if (!isAdmin && !isOwner && !isPeerStudent) {
            return res.status(403).json({ error: 'Access denied.' });
        }
        const signedUrl = await b2.createPresignedGetUrl(key, 3600);
        if (!signedUrl) {
            return res.status(404).json({ error: 'Media unavailable.' });
        }
        res.set('Cache-Control', 'private, max-age=300');
        return res.redirect(302, signedUrl);
    } catch (err) {
        return res.status(500).json({ error: 'Failed to sign media URL.' });
    }
});

// ============================================================
//  MINIMAL HEALTH & ROOT ROUTES (No stack/PII leakage)
// ============================================================
app.get('/health', async (req, res) => {
    try {
        await db.pool.execute('SELECT 1');
        return res.status(200).json({ status: 'ok' });
    } catch (err) {
        return res.status(503).json({ status: 'error' });
    }
});

app.get('/', (req, res) => {
    return res.status(200).json({ service: 'C-web API', status: 'online' });
});

// ============================================================
//  AUTH ROUTES (Page-by-Page Password, Firebase Google Sign-In, Gmail API Reset)
// ============================================================

// Step 1: Verify Student (Roll Number + AAPAR ID) or Faculty (Name + Faculty ID)
app.post('/auth/verify-registry', authLimiter, async (req, res) => {
    try {
        const { mode, rollNumber, aaparId, password, facultyId, name } = req.body || {};

        if (mode === 'FACULTY') {
            const normalizedFacId = (facultyId || '').trim().toUpperCase();
            const normalizedInputName = normalizeName(name);
            if (!normalizedFacId || !normalizedInputName) {
                return res.status(400).json({ error: 'Faculty Name and Faculty ID are required.' });
            }

            const account = await db.findValidFaculty(normalizedFacId);
            if (!account || normalizeName(account.name) !== normalizedInputName) {
                return res.status(401).json({
                    error: 'Invalid Faculty Name or Faculty ID. Please check your credentials against the faculty registry.'
                });
            }

            const rawUser = await db.getUserRawByFacultyId(normalizedFacId);
            const stepToken = signStepToken({
                accountType: 'FACULTY',
                accountKey: normalizedFacId
            });

            return res.json({
                stepToken,
                accountType: 'FACULTY',
                accountKey: normalizedFacId,
                hasPassword: Boolean(rawUser?.password_hash),
                hasGoogleLinked: Boolean(rawUser?.firebase_uid),
                maskedEmail: rawUser?.email_verified ? gmail.maskEmail(rawUser.email) : '',
                suggestedName: rawUser?.name || account.name,
                department: rawUser?.department || account.department || '',
                designation: rawUser?.designation || account.designation || 'Assistant Professor'
            });
        }

        // Student Step 1
        const normalizedRoll = (rollNumber || '').trim().toUpperCase();
        const secret = (aaparId || password || '').trim();
        if (!normalizedRoll || !secret) {
            return res.status(400).json({ error: 'Roll Number and AAPAR ID are required.' });
        }

        const account = await db.findValidStudent(normalizedRoll);
        if (!account || !verifySecret(secret, account.secret_hash)) {
            return res.status(401).json({
                error: 'Invalid Roll Number or AAPAR ID. Please check your credentials against the system registry.'
            });
        }

        const rawUser = await db.getUserRawByRoll(normalizedRoll);
        const stepToken = signStepToken({
            accountType: 'STUDENT',
            accountKey: normalizedRoll
        });

        return res.json({
            stepToken,
            accountType: 'STUDENT',
            accountKey: normalizedRoll,
            hasPassword: Boolean(rawUser?.password_hash),
            hasGoogleLinked: Boolean(rawUser?.firebase_uid),
            maskedEmail: rawUser?.email_verified ? gmail.maskEmail(rawUser.email) : '',
            suggestedName: rawUser?.name || (account.name && account.name !== 'Student' ? account.name : ''),
            department: rawUser?.department || account.department || ''
        });
    } catch (err) {
        console.error('  ❌ Verify registry error:', err.message);
        return res.status(500).json({ error: 'Internal server error during registry verification.' });
    }
});

// Step 2A: Returning user enters personal password
app.post('/auth/login-password', authLimiter, async (req, res) => {
    try {
        const { stepToken, password, firebaseIdToken } = req.body || {};
        if (!stepToken || !password) {
            return res.status(400).json({ error: 'Step token and password are required.' });
        }

        let step;
        try {
            step = verifyStepToken(stepToken);
        } catch (_) {
            return res.status(401).json({ error: 'Verification step expired. Please re-verify your ID.' });
        }

        const rawUser = step.accountType === 'FACULTY'
            ? await db.getUserRawByFacultyId(step.accountKey)
            : await db.getUserRawByRoll(step.accountKey);

        if (!rawUser || !rawUser.password_hash) {
            return res.status(400).json({ error: 'Password not set up yet. Please complete first-time setup.' });
        }

        if (!verifySecret(String(password), rawUser.password_hash)) {
            return res.status(401).json({ error: 'Incorrect password.' });
        }

        let user = db.mapUserRow(rawUser);

        // Optionally link Google account if firebaseIdToken provided
        if (firebaseIdToken) {
            const googleUser = await firebaseAuth.verifyFirebaseIdToken(firebaseIdToken);
            if (await db.isFirebaseUidClaimedByOtherUser(googleUser.uid, rawUser.id)) {
                return res.status(409).json({ error: 'This Google account is already linked to another user.' });
            }
            if (await db.isEmailClaimedByOtherUser(googleUser.email, rawUser.id)) {
                return res.status(409).json({ error: 'This Gmail address is already linked to another user.' });
            }
            user = await db.setUserPasswordAndGoogle(rawUser.id, {
                firebaseUid: googleUser.uid,
                email: googleUser.email,
                emailVerified: true
            });
            broadcastUserDelta(user);
        }

        const token = signToken(user);
        return res.json({ user, token });
    } catch (err) {
        console.error('  ❌ Password login error:', err.message);
        return res.status(err.statusCode || 500).json({ error: err.message || 'Password login failed.' });
    }
});

// Step 2B: First-time setup — set personal password + verify & link Gmail via Firebase Sign-In with Google
app.post('/auth/setup-account', authLimiter, async (req, res) => {
    try {
        const { stepToken, password, firebaseIdToken, profile } = req.body || {};
        if (!stepToken || !password || !firebaseIdToken) {
            return res.status(400).json({ error: 'Password and Google verification are required.' });
        }
        const pwdErr = validateStrongPassword(String(password));
        if (pwdErr) {
            return res.status(400).json({ error: pwdErr });
        }

        let step;
        try {
            step = verifyStepToken(stepToken);
        } catch (_) {
            return res.status(401).json({ error: 'Verification step expired. Please start again.' });
        }

        const googleUser = await firebaseAuth.verifyFirebaseIdToken(firebaseIdToken);
        const passwordHash = hashSecret(String(password));
        const p = profile && typeof profile === 'object' ? profile : {};

        let user;
        if (step.accountType === 'FACULTY') {
            const facId = step.accountKey;
            const account = await db.findValidFaculty(facId);
            const existing = await db.getUserRawByFacultyId(facId);

            if (existing?.password_hash) {
                return res.status(409).json({ error: 'Account already configured. Please log in with your password.' });
            }
            if (await db.isFirebaseUidClaimedByOtherUser(googleUser.uid, existing?.id)) {
                return res.status(409).json({ error: 'This Google account is already linked to another user.' });
            }
            if (await db.isEmailClaimedByOtherUser(googleUser.email, existing?.id)) {
                return res.status(409).json({ error: 'This Gmail address is already linked to another user.' });
            }

            if (!existing) {
                user = await db.createUser({
                    id: 'fac_' + facId.toLowerCase().replace(/[^a-z0-9]/g, ''),
                    name: account?.name || googleUser.name || 'Faculty',
                    email: googleUser.email,
                    emailVerified: true,
                    firebaseUid: googleUser.uid,
                    passwordHash,
                    rollNumber: facId,
                    facultyId: facId,
                    role: 'FACULTY',
                    department: p.department || account?.department || 'AI&ML',
                    designation: p.designation || account?.designation || 'Assistant Professor',
                    year: 'N/A',
                    mobile: p.mobile || ''
                });
            } else {
                user = await db.setUserPasswordAndGoogle(existing.id, {
                    passwordHash,
                    firebaseUid: googleUser.uid,
                    email: googleUser.email,
                    emailVerified: true
                });
                if (p.department || p.designation || p.mobile) {
                    user = await db.updateUserProfile(existing.id, {
                        ...(p.department ? { department: p.department } : {}),
                        ...(p.designation ? { designation: p.designation } : {}),
                        ...(p.mobile ? { mobile: p.mobile } : {})
                    });
                }
            }
        } else {
            const roll = step.accountKey;
            const account = await db.findValidStudent(roll);
            const existing = await db.getUserRawByRoll(roll);

            if (existing?.password_hash) {
                return res.status(409).json({ error: 'Account already configured. Please log in with your password.' });
            }
            if (await db.isFirebaseUidClaimedByOtherUser(googleUser.uid, existing?.id)) {
                return res.status(409).json({ error: 'This Google account is already linked to another user.' });
            }
            if (await db.isEmailClaimedByOtherUser(googleUser.email, existing?.id)) {
                return res.status(409).json({ error: 'This Gmail address is already linked to another user.' });
            }

            if (!existing) {
                user = await db.createUser({
                    id: 's_' + roll.toLowerCase().replace(/[^a-z0-9]/g, ''),
                    name: p.name?.trim() || googleUser.name || account?.name || 'Student',
                    email: googleUser.email,
                    emailVerified: true,
                    firebaseUid: googleUser.uid,
                    passwordHash,
                    rollNumber: roll,
                    role: 'STUDENT',
                    department: account?.department || p.branch || 'Unknown',
                    year: p.year || '1st',
                    branch: p.branch || '',
                    mobile: p.mobile || ''
                });
            } else {
                user = await db.setUserPasswordAndGoogle(existing.id, {
                    passwordHash,
                    firebaseUid: googleUser.uid,
                    email: googleUser.email,
                    emailVerified: true
                });
                if (p.name || p.branch || p.year || p.mobile) {
                    user = await db.updateUserProfile(existing.id, {
                        ...(p.name ? { name: p.name } : {}),
                        ...(p.branch ? { branch: p.branch } : {}),
                        ...(p.year ? { year: p.year } : {}),
                        ...(p.mobile ? { mobile: p.mobile } : {})
                    });
                }
            }
        }

        broadcastUserDelta(user);
        const token = signToken(user);
        return res.json({ user, token });
    } catch (err) {
        console.error('  ❌ Account setup error:', err.message);
        return res.status(err.statusCode || 500).json({ error: err.message || 'Account setup failed.' });
    }
});

// Direct Sign in with Google (Firebase) for linked accounts
app.post('/auth/google', authLimiter, async (req, res) => {
    try {
        const { idToken } = req.body || {};
        const googleUser = await firebaseAuth.verifyFirebaseIdToken(idToken);

        const user = await db.getUserByFirebaseOrEmail(googleUser.uid, googleUser.email);
        if (!user) {
            return res.status(404).json({
                needsSetup: true,
                googleEmail: googleUser.email,
                googleName: googleUser.name,
                error: 'Google account is not linked yet. Verify your Student Roll Number or Faculty ID to link it.'
            });
        }

        // Backfill firebase_uid if matched by verified email
        const rawUser = await db.getUserRawById(user.id);
        let finalUser = user;
        if (rawUser && !rawUser.firebase_uid) {
            finalUser = await db.setUserPasswordAndGoogle(user.id, {
                firebaseUid: googleUser.uid,
                email: googleUser.email,
                emailVerified: true
            });
        }

        const token = signToken(finalUser);
        return res.json({ user: finalUser, token });
    } catch (err) {
        console.error('  ❌ Google Sign-In error:', err.message);
        return res.status(err.statusCode || 500).json({ error: err.message || 'Google authentication failed.' });
    }
});

// Forgot Password Step 1: Send OTP via Google Gmail API ONLY
app.post('/auth/password-reset/request', authLimiter, async (req, res) => {
    try {
        const { role, identifier } = req.body || {};
        const cleanId = (identifier || '').trim();
        if (!cleanId) {
            return res.status(400).json({ error: 'Roll Number, Faculty ID, or registered Gmail is required.' });
        }

        let targetEmail = '';
        let recipientName = '';
        let accountType = 'STUDENT';
        let accountKey = '';

        if (role === 'ADMIN') {
            await cloudflareAccess.verifyCloudflareAccessRequest(req);
            const adminAccount = await db.findValidAdmin(cleanId.toLowerCase());
            if (!adminAccount) {
                return res.status(400).json({
                    error: 'Unable to send password reset code. Check your ID/Email and ensure Google Sign-In is linked.'
                });
            }
            accountType = 'ADMIN';
            accountKey = adminAccount.email.toLowerCase();
            targetEmail = adminAccount.email.toLowerCase();
            recipientName = adminAccount.name || 'Administrator';
        } else {
            let rawUser = null;
            if (role === 'FACULTY') {
                rawUser = await db.getUserRawByFacultyId(cleanId.toUpperCase());
            } else if (role === 'STUDENT') {
                rawUser = await db.getUserRawByRoll(cleanId.toUpperCase());
            }
            if (!rawUser && gmail.isValidEmail(cleanId)) {
                rawUser = await db.getUserByVerifiedEmail(cleanId.toLowerCase());
            }

            if (!rawUser || !rawUser.email_verified || !gmail.isValidEmail(rawUser.email)) {
                return res.status(400).json({
                    error: 'Unable to send password reset code. Check your ID/Email and ensure Google Sign-In is linked.'
                });
            }

            accountType = rawUser.role;
            accountKey = rawUser.role === 'ADMIN'
                ? rawUser.email.toLowerCase()
                : (rawUser.faculty_id || rawUser.roll_number);
            targetEmail = rawUser.email.toLowerCase();
            recipientName = rawUser.name;
        }

        const latest = await db.getLatestOtpForEmail(targetEmail);
        if (latest && !latest.consumed_at) {
            const elapsedSec = (Date.now() - new Date(latest.created_at).getTime()) / 1000;
            if (elapsedSec < OTP_COOLDOWN_SECONDS) {
                const waitSec = Math.ceil(OTP_COOLDOWN_SECONDS - elapsedSec);
                return res.status(429).json({ error: `Please wait ${waitSec}s before requesting another OTP.` });
            }
        }

        const otp = gmail.generateNumericOtp(6);
        const challengeId = crypto.randomUUID();
        await db.createOtpChallenge({
            challengeId,
            accountType,
            accountKey,
            email: targetEmail,
            otpHash: hashSecret(otp),
            profile: { purpose: 'PASSWORD_RESET' },
            ttlSeconds: OTP_TTL_SECONDS
        });

        const delivery = await gmail.sendPasswordResetOtpEmail({
            toEmail: targetEmail,
            recipientName,
            otp,
            roleLabel: accountType === 'FACULTY' ? 'Faculty' : accountType === 'ADMIN' ? 'Admin' : 'Student'
        });

        return res.json({
            challengeId,
            maskedEmail: gmail.maskEmail(targetEmail),
            expiresInSeconds: OTP_TTL_SECONDS,
            ...(delivery.devOtp ? { devOtp: delivery.devOtp } : {})
        });
    } catch (err) {
        console.error('  ❌ Password reset request error:', err.message);
        return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to send reset OTP.' });
    }
});

// Forgot Password Step 2: Verify Gmail API OTP and update password
app.post('/auth/password-reset/verify', authLimiter, async (req, res) => {
    try {
        const { challengeId, otp, newPassword } = req.body || {};
        if (!challengeId || !otp || !newPassword) {
            return res.status(400).json({ error: 'Challenge ID, 6-digit OTP, and new password are required.' });
        }
        const pwdErr = validateStrongPassword(String(newPassword));
        if (pwdErr) {
            return res.status(400).json({ error: pwdErr });
        }

        const challenge = await db.getOtpChallenge(String(challengeId));
        if (!challenge) {
            return res.status(404).json({ error: 'Reset challenge not found. Request a new OTP.' });
        }
        if (challenge.account_type === 'ADMIN') {
            await cloudflareAccess.verifyCloudflareAccessRequest(req);
        }
        if (challenge.consumed_at) {
            return res.status(400).json({ error: 'This OTP was already used. Request a new one.' });
        }
        if (new Date(challenge.expires_at).getTime() < Date.now()) {
            return res.status(400).json({ error: 'OTP expired. Request a new verification code.' });
        }
        if (challenge.attempts >= challenge.max_attempts) {
            return res.status(429).json({ error: 'Too many wrong attempts. Request a new OTP.' });
        }

        if (!verifySecret(String(otp).trim(), challenge.otp_hash)) {
            await db.incrementOtpAttempt(challenge.challenge_id);
            const remaining = Math.max(0, challenge.max_attempts - (challenge.attempts + 1));
            return res.status(401).json({
                error: remaining > 0
                    ? `Invalid OTP. ${remaining} attempt(s) remaining.`
                    : 'Invalid OTP. Maximum attempts reached; request a new code.'
            });
        }

        await db.consumeOtpChallenge(challenge.challenge_id);
        const newHash = hashSecret(String(newPassword));

        if (challenge.account_type === 'ADMIN') {
            await db.updateAdminSecretHash(challenge.account_key, newHash);
            const adminUser = await db.getUserByVerifiedEmail(challenge.account_key);
            if (adminUser) {
                await db.setUserPasswordAndGoogle(adminUser.id, { passwordHash: newHash });
                await db.incrementUserTokenVersion(adminUser.id);
                await redis.invalidateTokenVersionCache(adminUser.id);
                await redis.bumpUserCache(adminUser.id);
            }
        } else if (challenge.account_type === 'FACULTY') {
            const facUser = await db.getUserRawByFacultyId(challenge.account_key);
            if (facUser) {
                await db.setUserPasswordAndGoogle(facUser.id, { passwordHash: newHash });
                await db.incrementUserTokenVersion(facUser.id);
                await redis.invalidateTokenVersionCache(facUser.id);
                await redis.bumpUserCache(facUser.id);
            }
        } else {
            const stuUser = await db.getUserRawByRoll(challenge.account_key);
            if (stuUser) {
                await db.setUserPasswordAndGoogle(stuUser.id, { passwordHash: newHash });
                await db.incrementUserTokenVersion(stuUser.id);
                await redis.invalidateTokenVersionCache(stuUser.id);
                await redis.bumpUserCache(stuUser.id);
            }
        }

        return res.json({
            reset: true,
            message: 'Password reset successful. Please sign in with your new password.'
        });
    } catch (err) {
        console.error('  ❌ Password reset verify error:', err.message);
        return res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Failed to reset password.' });
    }
});

// Admin Login (Email + Password)
app.post('/auth/login', authLimiter, cloudflareAccess.requireCloudflareAccess, async (req, res) => {
    try {
        const { mode, email, password } = req.body || {};

        if (mode === 'ADMIN') {
            const normalizedEmail = email?.trim().toLowerCase();
            const normalizedPwd = password?.trim();
            if (!normalizedEmail || !normalizedPwd) {
                return res.status(400).json({ error: 'Admin Email and Password are required.' });
            }

            const account = await db.findValidAdmin(normalizedEmail);
            if (!account || !verifySecret(normalizedPwd, account.secret_hash)) {
                return res.status(401).json({ error: 'Invalid Admin credentials.' });
            }

            const adminId = 'admin_' + normalizedEmail.replace(/[^a-z0-9]/g, '');
            const adminUser = await db.createUser({
                id: adminId,
                name: account.name || 'Administrator',
                email: normalizedEmail,
                emailVerified: true,
                passwordHash: account.secret_hash,
                role: 'ADMIN',
                rollNumber: 'ADMIN',
                department: 'ADMIN',
                year: 'N/A',
                mobile: ''
            });
            const token = signToken(adminUser);
            return res.json({ user: adminUser, token });
        }

        return res.status(400).json({
            error: 'Use /auth/verify-registry, /auth/login-password, /auth/setup-account, or /auth/google.'
        });
    } catch (err) {
        console.error('  ❌ Login error:', err.message);
        return res.status(500).json({ error: 'Internal server error during authentication.' });
    }
});

app.get('/auth/me', requireAuth, async (req, res) => {
    try {
        const user = await db.getUserById(req.user.sub);
        if (!user) return res.status(404).json({ error: 'User not found.' });
        return res.json({ user });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to load profile.' });
    }
});

// ============================================================
//  DATA & USER ROUTES (JWT Protected)
// ============================================================
app.get('/bootstrap', requireAuth, async (req, res) => {
    try {
        const payload = await loadScopedBootstrapCached(req.user);
        return res.json(payload);
    } catch (err) {
        console.error('  ❌ Bootstrap error:', err.message);
        return res.status(500).json({ error: 'Failed to load data.' });
    }
});

app.get('/users', requireAuth, async (req, res) => {
    try {
        const isAdmin = req.user.role === 'ADMIN';
        const cacheKey = await redis.buildVersionedCacheKey('users', {
            userId: isAdmin ? '' : req.user.sub,
            extra: req.user.role
        });
        const cached = await redis.cacheGetJson(cacheKey);
        if (cached) return res.json(cached);

        const users = await db.getUsersForRequester(req.user);
        const payload = { users };
        await redis.cacheSetJson(cacheKey, payload, redis.CACHE_TTL_SECONDS);
        return res.json(payload);
    } catch (err) {
        return res.status(500).json({ error: 'Failed to load users.' });
    }
});

// Scoped Peer Student Roll-Number Lookup (never exposes faculty or private fields)
app.get('/students/search/:rollNumber', requireAuth, async (req, res) => {
    try {
        const roll = String(req.params.rollNumber || '').trim().toUpperCase();
        if (!roll) {
            return res.status(400).json({ error: 'Roll number is required.' });
        }
        const cacheKey = await redis.buildVersionedCacheKey('student-search', { extra: roll });
        const cached = await redis.cacheGetJson(cacheKey);
        if (cached) return res.json(cached);

        const result = await db.searchStudentByRollPublic(roll);
        if (!result) {
            return res.status(404).json({ error: 'Student not found with this Roll Number.' });
        }
        const signedCerts = await b2.signCertificateList(result.certificates);
        const payload = { user: result.user, certificates: signedCerts };
        await redis.cacheSetJson(cacheKey, payload, redis.CACHE_TTL_SECONDS);
        return res.json(payload);
    } catch (err) {
        return res.status(500).json({ error: 'Failed to search student.' });
    }
});

app.patch('/users/me', requireAuth, async (req, res) => {
    try {
        const { name, mobile, department, designation, year, branch, bio } = req.body || {};
        // Note: email is not directly overwritten without OTP verification unless email matches current
        const updated = await db.updateUserProfile(req.user.sub, {
            name, mobile, department, designation, year, branch, bio
        });
        if (!updated) return res.status(404).json({ error: 'User not found.' });
        await Promise.all([redis.bumpUserCache(updated.id), redis.bumpGlobalCache()]);
        broadcastUserDelta(updated);
        return res.json({ user: updated });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to update profile.' });
    }
});

app.patch('/users/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const { name, email, mobile, department, designation, year, branch, bio } = req.body || {};
        const updated = await db.updateUserProfile(req.params.id, {
            name, email, mobile, department, designation, year, branch, bio
        });
        if (!updated) return res.status(404).json({ error: 'User not found.' });
        await Promise.all([redis.bumpUserCache(updated.id), redis.bumpGlobalCache()]);
        broadcastUserDelta(updated);
        return res.json({ user: updated });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to update user.' });
    }
});

// ============================================================
//  CERTIFICATE / ACTIVITY ROUTES (Strict Per-User Ownership & RBAC)
// ============================================================
app.get('/certificates', requireAuth, async (req, res) => {
    try {
        const isAdmin = req.user.role === 'ADMIN';
        const { studentId, ownerRole, category } = req.query;
        const effectiveStudentId = isAdmin ? (studentId ? String(studentId) : '') : req.user.sub;
        const effectiveRole = isAdmin && ownerRole ? String(ownerRole).toUpperCase() : '';
        const effectiveCategory = category ? String(category) : '';

        const cacheKey = await redis.buildVersionedCacheKey('certs', {
            userId: isAdmin ? '' : req.user.sub,
            extra: `${effectiveStudentId}|${effectiveRole}|${effectiveCategory}`
        });
        const cached = await redis.cacheGetJson(cacheKey);
        if (cached) return res.json(cached);

        const rawCertificates = await db.getCertificates({
            studentId: effectiveStudentId || undefined,
            ownerRole: effectiveRole || undefined,
            categorySlug: effectiveCategory || undefined
        });
        const certificates = await b2.signCertificateList(rawCertificates);
        const payload = { certificates };
        await redis.cacheSetJson(cacheKey, payload, redis.CACHE_TTL_SECONDS);
        return res.json(payload);
    } catch (err) {
        return res.status(500).json({ error: 'Failed to load certificates.' });
    }
});

app.post('/certificates', requireAuth, async (req, res) => {
    try {
        const body = req.body || {};
        if (!body.title || !body.category || !body.type || !body.fromDate || !body.toDate) {
            return res.status(400).json({ error: 'Missing required fields (title, category, type, fromDate, toDate).' });
        }

        const isAdmin = req.user.role === 'ADMIN';
        const targetUserId = isAdmin && body.studentId ? body.studentId : req.user.sub;

        const targetUser = await db.getUserById(targetUserId);
        if (!targetUser) {
            return res.status(404).json({ error: 'User account not found.' });
        }
        if (targetUser.role === 'ADMIN') {
            return res.status(400).json({ error: 'Certificates/activities must belong to a Student or Faculty user.' });
        }

        const ownerRole = targetUser.role === 'FACULTY' ? 'FACULTY' : 'STUDENT';
        const userFolder = targetUser.facultyId || targetUser.rollNumber || targetUser.id;
        validateUserAttachmentsOwnership(body.attachments, ownerRole, userFolder, isAdmin);

        const categorySlug = db.slugifyCategory(body.categorySlug || body.type || body.category);

        const validClientId =
            typeof body.id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(body.id)
                ? body.id
                : crypto.randomUUID();

        const createdRaw = await db.createCertificateWithAttachments(
            {
                id: validClientId,
                studentId: targetUserId,
                ownerRole,
                title: String(body.title).trim().slice(0, 500),
                organizer: String(body.organizer || '').slice(0, 255),
                category: String(body.category).slice(0, 255),
                categorySlug,
                type: String(body.type).slice(0, 255),
                achievementLevel: String(body.achievementLevel || '').slice(0, 255),
                referenceLink: db.sanitizeHttpUrl(body.referenceLink),
                academicYear: String(body.academicYear || '').slice(0, 32),
                fromDate: body.fromDate,
                toDate: body.toDate,
                description: String(body.description || ''),
                extraFields: body.extraFields || null,
                uploadDate: body.uploadDate || new Date().toISOString(),
                verified: isAdmin ? Boolean(body.verified) : false
            },
            Array.isArray(body.attachments) ? body.attachments : []
        );
        const created = await b2.signCertificateAttachments(createdRaw);
        await Promise.all([redis.bumpUserCache(targetUserId), redis.bumpGlobalCache()]);

        await broadcastCertDelta(createdRaw);
        return res.status(201).json({ certificate: created });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'A record with this ID already exists.' });
        }
        console.error('  ❌ Create certificate error:', err.message);
        return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to create record.' });
    }
});

app.patch('/certificates/:id', requireAuth, async (req, res) => {
    try {
        const existing = await db.getCertificateById(req.params.id);
        if (!existing) return res.status(404).json({ error: 'Record not found.' });

        const isAdmin = req.user.role === 'ADMIN';
        if (!isAdmin && existing.studentId !== req.user.sub) {
            return res.status(403).json({ error: 'You can only edit your own records.' });
        }

        const body = req.body || {};
        if (Array.isArray(body.attachments)) {
            const owner = await db.getUserById(existing.studentId);
            const ownerRole = existing.ownerRole === 'FACULTY' ? 'FACULTY' : 'STUDENT';
            const userFolder = owner?.facultyId || owner?.rollNumber || existing.studentId;
            validateUserAttachmentsOwnership(body.attachments, ownerRole, userFolder, isAdmin);
        }

        const updates = {
            title: body.title !== undefined ? String(body.title).trim().slice(0, 500) : undefined,
            organizer: body.organizer,
            category: body.category,
            categorySlug: body.categorySlug || (body.type || body.category ? db.slugifyCategory(body.type || body.category) : undefined),
            type: body.type,
            achievementLevel: body.achievementLevel,
            referenceLink: body.referenceLink !== undefined ? db.sanitizeHttpUrl(body.referenceLink) : undefined,
            academicYear: body.academicYear,
            fromDate: body.fromDate,
            toDate: body.toDate,
            description: body.description,
            extraFields: body.extraFields,
            verified: isAdmin ? body.verified : existing.verified
        };

        const updatedRaw = await db.updateCertificateWithAttachments(
            req.params.id,
            updates,
            Array.isArray(body.attachments) ? body.attachments : undefined
        );
        if (updatedRaw?._removedKeys?.length && b2.isB2Configured()) {
            for (const staleKey of updatedRaw._removedKeys) {
                b2.deleteB2Object(staleKey).catch((e) => {
                    console.warn('  ⚠️ Could not delete replaced B2 object:', staleKey, e.message);
                });
            }
            delete updatedRaw._removedKeys;
        }
        const updated = await b2.signCertificateAttachments(updatedRaw);
        await Promise.all([redis.bumpUserCache(existing.studentId), redis.bumpGlobalCache()]);
        await broadcastCertDelta(updatedRaw);
        return res.json({ certificate: updated });
    } catch (err) {
        console.error('  ❌ Update certificate error:', err.message);
        return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to update record.' });
    }
});

app.patch('/certificates/:id/verify', requireAuth, requireAdmin, async (req, res) => {
    try {
        const { verified } = req.body || {};
        if (typeof verified !== 'boolean') {
            return res.status(400).json({ error: '`verified` boolean is required.' });
        }
        const updatedRaw = await db.verifyCertificate(req.params.id, verified, req.user.sub);
        if (!updatedRaw) return res.status(404).json({ error: 'Record not found.' });
        const updated = await b2.signCertificateAttachments(updatedRaw);
        await Promise.all([redis.bumpUserCache(updatedRaw.studentId), redis.bumpGlobalCache()]);
        await broadcastCertDelta(updatedRaw);
        return res.json({ certificate: updated });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to verify record.' });
    }
});

app.delete('/certificates/:id', requireAuth, async (req, res) => {
    try {
        const existing = await db.getCertificateById(req.params.id);
        if (!existing) return res.status(404).json({ error: 'Record not found.' });

        const isAdmin = req.user.role === 'ADMIN';
        if (!isAdmin && existing.studentId !== req.user.sub) {
            return res.status(403).json({ error: 'You can only delete your own records.' });
        }

        const deleted = await db.softDeleteCertificate(req.params.id);
        if (deleted?.objectKeys?.length && b2.isB2Configured()) {
            for (const key of deleted.objectKeys) {
                b2.deleteB2Object(key).catch((e) => {
                    console.warn('  ⚠️ Could not delete B2 object:', key, e.message);
                });
            }
        }
        await Promise.all([redis.bumpUserCache(existing.studentId), redis.bumpGlobalCache()]);
        broadcastCertDeleted(req.params.id, existing.studentId);
        return res.json({ deleted: true, id: req.params.id });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to delete record.' });
    }
});

// ============================================================
//  BACKBLAZE B2 PRESIGNED UPLOAD + FALLBACK UPLOAD (Tree: role/category/user)
// ============================================================
app.post('/uploads/presign', requireAuth, async (req, res) => {
    try {
        const { contentType, size, fileName, category } = req.body || {};
        if (!b2.isB2Configured()) {
            b2.validateUploadMeta(contentType, size, fileName);
            return res.json({ mode: 'proxy', uploadUrl: '/upload' });
        }

        const ownerRole = req.user.role === 'FACULTY' ? 'FACULTY' : 'STUDENT';
        const userFolder = req.user.facultyId || req.user.rollNumber || req.user.sub;

        const presigned = await b2.createPresignedUpload({
            ownerRole,
            category: category || 'general',
            userFolder,
            userId: req.user.sub,
            contentType,
            sizeBytes: size,
            originalName: fileName
        });
        return res.json(presigned);
    } catch (err) {
        return res.status(err.statusCode || 400).json({ error: err.message || 'Could not create upload URL.' });
    }
});

// Disk-spooled multer storage (prevents 25MB RAM spikes on t3.small during upload bursts)
const uploadStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, UPLOAD_TMP_DIR);
    },
    filename: (req, file, cb) => {
        const safeExt = path.extname(file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10) || '.bin';
        cb(null, `${Date.now()}-${crypto.randomUUID()}${safeExt}`);
    }
});

const upload = multer({
    storage: uploadStorage,
    limits: { fileSize: b2.MAX_UPLOAD_BYTES }
});

app.post('/upload', requireAuth, upload.single('file'), async (req, res) => {
    const tempFilePath = req.file?.path;
    try {
        if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });
        b2.validateUploadMeta(req.file.mimetype, req.file.size, req.file.originalname);
        const category = req.body?.category || req.query?.category || 'general';
        const ownerRole = req.user.role === 'FACULTY' ? 'FACULTY' : 'STUDENT';
        const userFolder = req.user.facultyId || req.user.rollNumber || req.user.sub;

        const jobPayload = {
            tempFilePath,
            originalName: req.file.originalname,
            contentType: req.file.mimetype,
            sizeBytes: req.file.size,
            ownerRole,
            category,
            userFolder,
            userId: req.user.sub
        };

        // Route proxy uploads through BullMQ worker when Redis is active so EC2 handles uploads smoothly
        if (process.env.REDIS_URL && redis.isRedisReady()) {
            const queuedResult = await uploadQueue.enqueueUploadJob(jobPayload);
            console.log(`  ☁️ Processed via BullMQ worker: ${queuedResult.key || queuedResult.id}`);
            return res.json(queuedResult);
        }

        // Direct streamed fallback when Redis/Worker is not configured (e.g., local dev/tests)
        const directResult = await uploadQueue.processUploadToStorage(jobPayload);
        await uploadQueue.safeUnlink(tempFilePath);
        if (directResult.key) {
            console.log(`  ☁️ Uploaded to B2 (direct stream fallback): ${directResult.key}`);
        }
        return res.json(directResult);
    } catch (err) {
        await uploadQueue.safeUnlink(tempFilePath);
        console.error('  ❌ Upload error:', err.message);
        return res.status(err.statusCode || 400).json({ error: err.message || 'Upload failed.' });
    }
});

// ============================================================
//  ADMIN BULK ZIP DOWNLOAD, BULK IMPORT & REGISTRY MANAGEMENT
// ============================================================
app.get('/admin/bulk-download', requireAuth, cloudflareAccess.requireCloudflareAccess, requireAdmin, async (req, res) => {
    try {
        const roleParam = req.query.role ? String(req.query.role).toUpperCase() : 'ALL';
        const ownerRole = roleParam === 'STUDENT' || roleParam === 'FACULTY' ? roleParam : undefined;
        const sector = req.query.sector ? String(req.query.sector) : undefined;
        const categorySlug = req.query.category ? String(req.query.category) : undefined;
        const year = req.query.year ? String(req.query.year) : undefined;
        const branch = req.query.branch ? String(req.query.branch) : undefined;
        const search = req.query.search ? String(req.query.search) : undefined;
        const userId = req.query.userId ? String(req.query.userId) : undefined;
        const verifiedParam = req.query.verified;
        const verified = verifiedParam === 'true' ? true : verifiedParam === 'false' ? false : undefined;
        const fromDate = req.query.fromDate ? String(req.query.fromDate) : undefined;
        const toDate = req.query.toDate ? String(req.query.toDate) : undefined;

        const rows = await db.queryAttachmentsForBulkDownload({
            ownerRole,
            sector,
            categorySlug,
            year,
            branch,
            search,
            userId,
            verified,
            fromDate,
            toDate
        });
        if (rows.length === 0) {
            return res.status(404).json({ error: 'No matching attachments found for the selected filter.' });
        }
        if (rows.length > MAX_BULK_FILES) {
            return res.status(400).json({
                error: `Too many files (${rows.length}) for a single archive. Filter by Role, Category, or Student (max ${MAX_BULK_FILES} files).`
            });
        }

        const zipLabel = [
            ownerRole ? ownerRole.toLowerCase() : 'all',
            categorySlug && categorySlug !== 'all' ? db.slugifyCategory(categorySlug) : 'all-categories'
        ].join('-');

        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="c-web-${zipLabel}.zip"`);

        const archive = archiver('zip', { zlib: { level: 6 } });
        archive.on('error', (err) => {
            console.error('  ❌ ZIP archive error:', err.message);
            if (!res.headersSent) res.status(500).end();
            else res.end();
        });
        archive.pipe(res);

        for (const row of rows) {
            const roleDir = row.owner_role === 'FACULTY' ? 'faculty' : 'student';
            const catDir = row.category_slug || 'general';
            const ownerCode = b2.slugifySegment(row.faculty_id || row.roll_number, 'user');
            const ownerName = b2.slugifySegment(row.owner_name, 'member');
            const ext = path.extname(row.object_key || row.file_name || row.url || '') || '.bin';
            const safeTitle = b2.slugifySegment(row.certificate_title, 'record').slice(0, 40);
            const zipEntryPath = `${roleDir}/${catDir}/${ownerCode}_${ownerName}/${safeTitle}_${row.attachment_id}${ext}`;

            try {
                if (row.object_key && b2.isB2Configured()) {
                    const stream = await b2.getB2ObjectStream(row.object_key);
                    if (stream) {
                        archive.append(stream, { name: zipEntryPath });
                    }
                } else if (row.url && row.url.startsWith('/uploads/')) {
                    const localPath = path.join(path.resolve(UPLOAD_DIR), path.basename(row.url));
                    if (fs.existsSync(localPath)) {
                        archive.file(localPath, { name: zipEntryPath });
                    }
                }
            } catch (fileErr) {
                console.warn(`  ⚠️ Skipping missing object ${row.object_key || row.url}:`, fileErr.message);
            }
        }

        await archive.finalize();
    } catch (err) {
        console.error('  ❌ Bulk download error:', err.message);
        if (!res.headersSent) res.status(500).json({ error: 'Bulk download failed.' });
    }
});

app.post('/admin/bulk-import', requireAuth, cloudflareAccess.requireCloudflareAccess, requireAdmin, async (req, res) => {
    try {
        const { users = [], certificates = [] } = req.body || {};
        const importedUsers = [];
        const importedCerts = [];
        const knownUserIds = new Set();

        for (const u of users) {
            if (!u?.id || (!u?.rollNumber && !u?.facultyId)) continue;
            const role = u.role === 'FACULTY' ? 'FACULTY' : 'STUDENT';
            const savedUser = await db.createUser({
                id: u.id,
                name: u.name || (role === 'FACULTY' ? 'Faculty' : 'Student'),
                email: u.email || `${(u.facultyId || u.rollNumber).toLowerCase()}@college.edu`,
                rollNumber: (u.rollNumber || u.facultyId).toUpperCase(),
                facultyId: role === 'FACULTY' ? (u.facultyId || u.rollNumber).toUpperCase() : null,
                role,
                department: u.department || 'General',
                designation: u.designation || '',
                year: role === 'FACULTY' ? 'N/A' : (u.year || '1st'),
                branch: u.branch || '',
                mobile: u.mobile || ''
            });
            importedUsers.push(savedUser);
            knownUserIds.add(savedUser.id);
            broadcastUserDelta(savedUser);
        }

        for (const c of certificates) {
            if (!c?.id || !c?.studentId || !c?.title) continue;
            let owner = await db.getUserById(c.studentId);
            if (!owner && !knownUserIds.has(c.studentId)) continue;
            const ownerRole = owner?.role === 'FACULTY' || c.ownerRole === 'FACULTY' ? 'FACULTY' : 'STUDENT';
            const savedRaw = await db.createCertificateWithAttachments(
                { ...c, ownerRole, verified: true },
                Array.isArray(c.attachments) ? c.attachments : []
            );
            const savedCert = await b2.signCertificateAttachments(savedRaw);
            importedCerts.push(savedCert);
            await broadcastCertDelta(savedRaw);
        }

        await redis.bumpGlobalCache();
        return res.json({ users: importedUsers, certificates: importedCerts });
    } catch (err) {
        console.error('  ❌ Bulk import error:', err.message);
        return res.status(500).json({ error: 'Bulk import failed.' });
    }
});

app.post('/admin/accounts/import', requireAuth, cloudflareAccess.requireCloudflareAccess, requireAdmin, async (req, res) => {
    try {
        const { accounts } = req.body || {};
        if (!Array.isArray(accounts) || accounts.length === 0) {
            return res.status(400).json({ error: 'accounts array is required.' });
        }
        let upserted = 0;
        for (const acc of accounts) {
            if (acc.facultyId && acc.name) {
                await db.upsertValidFacultyAccount({
                    facultyId: acc.facultyId.trim().toUpperCase(),
                    name: acc.name.trim(),
                    email: acc.email ? acc.email.trim().toLowerCase() : null,
                    department: acc.department || '',
                    designation: acc.designation || '',
                    secretHash: acc.password ? hashSecret(String(acc.password)) : ''
                });
                upserted++;
            } else if (acc.rollNumber && acc.aaparId) {
                await db.upsertValidStudentAccount({
                    rollNumber: acc.rollNumber.trim().toUpperCase(),
                    email: acc.email ? acc.email.trim().toLowerCase() : null,
                    secretHash: hashSecret(acc.aaparId),
                    name: acc.name || '',
                    department: acc.department || ''
                });
                upserted++;
            }
        }
        return res.json({ upserted });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to import accounts.' });
    }
});

app.use((req, res) => {
    return res.status(404).json({ error: 'Endpoint not found.' });
});

// --- GLOBAL ERROR HANDLER ---
app.use((err, req, res, next) => {
    if (err.type === 'request.aborted' || err.code === 'ECONNABORTED') return;
    console.error('  ❌ Server Error:', err.message);
    if (!res.headersSent) {
        res.status(err.statusCode || 500).json({ error: err.message || 'Internal server error' });
    }
});

// ============================================================
//  START SERVER & GRACEFUL SHUTDOWN
// ============================================================
async function startServer() {
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
        throw new Error('JWT_SECRET must be configured (minimum 16 characters).');
    }
    if (redis.isRedisConfigured()) {
        redis.getCacheClient();
    }
    await runSeed();

    server.listen(PORT, '0.0.0.0', () => {
        console.log(`
  ╔══════════════════════════════════════════════════╗
  ║          🚀  C-web Backend + WebSocket          ║
  ╠══════════════════════════════════════════════════╣
  ║  Port    : ${String(PORT).padEnd(37)}║
  ║  DB      : MySQL 8                              ║
  ║  Redis   : ${(redis.isRedisConfigured() ? 'Configured (Cache + BullMQ)' : 'Disabled (Direct Fallback)').padEnd(37)}║
  ║  Storage : ${(b2.isB2Configured() ? 'Backblaze B2 (Tree)' : 'Local Disk Fallback').padEnd(37)}║
  ║  Google  : ${(firebaseAuth.isFirebaseAuthConfigured() ? 'Firebase Auth' : 'Unconfigured').padEnd(37)}║
  ║  Reset   : ${(gmail.isGmailApiConfigured() ? 'Google Gmail API' : 'Unconfigured').padEnd(37)}║
  ║  CF Zero : ${(cloudflareAccess.isCloudflareAccessEnabled() ? 'Access Enforced' : 'Disabled').padEnd(37)}║
  ║  Public  : ${(PUBLIC_URL || 'Auto-detected from request').padEnd(37)}║
  ║  Admin   : ${(ADMIN_URL || 'Disabled').padEnd(37)}║
  ╚══════════════════════════════════════════════════╝
`);
    });
}

const gracefulShutdown = async (signal) => {
    console.log(`\n  🛑 ${signal} received. Closing server, queues, Redis, and MySQL pool...`);
    server.close(async () => {
        try { await uploadQueue.closeUploadQueue(); } catch (_) {}
        try { await redis.closeRedis(); } catch (_) {}
        try { await db.pool.end(); } catch (_) {}
        process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
};

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

if (require.main === module) {
    startServer().catch((err) => {
        console.error('  ❌ Failed to start server:', err);
        process.exit(1);
    });
}

module.exports = { app, server, startServer };
