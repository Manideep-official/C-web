// ============================================================
//  C-web Backend Server — MySQL 8 + Backblaze B2 + JWT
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
const http = require('http');
const { Server: SocketIO } = require('socket.io');

const db = require('./src/db');
const {
    hashSecret,
    verifySecret,
    signToken,
    requireAuth,
    requireFaculty,
    socketAuthMiddleware
} = require('./src/auth');
const b2 = require('./src/b2');
const { runSeed } = require('./src/seed');

// ============================================================
//  CONFIGURATION
// ============================================================
const PORT = Number(process.env.PORT) || 3000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');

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

// Strict rate limit for authentication attempts
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Too many login attempts. Please try again in 15 minutes.' })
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
    if (user.role === 'FACULTY') {
        socket.join('role:FACULTY');
    } else {
        socket.join('role:STUDENT');
    }

    console.log(`  🔌 WS connected (${connectedClients} online) — ${user.rollNumber} [${user.role}]`);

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
        rollNumber: fullUser.rollNumber,
        role: fullUser.role,
        department: fullUser.department || '',
        year: fullUser.year || 'N/A',
        branch: fullUser.branch || ''
    };
    io.to('role:FACULTY').emit('db_delta', { users: [fullUser], certificates: [] });
    io.to(`user:${fullUser.id}`).emit('db_delta', { users: [fullUser], certificates: [] });
    io.to('role:STUDENT').except(`user:${fullUser.id}`).emit('db_delta', { users: [sanitized], certificates: [] });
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
                        <p class="font-mono text-sm text-blue-700">MySQL 8 • ${escapeHtml(storageMode)} • JWT Secured</p>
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
                    <title>Certificate Not Found | C-web</title>
                    <script src="https://cdn.tailwindcss.com"></script>
                </head>
                <body class="bg-slate-100 min-h-screen flex items-center justify-center p-4">
                    <div class="bg-white p-10 rounded-3xl shadow-2xl border border-slate-200 text-center max-w-md w-full">
                        <h1 class="text-2xl font-bold text-slate-800 mb-3">Certificate Not Found</h1>
                        <p class="text-slate-500">The certificate ID does not exist in our records or has been removed.</p>
                    </div>
                </body>
                </html>
            `);
        }

        const student = (await db.getUserById(cert.studentId)) || {
            name: 'Unknown Student',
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
            if (url.startsWith('/uploads/')) return `${publicBase}${url}`;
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
                <title>${escapeHtml(cert.title)} — ${escapeHtml(student.name)} | C-web</title>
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
                            <span class="text-xs font-bold uppercase tracking-wider bg-indigo-50 text-indigo-600 px-3 py-1 rounded-full">${escapeHtml(cert.category)}</span>
                            <span class="text-xs font-bold uppercase tracking-wider bg-slate-100 text-slate-600 px-3 py-1 rounded-full">${escapeHtml(cert.type)}</span>
                            ${cert.achievementLevel ? `<span class="text-xs font-bold uppercase tracking-wider bg-amber-50 text-amber-700 px-3 py-1 rounded-full">${escapeHtml(cert.achievementLevel)}</span>` : ''}
                        </div>
                        <h1 class="text-2xl md:text-3xl font-extrabold text-slate-900 mb-6">${escapeHtml(cert.title)}</h1>
                        <div class="bg-slate-50 rounded-2xl p-5 border border-slate-100 mb-6">
                            <p class="font-bold text-slate-900 text-lg">${escapeHtml(student.name)}</p>
                            <p class="text-sm text-slate-500 font-mono">${escapeHtml(student.rollNumber)}${student.department ? ` • ${escapeHtml(student.department)}` : ''}</p>
                        </div>
                        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6 text-sm">
                            <div class="p-4 rounded-xl bg-slate-50 border border-slate-100">
                                <span class="text-xs font-bold uppercase text-slate-400">Organizer</span>
                                <p class="font-semibold text-slate-800 mt-1">${escapeHtml(cert.organizer || '—')}</p>
                            </div>
                            <div class="p-4 rounded-xl bg-slate-50 border border-slate-100">
                                <span class="text-xs font-bold uppercase text-slate-400">Event Date</span>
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
//  AUTH ROUTES
// ============================================================
app.post('/auth/login', authLimiter, async (req, res) => {
    try {
        const { mode, rollNumber, password, email, profile } = req.body || {};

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
                role: 'FACULTY',
                rollNumber: 'ADMIN',
                department: 'ADMIN',
                year: 'N/A',
                mobile: ''
            });
            const token = signToken(adminUser);
            return res.json({ user: adminUser, token });
        }

        const normalizedRoll = rollNumber?.trim().toUpperCase();
        const normalizedPwd = password?.trim();
        if (!normalizedRoll || !normalizedPwd) {
            return res.status(400).json({ error: 'Roll Number and AAPAR ID are required.' });
        }

        const account = await db.findValidStudent(normalizedRoll);
        if (!account || !verifySecret(normalizedPwd, account.secret_hash)) {
            return res.status(401).json({
                error: 'Invalid Roll Number or AAPAR ID. Please check your credentials against the system registry.'
            });
        }

        let user = await db.getUserByRoll(normalizedRoll);
        if (!user) {
            user = await db.createUser({
                id: 's_' + normalizedRoll.toLowerCase().replace(/[^a-z0-9]/g, ''),
                name: profile?.name?.trim() || account.name || 'Student',
                email: profile?.email?.trim() || account.email || `${normalizedRoll.toLowerCase()}@college.edu`,
                role: 'STUDENT',
                rollNumber: normalizedRoll,
                department: account.department || 'Unknown',
                year: profile?.year || '1st',
                branch: profile?.branch || '',
                mobile: profile?.mobile || ''
            });
            broadcastUserDelta(user);
        } else if (mode === 'REGISTER' && profile) {
            user = await db.updateUserProfile(user.id, {
                name: profile.name || user.name,
                email: profile.email || user.email,
                branch: profile.branch || user.branch,
                year: profile.year || user.year,
                mobile: profile.mobile || user.mobile
            });
            broadcastUserDelta(user);
        }

        const token = signToken(user);
        return res.json({ user, token });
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
        const { name, email, mobile, department, year, branch, bio } = req.body || {};
        const updated = await db.updateUserProfile(req.user.sub, {
            name, email, mobile, department, year, branch, bio
        });
        if (!updated) return res.status(404).json({ error: 'User not found.' });
        broadcastUserDelta(updated);
        return res.json({ user: updated });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to update profile.' });
    }
});

app.patch('/users/:id', requireAuth, requireFaculty, async (req, res) => {
    try {
        const { name, email, mobile, department, year, branch, bio } = req.body || {};
        const updated = await db.updateUserProfile(req.params.id, {
            name, email, mobile, department, year, branch, bio
        });
        if (!updated) return res.status(404).json({ error: 'User not found.' });
        broadcastUserDelta(updated);
        return res.json({ user: updated });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to update user.' });
    }
});

// ============================================================
//  CERTIFICATE ROUTES (Strict Per-User Ownership & RBAC)
// ============================================================
app.get('/certificates', requireAuth, async (req, res) => {
    try {
        const { studentId } = req.query;
        const rawCertificates = await db.getCertificates({
            studentId: studentId ? String(studentId) : undefined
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
            return res.status(400).json({ error: 'Missing required certificate fields.' });
        }

        const isFaculty = req.user.role === 'FACULTY';
        const targetStudentId = isFaculty && body.studentId ? body.studentId : req.user.sub;

        const targetUser = await db.getUserById(targetStudentId);
        if (!targetUser) {
            return res.status(404).json({ error: 'Student account not found.' });
        }

        const certId = body.id && typeof body.id === 'string'
            ? body.id
            : crypto.randomBytes(6).toString('hex');

        const createdRaw = await db.createCertificateWithAttachments(
            {
                id: certId,
                studentId: targetStudentId,
                title: String(body.title).trim(),
                organizer: body.organizer || '',
                category: body.category,
                type: body.type,
                achievementLevel: body.achievementLevel || '',
                referenceLink: body.referenceLink || '',
                academicYear: body.academicYear || '',
                fromDate: body.fromDate,
                toDate: body.toDate,
                description: body.description || '',
                uploadDate: body.uploadDate || new Date().toISOString(),
                verified: isFaculty ? Boolean(body.verified) : false
            },
            Array.isArray(body.attachments) ? body.attachments : []
        );

        const created = await b2.signCertificateAttachments(createdRaw);

        await broadcastCertDelta(createdRaw);
        return res.status(201).json({ certificate: created });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'A certificate with this ID already exists.' });
        }
        console.error('  ❌ Create certificate error:', err.message);
        return res.status(500).json({ error: 'Failed to create certificate.' });
    }
});

app.patch('/certificates/:id', requireAuth, async (req, res) => {
    try {
        const existing = await db.getCertificateById(req.params.id);
        if (!existing) return res.status(404).json({ error: 'Certificate not found.' });

        const isFaculty = req.user.role === 'FACULTY';
        if (!isFaculty && existing.studentId !== req.user.sub) {
            return res.status(403).json({ error: 'You can only edit your own certificates.' });
        }

        const body = req.body || {};
        const updates = {
            title: body.title,
            organizer: body.organizer,
            category: body.category,
            type: body.type,
            achievementLevel: body.achievementLevel,
            referenceLink: body.referenceLink,
            academicYear: body.academicYear,
            fromDate: body.fromDate,
            toDate: body.toDate,
            description: body.description,
            verified: isFaculty ? body.verified : existing.verified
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
        return res.status(500).json({ error: 'Failed to update certificate.' });
    }
});

app.patch('/certificates/:id/verify', requireAuth, requireFaculty, async (req, res) => {
    try {
        const { verified } = req.body || {};
        if (typeof verified !== 'boolean') {
            return res.status(400).json({ error: '`verified` boolean is required.' });
        }
        const updatedRaw = await db.verifyCertificate(req.params.id, verified, req.user.sub);
        if (!updatedRaw) return res.status(404).json({ error: 'Certificate not found.' });
        const updated = await b2.signCertificateAttachments(updatedRaw);
        await broadcastCertDelta(updatedRaw);
        return res.json({ certificate: updated });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to verify certificate.' });
    }
});

app.delete('/certificates/:id', requireAuth, async (req, res) => {
    try {
        const existing = await db.getCertificateById(req.params.id);
        if (!existing) return res.status(404).json({ error: 'Certificate not found.' });

        const isFaculty = req.user.role === 'FACULTY';
        if (!isFaculty && existing.studentId !== req.user.sub) {
            return res.status(403).json({ error: 'You can only delete your own certificates.' });
        }

        await db.softDeleteCertificate(req.params.id);
        broadcastCertDeleted(req.params.id);
        return res.json({ deleted: true, id: req.params.id });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to delete certificate.' });
    }
});

// ============================================================
//  BACKBLAZE B2 PRESIGNED UPLOAD + FALLBACK UPLOAD
// ============================================================
app.post('/uploads/presign', requireAuth, async (req, res) => {
    try {
        const { contentType, size, fileName } = req.body || {};
        if (!b2.isB2Configured()) {
            b2.validateUploadMeta(contentType, size);
            return res.json({ mode: 'proxy', uploadUrl: '/upload' });
        }

        const presigned = await b2.createPresignedUpload({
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
        const { ext } = b2.validateUploadMeta(req.file.mimetype, req.file.size);

        if (b2.isB2Configured()) {
            const uploaded = await b2.uploadBufferToB2({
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
//  FACULTY / ADMIN BULK IMPORT & ACCOUNT SEEDING
// ============================================================
app.post('/admin/bulk-import', requireAuth, requireFaculty, async (req, res) => {
    try {
        const { users = [], certificates = [] } = req.body || {};
        const importedUsers = [];
        const importedCerts = [];
        const knownUserIds = new Set();

        for (const u of users) {
            if (!u?.id || !u?.rollNumber) continue;
            const savedUser = await db.createUser({
                id: u.id,
                name: u.name || 'Student',
                email: u.email || `${u.rollNumber.toLowerCase()}@college.edu`,
                rollNumber: u.rollNumber.toUpperCase(),
                role: 'STUDENT',
                department: u.department || 'General',
                year: u.year || '1st',
                branch: u.branch || '',
                mobile: u.mobile || ''
            });
            importedUsers.push(savedUser);
            knownUserIds.add(savedUser.id);
            broadcastUserDelta(savedUser);
        }

        for (const c of certificates) {
            if (!c?.id || !c?.studentId || !c?.title) continue;
            if (!knownUserIds.has(c.studentId)) {
                const exists = await db.getUserById(c.studentId);
                if (!exists) continue;
                knownUserIds.add(c.studentId);
            }
            const savedRaw = await db.createCertificateWithAttachments(
                { ...c, verified: true },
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

app.post('/admin/accounts/import', requireAuth, requireFaculty, async (req, res) => {
    try {
        const { accounts } = req.body || {};
        if (!Array.isArray(accounts) || accounts.length === 0) {
            return res.status(400).json({ error: 'accounts array is required.' });
        }
        let upserted = 0;
        for (const acc of accounts) {
            if (acc.rollNumber && acc.aaparId) {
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
  ║  Storage : ${(b2.isB2Configured() ? 'Backblaze B2 (Presigned)' : 'Local Disk Fallback').padEnd(37)}║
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
