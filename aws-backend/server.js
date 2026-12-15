// ============================================================
//  C-web Backend Server — MySQL 8 + Backblaze B2 + Brevo OTP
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
    requireAuth,
    requireAdmin,
    socketAuthMiddleware
} = require('./src/auth');
const b2 = require('./src/b2');
const firebaseAuth = require('./src/firebaseAuth');
const gmail = require('./src/gmail');
const { runSeed } = require('./src/seed');

// ============================================================
//  CONFIGURATION
// ============================================================
const PORT = Number(process.env.PORT) || 3000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const OTP_COOLDOWN_SECONDS = Number(process.env.OTP_COOLDOWN_SECONDS) || 60;
const OTP_TTL_SECONDS = Number(process.env.OTP_TTL_SECONDS) || 300;

function getPublicBase(req) {
    if (PUBLIC_URL) return PUBLIC_URL;
    if (req && req.get && req.get('host')) {
        return `${req.protocol}://${req.get('host')}`;
    }
    return '';
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function normalizeName(str) {
    return String(str || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function parseCorsOrigin() {
    if (CORS_ORIGIN === '*') return '*';
    return CORS_ORIGIN.split(',').map(s => s.trim()).filter(Boolean);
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

// Local fallback static uploads (used only when Backblaze B2 is not configured)
if (!fs.existsSync(path.resolve(UPLOAD_DIR))) {
    fs.mkdirSync(path.resolve(UPLOAD_DIR), { recursive: true });
}
app.use('/uploads', express.static(path.resolve(UPLOAD_DIR), {
    setHeaders: (res) => {
        res.set('Access-Control-Allow-Origin', '*');
        res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    }
}));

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
        const [users, rawCertificates] = await Promise.all([
            db.getUsersForRequester(user),
            db.getCertificates()
        ]);
        const certificates = await b2.signCertificateList(rawCertificates);
        socket.emit('sync_state', { users, certificates });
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
    const sanitized = {
        id: fullUser.id,
        name: fullUser.name,
        email: '',
        emailVerified: Boolean(fullUser.emailVerified),
        rollNumber: fullUser.rollNumber,
        facultyId: fullUser.facultyId || undefined,
        role: fullUser.role,
        department: fullUser.department || '',
        designation: fullUser.designation || '',
        year: fullUser.year || 'N/A',
        branch: fullUser.branch || ''
    };
    io.to('role:ADMIN').emit('db_delta', { users: [fullUser], certificates: [] });
    io.to(`user:${fullUser.id}`).emit('db_delta', { users: [fullUser], certificates: [] });
    io.to('role:STUDENT').except(`user:${fullUser.id}`).emit('db_delta', { users: [sanitized], certificates: [] });
    io.to('role:FACULTY').except(`user:${fullUser.id}`).emit('db_delta', { users: [sanitized], certificates: [] });
}

async function broadcastCertDelta(cert) {
    try {
        const signed = await b2.signCertificateAttachments(cert);
        io.emit('db_delta', { users: [], certificates: [signed] });
    } catch (_) {
        io.emit('db_delta', { users: [], certificates: [cert] });
    }
}

function broadcastCertDeleted(certId) {
    io.emit('cert_deleted', { id: certId });
}

// ============================================================
//  PRIVATE BACKBLAZE B2 MEDIA REDIRECT ROUTE
// ============================================================
app.get('/b2/*', async (req, res) => {
    try {
        const key = req.params[0];
        if (!key || !b2.isB2Configured()) {
            return res.status(404).json({ error: 'Media not found.' });
        }
        const active = await db.findActiveAttachmentByKey(key);
        if (!active) {
            return res.status(404).json({ error: 'Media not found or deleted.' });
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
//  PUBLIC ROUTES (/health, /, /verify/:id)
// ============================================================
app.get('/health', async (req, res) => {
    try {
        await db.pool.execute('SELECT 1');
        const cfg = b2.getB2Config();
        return res.status(200).json({
            status: 'ok',
            db: 'mysql',
            storage: b2.isB2Configured()
                ? (cfg.publicUrl ? 'backblaze-b2-public' : 'backblaze-b2-private')
                : 'local-disk',
            firebaseAuth: firebaseAuth.isFirebaseAuthConfigured() ? 'configured' : 'unconfigured',
            gmailResetOtp: gmail.isGmailApiConfigured() ? 'gmail-api' : 'unconfigured',
            uptime: Math.floor(process.uptime()),
            clients: connectedClients,
            timestamp: new Date().toISOString()
        });
    } catch (err) {
        return res.status(503).json({
            status: 'error',
            error: 'Database unreachable'
        });
    }
});

app.get('/', (req, res) => {
    const publicBase = getPublicBase(req) || `http://localhost:${PORT}`;
    const cfg = b2.getB2Config();
    const storageMode = b2.isB2Configured()
        ? (cfg.publicUrl ? 'Backblaze B2 (Public)' : 'Backblaze B2 (Private)')
        : 'Local Disk Fallback';
    res.send(`
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>C-web Backend | Active</title>
            <script src="https://cdn.tailwindcss.com"></script>
        </head>
        <body class="bg-indigo-50 flex items-center justify-center min-h-screen p-4">
            <div class="bg-white rounded-3xl shadow-2xl p-10 max-w-lg w-full text-center border border-indigo-100">
                <div class="w-20 h-20 bg-indigo-600 rounded-2xl flex items-center justify-center text-white text-4xl font-extrabold mx-auto mb-6 shadow-lg rotate-3">C</div>
                <h1 class="text-3xl font-black text-slate-800 mb-2">C-<span class="text-indigo-600">web</span></h1>
                <p class="text-indigo-600 font-bold mb-8 tracking-widest uppercase text-xs">API Status: Online (AWS)</p>
                <div class="space-y-4 mb-8">
                    <div class="p-4 bg-slate-50 rounded-2xl border border-slate-100 text-left">
                        <p class="text-xs font-bold text-slate-400 uppercase tracking-tighter mb-1">Public Endpoint</p>
                        <p class="font-mono text-sm text-slate-600 truncate">${escapeHtml(publicBase)}</p>
                    </div>
                    <div class="p-4 bg-emerald-50 rounded-2xl border border-emerald-100 text-left">
                        <p class="text-xs font-bold text-emerald-400 uppercase tracking-tighter mb-1">WebSocket Status</p>
                        <p class="font-mono text-sm text-emerald-700">${connectedClients} authenticated clients connected</p>
                    </div>
                    <div class="p-4 bg-blue-50 rounded-2xl border border-blue-100 text-left">
                        <p class="text-xs font-bold text-blue-400 uppercase tracking-tighter mb-1">Infrastructure</p>
                        <p class="font-mono text-sm text-blue-700">MySQL 8 • ${escapeHtml(storageMode)} • Firebase + Gmail API • JWT</p>
                    </div>
                </div>
                <div class="pt-6 border-t border-slate-100 flex justify-center gap-4">
                    <span class="flex items-center gap-2 text-xs font-bold text-emerald-600 bg-emerald-50 px-3 py-1.5 rounded-full">
                        <span class="w-2 h-2 bg-emerald-500 rounded-full animate-pulse"></span>
                        WEBSOCKET ACTIVE
                    </span>
                    <span class="flex items-center gap-2 text-xs font-bold text-indigo-600 bg-indigo-50 px-3 py-1.5 rounded-full">
                        AWS READY
                    </span>
                </div>
            </div>
        </body>
        </html>
    `);
});

app.get('/verify/:id', async (req, res) => {
    try {
        const rawCert = await db.getCertificateById(req.params.id);
        const cert = await b2.signCertificateAttachments(rawCert);
        if (!cert) {
            return res.status(404).send(`
                <!DOCTYPE html>
                <html lang="en">
                <head>
                    <meta charset="UTF-8">
                    <meta name="viewport" content="width=device-width, initial-scale=1.0">
                    <title>Record Not Found | C-web</title>
                    <script src="https://cdn.tailwindcss.com"></script>
                </head>
                <body class="bg-slate-100 min-h-screen flex items-center justify-center p-4">
                    <div class="bg-white p-10 rounded-3xl shadow-2xl border border-slate-200 text-center max-w-md w-full">
                        <h1 class="text-2xl font-bold text-slate-800 mb-3">Record Not Found</h1>
                        <p class="text-slate-500">The record ID does not exist or has been removed.</p>
                    </div>
                </body>
                </html>
            `);
        }

        const owner = (await db.getUserById(cert.studentId)) || {
            name: 'Unknown User',
            rollNumber: 'N/A',
            department: '',
            year: ''
        };

        const fromDate = new Date(cert.fromDate);
        const toDate = new Date(cert.toDate);
        const fromStr = fromDate.toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' });
        const toStr = toDate.toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' });
        const dateDisplay = cert.fromDate === cert.toDate ? fromStr : `${fromStr} — ${toStr}`;

        const publicBase = getPublicBase(req);
        const resolveUrl = (url) => {
            if (!url) return '';
            if (url.startsWith('http://') || url.startsWith('https://')) return url;
            if (url.startsWith('/uploads/') || url.startsWith('/b2/')) return `${publicBase}${url}`;
            return '';
        };

        const validAttachments = (cert.attachments || []).filter(a => resolveUrl(a.url));
        const mediaHtml = validAttachments.length > 0
            ? `<div class="mt-8 pt-6 border-t border-slate-100">
                <h3 class="text-xs font-bold uppercase tracking-wider text-slate-400 mb-4">Attached Evidence (${validAttachments.length})</h3>
                <div class="space-y-4">
                    ${validAttachments.map((att, idx) => {
                        const src = escapeHtml(resolveUrl(att.url));
                        if (att.type === 'video') {
                            return `<div class="rounded-2xl overflow-hidden border border-slate-200 bg-black shadow-sm">
                                <video controls class="w-full max-h-[500px]" preload="metadata"><source src="${src}" /></video>
                            </div>`;
                        }
                        if (att.type === 'document') {
                            return `<div class="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex items-center justify-between">
                                <span class="text-sm font-semibold text-slate-700">${escapeHtml(att.fileName || `Document ${idx + 1}`)}</span>
                                <a href="${src}" target="_blank" rel="noreferrer" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold">Open Document</a>
                            </div>`;
                        }
                        return `<div class="rounded-2xl overflow-hidden border border-slate-200 bg-slate-50 shadow-sm">
                            <img src="${src}" alt="Evidence ${idx + 1}" class="w-full h-auto object-contain max-h-[600px] mx-auto" />
                        </div>`;
                    }).join('')}
                </div>
               </div>`
            : '';

        const verifiedBadge = cert.verified
            ? `<div class="inline-flex items-center gap-2 bg-emerald-50 text-emerald-700 border border-emerald-200 px-4 py-1.5 rounded-full text-sm font-bold">Verified Record</div>`
            : `<div class="inline-flex items-center gap-2 bg-amber-50 text-amber-700 border border-amber-200 px-4 py-1.5 rounded-full text-sm font-bold">Pending Verification</div>`;

        return res.send(`
            <!DOCTYPE html>
            <html lang="en">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>${escapeHtml(cert.title)} — ${escapeHtml(owner.name)} | C-web</title>
                <script src="https://cdn.tailwindcss.com"></script>
            </head>
            <body class="bg-gradient-to-br from-slate-50 via-white to-indigo-50/30 min-h-screen">
                <div class="max-w-3xl mx-auto px-4 py-8 md:py-12">
                    <div class="flex items-center justify-between mb-8">
                        <div class="flex items-center gap-2.5">
                            <div class="w-9 h-9 bg-gradient-to-br from-indigo-600 to-purple-600 rounded-xl flex items-center justify-center text-white font-black text-sm shadow-lg rotate-3">C</div>
                            <span class="font-black text-xl tracking-tight text-slate-900">C-<span class="text-indigo-600">web</span></span>
                        </div>
                        ${verifiedBadge}
                    </div>
                    <div class="bg-white rounded-3xl shadow-xl overflow-hidden border border-slate-200/80 p-6 md:p-10">
                        <div class="flex flex-wrap items-center gap-2 mb-3">
                            <span class="text-xs font-bold uppercase tracking-wider bg-slate-900 text-white px-3 py-1 rounded-full">${escapeHtml(cert.ownerRole || 'STUDENT')}</span>
                            <span class="text-xs font-bold uppercase tracking-wider bg-indigo-50 text-indigo-600 px-3 py-1 rounded-full">${escapeHtml(cert.category)}</span>
                            <span class="text-xs font-bold uppercase tracking-wider bg-slate-100 text-slate-600 px-3 py-1 rounded-full">${escapeHtml(cert.type)}</span>
                            ${cert.achievementLevel ? `<span class="text-xs font-bold uppercase tracking-wider bg-amber-50 text-amber-700 px-3 py-1 rounded-full">${escapeHtml(cert.achievementLevel)}</span>` : ''}
                        </div>
                        <h1 class="text-2xl md:text-3xl font-extrabold text-slate-900 mb-6">${escapeHtml(cert.title)}</h1>
                        <div class="bg-slate-50 rounded-2xl p-5 border border-slate-100 mb-6">
                            <p class="font-bold text-slate-900 text-lg">${escapeHtml(owner.name)}</p>
                            <p class="text-sm text-slate-500 font-mono">${escapeHtml(owner.facultyId || owner.rollNumber)}${owner.department ? ` • ${escapeHtml(owner.department)}` : ''}</p>
                        </div>
                        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6 text-sm">
                            <div class="p-4 rounded-xl bg-slate-50 border border-slate-100">
                                <span class="text-xs font-bold uppercase text-slate-400">Organizer / Venue</span>
                                <p class="font-semibold text-slate-800 mt-1">${escapeHtml(cert.organizer || '—')}</p>
                            </div>
                            <div class="p-4 rounded-xl bg-slate-50 border border-slate-100">
                                <span class="text-xs font-bold uppercase text-slate-400">Date</span>
                                <p class="font-semibold text-slate-800 mt-1">${escapeHtml(dateDisplay)}</p>
                            </div>
                        </div>
                        ${cert.description ? `<p class="text-slate-600 text-sm leading-relaxed mb-4">${escapeHtml(cert.description)}</p>` : ''}
                        ${mediaHtml}
                        <div class="mt-8 pt-6 border-t border-slate-100 flex flex-wrap items-center justify-between text-xs text-slate-400">
                            <span>Verified on C-web</span>
                            <span class="font-mono">ID: ${escapeHtml(cert.id)}</span>
                        </div>
                    </div>
                </div>
            </body>
            </html>
        `);
    } catch (err) {
        console.error('  ❌ Verify page error:', err.message);
        return res.status(500).send('Internal server error');
    }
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
            const adminAccount = await db.findValidAdmin(cleanId.toLowerCase());
            if (!adminAccount) {
                return res.status(404).json({ error: 'Admin account not found.' });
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

            if (!rawUser) {
                return res.status(404).json({
                    error: 'No registered account found. Complete first-time Sign Up first.'
                });
            }
            if (!rawUser.email_verified || !gmail.isValidEmail(rawUser.email)) {
                return res.status(400).json({
                    error: 'No verified Gmail linked to this account. Sign in with Google first or contact Admin.'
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
            }
        } else if (challenge.account_type === 'FACULTY') {
            const facUser = await db.getUserRawByFacultyId(challenge.account_key);
            if (facUser) {
                await db.setUserPasswordAndGoogle(facUser.id, { passwordHash: newHash });
            }
        } else {
            const stuUser = await db.getUserRawByRoll(challenge.account_key);
            if (stuUser) {
                await db.setUserPasswordAndGoogle(stuUser.id, { passwordHash: newHash });
            }
        }

        return res.json({
            reset: true,
            message: 'Password reset successful. Please sign in with your new password.'
        });
    } catch (err) {
        console.error('  ❌ Password reset verify error:', err.message);
        return res.status(500).json({ error: 'Failed to reset password.' });
    }
});

// Admin Login (Email + Password)
app.post('/auth/login', authLimiter, async (req, res) => {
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
        const [users, rawCertificates] = await Promise.all([
            db.getUsersForRequester(req.user),
            db.getCertificates()
        ]);
        const certificates = await b2.signCertificateList(rawCertificates);
        return res.json({ users, certificates });
    } catch (err) {
        console.error('  ❌ Bootstrap error:', err.message);
        return res.status(500).json({ error: 'Failed to load data.' });
    }
});

app.get('/users', requireAuth, async (req, res) => {
    try {
        const users = await db.getUsersForRequester(req.user);
        return res.json({ users });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to load users.' });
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
        const { studentId, ownerRole, category } = req.query;
        const rawCertificates = await db.getCertificates({
            studentId: studentId ? String(studentId) : undefined,
            ownerRole: ownerRole ? String(ownerRole).toUpperCase() : undefined,
            categorySlug: category ? String(category) : undefined
        });
        const certificates = await b2.signCertificateList(rawCertificates);
        return res.json({ certificates });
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
        const categorySlug = db.slugifyCategory(body.categorySlug || body.type || body.category);

        const certId = body.id && typeof body.id === 'string'
            ? body.id
            : crypto.randomBytes(6).toString('hex');

        const createdRaw = await db.createCertificateWithAttachments(
            {
                id: certId,
                studentId: targetUserId,
                ownerRole,
                title: String(body.title).trim(),
                organizer: body.organizer || '',
                category: body.category,
                categorySlug,
                type: body.type,
                achievementLevel: body.achievementLevel || '',
                referenceLink: body.referenceLink || '',
                academicYear: body.academicYear || '',
                fromDate: body.fromDate,
                toDate: body.toDate,
                description: body.description || '',
                extraFields: body.extraFields || null,
                uploadDate: body.uploadDate || new Date().toISOString(),
                verified: isAdmin ? Boolean(body.verified) : false
            },
            Array.isArray(body.attachments) ? body.attachments : []
        );
        const created = await b2.signCertificateAttachments(createdRaw);

        await broadcastCertDelta(createdRaw);
        return res.status(201).json({ certificate: created });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'A record with this ID already exists.' });
        }
        console.error('  ❌ Create certificate error:', err.message);
        return res.status(500).json({ error: 'Failed to create record.' });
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
        const updates = {
            title: body.title,
            organizer: body.organizer,
            category: body.category,
            categorySlug: body.categorySlug || (body.type || body.category ? db.slugifyCategory(body.type || body.category) : undefined),
            type: body.type,
            achievementLevel: body.achievementLevel,
            referenceLink: body.referenceLink,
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
        const updated = await b2.signCertificateAttachments(updatedRaw);
        await broadcastCertDelta(updatedRaw);
        return res.json({ certificate: updated });
    } catch (err) {
        console.error('  ❌ Update certificate error:', err.message);
        return res.status(500).json({ error: 'Failed to update record.' });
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

        await db.softDeleteCertificate(req.params.id);
        broadcastCertDeleted(req.params.id);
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

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: b2.MAX_UPLOAD_BYTES }
});

app.post('/upload', requireAuth, upload.single('file'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });
        const { ext } = b2.validateUploadMeta(req.file.mimetype, req.file.size, req.file.originalname);
        const category = req.body?.category || req.query?.category || 'general';
        const ownerRole = req.user.role === 'FACULTY' ? 'FACULTY' : 'STUDENT';
        const userFolder = req.user.facultyId || req.user.rollNumber || req.user.sub;

        if (b2.isB2Configured()) {
            const uploaded = await b2.uploadBufferToB2({
                ownerRole,
                category,
                userFolder,
                userId: req.user.sub,
                buffer: req.file.buffer,
                contentType: req.file.mimetype,
                originalName: req.file.originalname
            });
            console.log(`  ☁️ Uploaded to B2 (via proxy): ${uploaded.key}`);
            return res.json(uploaded);
        }

        const filename = `${Date.now()}-${crypto.randomUUID()}${ext}`;
        await fs.promises.writeFile(path.join(path.resolve(UPLOAD_DIR), filename), req.file.buffer);
        return res.json({
            url: `/uploads/${filename}`,
            id: filename,
            size: req.file.size
        });
    } catch (err) {
        console.error('  ❌ Upload error:', err.message);
        return res.status(err.statusCode || 400).json({ error: err.message || 'Upload failed.' });
    }
});

// ============================================================
//  ADMIN BULK ZIP DOWNLOAD, BULK IMPORT & REGISTRY MANAGEMENT
// ============================================================
app.get('/admin/bulk-download', requireAuth, requireAdmin, async (req, res) => {
    try {
        const roleParam = req.query.role ? String(req.query.role).toUpperCase() : 'ALL';
        const ownerRole = roleParam === 'STUDENT' || roleParam === 'FACULTY' ? roleParam : undefined;
        const categorySlug = req.query.category ? String(req.query.category) : undefined;
        const userId = req.query.userId ? String(req.query.userId) : undefined;
        const verifiedParam = req.query.verified;
        const verified = verifiedParam === 'true' ? true : verifiedParam === 'false' ? false : undefined;

        const rows = await db.queryAttachmentsForBulkDownload({ ownerRole, categorySlug, userId, verified });
        if (rows.length === 0) {
            return res.status(404).json({ error: 'No matching attachments found for the selected filter.' });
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

app.post('/admin/bulk-import', requireAuth, requireAdmin, async (req, res) => {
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

        return res.json({ users: importedUsers, certificates: importedCerts });
    } catch (err) {
        console.error('  ❌ Bulk import error:', err.message);
        return res.status(500).json({ error: 'Bulk import failed.' });
    }
});

app.post('/admin/accounts/import', requireAuth, requireAdmin, async (req, res) => {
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
                    secretHash: acc.password ? hashSecret(acc.password) : ''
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
    await runSeed();

    server.listen(PORT, '0.0.0.0', () => {
        console.log(`
  ╔══════════════════════════════════════════════════╗
  ║          🚀  C-web Backend + WebSocket          ║
  ╠══════════════════════════════════════════════════╣
  ║  Port    : ${String(PORT).padEnd(37)}║
  ║  DB      : MySQL 8                              ║
  ║  Storage : ${(b2.isB2Configured() ? 'Backblaze B2 (Tree)' : 'Local Disk Fallback').padEnd(37)}║
  ║  Google  : ${(firebaseAuth.isFirebaseAuthConfigured() ? 'Firebase Auth' : 'Unconfigured').padEnd(37)}║
  ║  Reset   : ${(gmail.isGmailApiConfigured() ? 'Google Gmail API' : 'Unconfigured').padEnd(37)}║
  ║  Public  : ${(PUBLIC_URL || 'Auto-detected from request').padEnd(37)}║
  ╚══════════════════════════════════════════════════╝
`);
    });
}

const gracefulShutdown = async (signal) => {
    console.log(`\n  🛑 ${signal} received. Closing server and MySQL pool...`);
    server.close(async () => {
        try {
            await db.pool.end();
        } catch (_) {}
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
