const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'test-secret-key-at-least-32-characters-long';
process.env.FIREBASE_PROJECT_ID = 'c-web-test-project';

const {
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
} = require('../src/auth');
const b2 = require('../src/b2');
const gmail = require('../src/gmail');
const { verifyFirebaseIdToken } = require('../src/firebaseAuth');
const cloudflareAccess = require('../src/cloudflareAccess');
const { mapUserRow, mapCertificateRow, toMysqlDate, splitSqlStatements, slugifyCategory, sanitizeHttpUrl } = require('../src/db');

test('hashSecret, verifySecret, validateStrongPassword, and stepToken validate auth steps', () => {
    const hash = hashSecret('MyStrongPass#1');
    assert.ok(hash.includes(':'));
    assert.equal(verifySecret('MyStrongPass#1', hash), true);
    assert.equal(verifySecret('WrongPass', hash), false);

    assert.match(validateStrongPassword('Ab1!'), /at least 8 characters/);
    assert.match(validateStrongPassword('abcdef1!'), /uppercase/);
    assert.match(validateStrongPassword('ABCDEF1!'), /lowercase/);
    assert.match(validateStrongPassword('Abcdefg!'), /number/);
    assert.match(validateStrongPassword('Abcdef12'), /special symbol/);
    assert.match(validateStrongPassword('Abc def1!'), /spaces/);
    assert.equal(validateStrongPassword('MyStrongPass#1'), null);

    const stepToken = signStepToken({ accountType: 'STUDENT', accountKey: '24KN1A6164' });
    const decoded = verifyStepToken(stepToken);
    assert.equal(decoded.accountType, 'STUDENT');
    assert.equal(decoded.accountKey, '24KN1A6164');
    assert.equal(decoded.purpose, 'auth-step');

    const sessionToken = signToken({ id: 's_1', role: 'STUDENT', rollNumber: '24KN1A6164' });
    assert.throws(() => verifyStepToken(sessionToken), /Invalid step token purpose/);
});

test('JWT signToken, requireAuth, requireAdmin, and requireAdminOrFaculty enforce 3-role RBAC', async () => {
    const studentToken = signToken({ id: 's_1', role: 'STUDENT', rollNumber: '24KN1A6164' });
    const facultyToken = signToken({ id: 'fac_1', role: 'FACULTY', rollNumber: 'FAC001', facultyId: 'FAC001' });
    const adminToken = signToken({ id: 'admin_1', role: 'ADMIN', rollNumber: 'ADMIN' });

    const decodedFac = verifyToken(facultyToken);
    assert.equal(decodedFac.role, 'FACULTY');
    assert.equal(decodedFac.facultyId, 'FAC001');

    const makeRes = () => {
        const res = { statusCode: 200, body: null };
        res.status = (code) => { res.statusCode = code; return res; };
        res.json = (obj) => { res.body = obj; return res; };
        return res;
    };

    const res1 = makeRes();
    await requireAuth({ headers: {} }, res1, () => {});
    assert.equal(res1.statusCode, 401);

    const reqStudent = { headers: { authorization: `Bearer ${studentToken}` } };
    await requireAuth(reqStudent, makeRes(), () => {});
    const res2 = makeRes();
    requireAdmin(reqStudent, res2, () => {});
    assert.equal(res2.statusCode, 403);

    const reqFaculty = { headers: { authorization: `Bearer ${facultyToken}` } };
    await requireAuth(reqFaculty, makeRes(), () => {});
    let facOrAdminOk = false;
    requireAdminOrFaculty(reqFaculty, makeRes(), () => { facOrAdminOk = true; });
    assert.equal(facOrAdminOk, true);
    const res3 = makeRes();
    requireAdmin(reqFaculty, res3, () => {});
    assert.equal(res3.statusCode, 403);

    const reqAdmin = { headers: { authorization: `Bearer ${adminToken}` } };
    await requireAuth(reqAdmin, makeRes(), () => {});
    let adminOk = false;
    requireAdmin(reqAdmin, makeRes(), () => { adminOk = true; });
    assert.equal(adminOk, true);
});

test('Firebase RS256 ID token verification validates audience, issuer, and email_verified', async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });

    const validJwt = jwt.sign(
        {
            sub: 'firebase-uid-123',
            email: 'Manideep@Gmail.com',
            email_verified: true,
            name: 'Manideep'
        },
        privateKey,
        {
            algorithm: 'RS256',
            keyid: 'test-kid-1',
            audience: 'c-web-test-project',
            issuer: 'https://securetoken.google.com/c-web-test-project',
            expiresIn: '1h'
        }
    );

    const user = await verifyFirebaseIdToken(validJwt, {
        fetchCerts: async () => ({ 'test-kid-1': publicKey })
    });
    assert.equal(user.uid, 'firebase-uid-123');
    assert.equal(user.email, 'manideep@gmail.com');
    assert.equal(user.emailVerified, true);

    const wrongAudienceJwt = jwt.sign(
        { sub: 'u1', email: 'a@gmail.com', email_verified: true },
        privateKey,
        {
            algorithm: 'RS256',
            keyid: 'test-kid-1',
            audience: 'wrong-project',
            issuer: 'https://securetoken.google.com/c-web-test-project'
        }
    );
    await assert.rejects(
        () => verifyFirebaseIdToken(wrongAudienceJwt, { fetchCerts: async () => ({ 'test-kid-1': publicKey }) }),
        /Invalid or expired Google Sign-In token/
    );
});

test('Google Gmail API OTP helpers validate emails, mask addresses, and build RFC 2822 MIME payload', () => {
    assert.equal(gmail.isValidEmail('manideep@gmail.com'), true);
    assert.equal(gmail.isValidEmail('bad-email'), false);
    assert.equal(gmail.maskEmail('manideep@gmail.com'), 'ma*****@gmail.com');
    assert.match(gmail.generateNumericOtp(6), /^\d{6}$/);

    const raw = gmail.buildRawMimeMessage({
        fromName: 'C-web Portal',
        fromEmail: 'sender@gmail.com',
        toEmail: 'user@gmail.com',
        subject: '123456 is your reset code',
        htmlBody: '<p>Code: 123456</p>'
    });
    const decoded = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    assert.match(decoded, /^From: "C-web Portal" <sender@gmail\.com>/m);
    assert.match(decoded, /^To: user@gmail\.com/m);
    assert.match(decoded, /Code: 123456/);
});

test('socketAuthMiddleware rejects unauthenticated sockets and accepts valid JWT', async () => {
    const token = signToken({ id: 's_1', role: 'STUDENT', rollNumber: '24KN1A6164' });
    let errResult = null;
    await socketAuthMiddleware({ handshake: {} }, (err) => { errResult = err; });
    assert.ok(errResult instanceof Error);

    let okErr = 'unset';
    const sock = { handshake: { auth: { token } } };
    await socketAuthMiddleware(sock, (err) => { okErr = err; });
    assert.equal(okErr, undefined);
    assert.equal(sock.user.sub, 's_1');
});

test('Backblaze B2 hierarchical tree keys, document MIME types, and private bucket signing', async () => {
    assert.deepEqual(b2.validateUploadMeta('application/pdf', 2 * 1024 * 1024, 'paper.pdf'), {
        normalizedType: 'application/pdf',
        ext: '.pdf'
    });
    assert.throws(() => b2.validateUploadMeta('text/html', 100), /Unsupported file type/);

    process.env.B2_KEY_ID = '005testkeyid0000000001';
    process.env.B2_APPLICATION_KEY = 'K005testapplicationkey';
    process.env.B2_BUCKET_NAME = 'c-web-certificates';
    process.env.B2_ENDPOINT = 'https://s3.us-east-005.backblazeb2.com';
    process.env.B2_PUBLIC_URL = '';

    const studentPresign = await b2.createPresignedUpload({
        ownerRole: 'STUDENT',
        category: 'Internships',
        userFolder: '24KN1A6164',
        userId: 's_24kn1a6164',
        contentType: 'image/png',
        sizeBytes: 2048,
        originalName: 'intern.png'
    });
    assert.ok(studentPresign.key.startsWith('student/internships/24kn1a6164/'));
    assert.equal(studentPresign.uploadUrl.includes('x-amz-checksum-crc32'), false);
    assert.equal(b2.isKeyOwnedByUser(studentPresign.key, 'STUDENT', '24KN1A6164'), true);
    assert.equal(b2.isKeyOwnedByUser(studentPresign.key, 'STUDENT', '24KN1A6108'), false);
    assert.equal(b2.isKeyOwnedByUser('student/hackathons/24kn1a6164/../other/a.jpg', 'STUDENT', '24KN1A6164'), false);
    assert.equal(b2.isKeyOwnedByUser(studentPresign.key, 'FACULTY', '24KN1A6164'), false);
});

test('Token version revocation invalidates stale JWTs and sanitizeHttpUrl blocks javascript: URIs', async () => {
    setTokenVersionChecker(async (userId) => (userId === 'u_reset' ? 2 : 0));
    try {
        const staleToken = signToken({ id: 'u_reset', role: 'STUDENT', rollNumber: '24KN1A6164', tokenVersion: 1 });
        const freshToken = signToken({ id: 'u_reset', role: 'STUDENT', rollNumber: '24KN1A6164', tokenVersion: 2 });

        const resStale = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; } };
        let nextCalled = false;
        await requireAuth({ headers: { authorization: `Bearer ${staleToken}` } }, resStale, () => { nextCalled = true; });
        assert.equal(resStale.statusCode, 401);
        assert.equal(nextCalled, false);

        const resFresh = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; } };
        await requireAuth({ headers: { authorization: `Bearer ${freshToken}` } }, resFresh, () => { nextCalled = true; });
        assert.equal(nextCalled, true);

        assert.equal(sanitizeHttpUrl('https://example.com/cert'), 'https://example.com/cert');
        assert.equal(sanitizeHttpUrl('http://example.com/cert'), 'http://example.com/cert');
        assert.equal(sanitizeHttpUrl('javascript:alert(1)'), '');
        assert.equal(sanitizeHttpUrl('data:text/html,xss'), '');
    } finally {
        setTokenVersionChecker(null);
    }
});

test('mapUserRow sanitizes peer PII and mapCertificateRow normalizes extraFields', () => {
    const row = {
        id: 'fac_fac001',
        name: 'Dr. Test',
        email: 'drtest@gmail.com',
        email_verified: 1,
        roll_number: 'FAC001',
        faculty_id: 'FAC001',
        role: 'FACULTY',
        mobile: '9999999999',
        department: 'AI&ML',
        designation: 'Professor',
        year: 'N/A',
        branch: '',
        bio: 'Private'
    };
    const sanitized = mapUserRow(row, { sanitize: true });
    assert.equal(sanitized.email, '');
    assert.equal(sanitized.mobile, undefined);
    assert.equal(sanitized.facultyId, 'FAC001');

    const cert = mapCertificateRow({
        id: 'c1',
        student_id: 'fac_fac001',
        owner_role: 'FACULTY',
        title: 'Journal Paper',
        category: 'Paper Publication in Journal / Conference',
        category_slug: slugifyCategory('JOURNAL_PUBLICATION'),
        type: 'JOURNAL_PUBLICATION',
        from_date: '2026-01-10',
        to_date: '2026-01-10',
        extra_fields: JSON.stringify({ issn: '1234-5678', indexed_Scopus: true }),
        upload_date: '2026-01-12T10:00:00.000Z',
        verified: 1,
        is_deleted: 0
    }, []);

    assert.equal(cert.ownerRole, 'FACULTY');
    assert.equal(cert.extraFields.issn, '1234-5678');
    assert.ok(toMysqlDate('2026-01-12T10:00:00.000Z') instanceof Date);
});

test('MySQL schema defines all 5 tables, foreign keys, password/firebase columns, and zero duplicate routes', async () => {
    const root = path.join(__dirname, '..');
    const schemaSql = await fs.promises.readFile(path.join(root, 'sql', 'schema.sql'), 'utf8');
    const statements = splitSqlStatements(schemaSql);

    assert.equal(statements.length, 5);
    assert.match(schemaSql, /firebase_uid VARCHAR\(128\) NULL UNIQUE/);
    assert.match(schemaSql, /password_hash TEXT NULL/);
    assert.match(schemaSql, /token_version INT NOT NULL DEFAULT 0/);
    assert.match(schemaSql, /CONSTRAINT fk_certificates_student[\s\S]*FOREIGN KEY \(student_id\) REFERENCES users\(id\)/);
    assert.match(schemaSql, /CONSTRAINT fk_certificates_verifier[\s\S]*FOREIGN KEY \(verified_by\) REFERENCES users\(id\)/);
    assert.match(schemaSql, /CONSTRAINT fk_attachments_certificate[\s\S]*FOREIGN KEY \(certificate_id\) REFERENCES certificates\(id\)/);

    const filesToAudit = ['sql/schema.sql', 'src/db.js', 'src/seed.js', 'server.js'];
    for (const rel of filesToAudit) {
        const content = await fs.promises.readFile(path.join(root, rel), 'utf8');
        assert.equal(/\$\d+/.test(content), false, `${rel} contains PostgreSQL $n placeholder`);
        assert.equal(/\bRETURNING\b/.test(content), false, `${rel} contains PostgreSQL RETURNING`);
        assert.equal(/\bON CONFLICT\b/i.test(content), false, `${rel} contains PostgreSQL ON CONFLICT`);
        assert.equal(/\bTIMESTAMPTZ\b/i.test(content), false, `${rel} contains PostgreSQL TIMESTAMPTZ`);
    }

    const serverJs = await fs.promises.readFile(path.join(root, 'server.js'), 'utf8');
    const routeRegex = /app\.(get|post|patch|put|delete)\(\s*['"]([^'"]+)['"]/g;
    const seenRoutes = new Set();
    let match;
    while ((match = routeRegex.exec(serverJs)) !== null) {
        const key = `${match[1].toUpperCase()} ${match[2]}`;
        assert.equal(seenRoutes.has(key), false, `Duplicate route detected: ${key}`);
        seenRoutes.add(key);
    }
});

test('All login flows (Faculty Name+ID without PIN, Student Roll+AAPAR, Google, Admin, Forgot Password) respond cleanly', async () => {
    const db = require('../src/db');
    const firebaseAuthModule = require('../src/firebaseAuth');
    const { app } = require('../server');

    const originals = {
        findValidFaculty: db.findValidFaculty,
        findValidStudent: db.findValidStudent,
        findValidAdmin: db.findValidAdmin,
        getUserRawByFacultyId: db.getUserRawByFacultyId,
        getUserRawByRoll: db.getUserRawByRoll,
        getUserById: db.getUserById,
        getUserRawById: db.getUserRawById,
        getUserByFirebaseOrEmail: db.getUserByFirebaseOrEmail,
        createUser: db.createUser,
        setUserPasswordAndGoogle: db.setUserPasswordAndGoogle,
        updateUserProfile: db.updateUserProfile,
        isFirebaseUidClaimedByOtherUser: db.isFirebaseUidClaimedByOtherUser,
        isEmailClaimedByOtherUser: db.isEmailClaimedByOtherUser,
        getLatestOtpForEmail: db.getLatestOtpForEmail,
        createOtpChallenge: db.createOtpChallenge,
        getOtpChallenge: db.getOtpChallenge,
        consumeOtpChallenge: db.consumeOtpChallenge,
        incrementUserTokenVersion: db.incrementUserTokenVersion,
        getUserTokenVersion: db.getUserTokenVersion,
        queryAttachmentsForBulkDownload: db.queryAttachmentsForBulkDownload,
        verifyFirebaseIdToken: firebaseAuthModule.verifyFirebaseIdToken
    };

    const studentHash = hashSecret('123456789012');
    const adminHash = hashSecret('AdminPass#1');
    const facUserPassHash = hashSecret('FacultyPass#1');
    let facUser = {
        id: 'fac_fac001',
        name: 'Dr. Sample Faculty',
        email: 'fac@gmail.com',
        email_verified: 1,
        firebase_uid: 'uid-fac-1',
        password_hash: facUserPassHash,
        token_version: 0,
        roll_number: 'FAC001',
        faculty_id: 'FAC001',
        role: 'FACULTY',
        department: 'AI&ML',
        designation: 'Professor',
        year: 'N/A',
        branch: '',
        mobile: '',
        bio: ''
    };
    let stuUser = null;
    let otpStore = null;

    db.findValidFaculty = async (id) => (id === 'FAC001' ? { faculty_id: 'FAC001', name: 'Dr. Sample Faculty', department: 'AI&ML', designation: 'Professor', secret_hash: '' } : null);
    db.findValidStudent = async (roll) => (roll === '24KN1A6100' ? { roll_number: '24KN1A6100', name: 'Student One', department: 'AI&ML', secret_hash: studentHash } : null);
    db.findValidAdmin = async (email) => (email === 'admin@cweb.edu' ? { email: 'admin@cweb.edu', name: 'Admin', secret_hash: adminHash } : null);
    db.getUserRawByFacultyId = async (id) => (id === 'FAC001' ? facUser : null);
    db.getUserRawByRoll = async (roll) => (roll === '24KN1A6100' ? stuUser : null);
    db.getUserById = async (id) => (id === 'fac_fac001' ? mapUserRow(facUser) : stuUser && id === stuUser.id ? mapUserRow(stuUser) : id === 'admin_admincwebedu' ? { id, name: 'Admin', email: 'admin@cweb.edu', role: 'ADMIN', rollNumber: 'ADMIN', tokenVersion: 0 } : null);
    db.getUserRawById = async (id) => (id === 'fac_fac001' ? facUser : stuUser);
    db.getUserByFirebaseOrEmail = async (uid) => (uid === 'uid-fac-1' ? mapUserRow(facUser) : null);
    db.isFirebaseUidClaimedByOtherUser = async () => false;
    db.isEmailClaimedByOtherUser = async () => false;
    db.createUser = async (u) => {
        if (u.role === 'STUDENT') {
            stuUser = { ...u, email_verified: 1, firebase_uid: u.firebaseUid, password_hash: u.passwordHash, token_version: 0, roll_number: u.rollNumber };
            return mapUserRow(stuUser);
        }
        return { ...u, tokenVersion: 0 };
    };
    db.setUserPasswordAndGoogle = async (id, upd) => {
        if (id === 'fac_fac001' && upd.passwordHash) facUser.password_hash = upd.passwordHash;
        return db.getUserById(id);
    };
    db.updateUserProfile = async (id) => db.getUserById(id);
    db.getLatestOtpForEmail = async () => null;
    db.createOtpChallenge = async (ch) => { otpStore = ch; };
    db.getOtpChallenge = async (id) => (otpStore && otpStore.challengeId === id ? { ...otpStore, challenge_id: id, account_type: otpStore.accountType, account_key: otpStore.accountKey, otp_hash: otpStore.otpHash, expires_at: new Date(Date.now() + 60000), attempts: 0, max_attempts: 5 } : null);
    db.consumeOtpChallenge = async () => {};
    db.incrementUserTokenVersion = async () => { facUser.token_version += 1; };
    db.getUserTokenVersion = async (id) => (id === 'fac_fac001' ? facUser.token_version : 0);
    setTokenVersionChecker((id) => db.getUserTokenVersion(id));
    firebaseAuthModule.verifyFirebaseIdToken = async (tok) => (
        tok === 'stu-google-tok'
            ? { uid: 'uid-stu-1', email: 'student1@gmail.com', name: 'Student One', emailVerified: true }
            : { uid: 'uid-fac-1', email: 'fac@gmail.com', name: 'Dr. Sample Faculty', emailVerified: true }
    );

    const httpServer = app.listen(0);
    const { port } = httpServer.address();
    const base = `http://127.0.0.1:${port}`;

    try {
        // 1. Faculty Step 1 (Name + Faculty ID ONLY — no secret PIN)
        const facStep1 = await fetch(`${base}/auth/verify-registry`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'FACULTY', name: 'Dr. Sample Faculty', facultyId: 'FAC001' })
        });
        assert.equal(facStep1.status, 200);
        const facStep1Json = await facStep1.json();
        assert.equal(facStep1Json.hasPassword, true);

        // 2. Faculty Step 2 Password Login
        const facLogin = await fetch(`${base}/auth/login-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stepToken: facStep1Json.stepToken, password: 'FacultyPass#1' })
        });
        assert.equal(facLogin.status, 200);
        const facLoginJson = await facLogin.json();
        assert.ok(facLoginJson.token);
        assert.equal(facLoginJson.user.role, 'FACULTY');

        // 3. Direct Google Sign-In
        const gRes = await fetch(`${base}/auth/google`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken: 'fac-google-tok' })
        });
        assert.equal(gRes.status, 200);
        assert.equal((await gRes.json()).user.facultyId, 'FAC001');

        // 4. Student Step 1 (wrong AAPAR fails, right AAPAR succeeds) + Step 2 Setup
        const badStu = await fetch(`${base}/auth/verify-registry`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'STUDENT', rollNumber: '24KN1A6100', aaparId: '0000' })
        });
        assert.equal(badStu.status, 401);

        const goodStu = await fetch(`${base}/auth/verify-registry`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'STUDENT', rollNumber: '24KN1A6100', aaparId: '123456789012' })
        });
        assert.equal(goodStu.status, 200);
        const goodStuJson = await goodStu.json();
        assert.equal(goodStuJson.hasPassword, false);

        const stuSetup = await fetch(`${base}/auth/setup-account`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                stepToken: goodStuJson.stepToken,
                password: 'StudentPass#1',
                firebaseIdToken: 'stu-google-tok',
                profile: { name: 'Student One', year: '2nd', branch: 'AI&ML' }
            })
        });
        assert.equal(stuSetup.status, 200);
        assert.equal((await stuSetup.json()).user.role, 'STUDENT');

        // 5. Admin Login + Bulk Download Filter Forwarding
        const admRes = await fetch(`${base}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'ADMIN', email: 'admin@cweb.edu', password: 'AdminPass#1' })
        });
        assert.equal(admRes.status, 200);
        const admJson = await admRes.json();
        assert.equal(admJson.user.role, 'ADMIN');

        let capturedBulkFilters = null;
        db.queryAttachmentsForBulkDownload = async (filters) => {
            capturedBulkFilters = filters;
            return [];
        };

        const bulkForbidden = await fetch(`${base}/admin/bulk-download?role=STUDENT`, {
            headers: { Authorization: `Bearer ${facLoginJson.token}` }
        });
        assert.equal(bulkForbidden.status, 403);

        const bulkQuery = new URLSearchParams({
            role: 'STUDENT',
            sector: 'Co-curricular Activities',
            category: 'Hackathon',
            year: '2nd',
            branch: 'AI&ML',
            search: 'Student',
            verified: 'true',
            fromDate: '2025-01-01',
            toDate: '2025-12-31'
        });
        const bulkRes = await fetch(`${base}/admin/bulk-download?${bulkQuery.toString()}`, {
            headers: { Authorization: `Bearer ${admJson.token}` }
        });
        assert.equal(bulkRes.status, 404);
        assert.deepEqual(capturedBulkFilters, {
            ownerRole: 'STUDENT',
            sector: 'Co-curricular Activities',
            categorySlug: 'Hackathon',
            year: '2nd',
            branch: 'AI&ML',
            search: 'Student',
            userId: undefined,
            verified: true,
            fromDate: '2025-01-01',
            toDate: '2025-12-31'
        });

        // 6. Removed /verify/:id & protected /b2/* return 404 / 401
        const verifyGone = await fetch(`${base}/verify/abc123`);
        assert.equal(verifyGone.status, 404);
        const b2Protected = await fetch(`${base}/b2/student/hackathons/24kn1a6100/test.png`);
        assert.equal(b2Protected.status, 401);
    } finally {
        Object.assign(db, originals);
        firebaseAuthModule.verifyFirebaseIdToken = originals.verifyFirebaseIdToken;
        setTokenVersionChecker(null);
        await new Promise((resolve) => httpServer.close(resolve));
    }
});

test('Cloudflare Access JWKS verification enforces audience/issuer/email and gates ADMIN requireAuth only', async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048
    });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'cf-kid-1', use: 'sig', alg: 'RS256' };

    const prevTeam = process.env.CF_ACCESS_TEAM_DOMAIN;
    const prevAud = process.env.CF_ACCESS_AUD;
    const prevReq = process.env.CF_ACCESS_REQUIRED;
    const prevAllowed = process.env.CF_ACCESS_ALLOWED_EMAILS;

    process.env.CF_ACCESS_TEAM_DOMAIN = 'octoide';
    process.env.CF_ACCESS_AUD = 'aud-cweb-admin-123';
    process.env.CF_ACCESS_REQUIRED = 'true';
    process.env.CF_ACCESS_ALLOWED_EMAILS = 'principal@octoide.in';
    cloudflareAccess.clearCloudflareKeyCache();

    try {
        const validCfJwt = jwt.sign(
            { email: 'principal@octoide.in', type: 'app' },
            privateKey,
            {
                algorithm: 'RS256',
                keyid: 'cf-kid-1',
                audience: 'aud-cweb-admin-123',
                issuer: 'https://octoide.cloudflareaccess.com',
                expiresIn: '10m'
            }
        );

        const verified = await cloudflareAccess.verifyCloudflareAccessToken(validCfJwt, {
            fetchJwks: async () => [jwk]
        });
        assert.equal(verified.email, 'principal@octoide.in');

        const unauthorizedEmailJwt = jwt.sign(
            { email: 'intruder@gmail.com', type: 'app' },
            privateKey,
            {
                algorithm: 'RS256',
                keyid: 'cf-kid-1',
                audience: 'aud-cweb-admin-123',
                issuer: 'https://octoide.cloudflareaccess.com',
                expiresIn: '10m'
            }
        );
        await assert.rejects(
            () => cloudflareAccess.verifyCloudflareAccessToken(unauthorizedEmailJwt, { fetchJwks: async () => [jwk] }),
            (err) => err.statusCode === 403
        );

        // Missing Cf-Access-Jwt-Assertion blocks ADMIN requireAuth with 403, while STUDENT still passes
        const adminTok = signToken({ id: 'admin_1', role: 'ADMIN', rollNumber: 'ADMIN' });
        const stuTok = signToken({ id: 's_1', role: 'STUDENT', rollNumber: '24KN1A6164' });

        const makeRes = () => ({
            statusCode: 200,
            body: null,
            status(c) { this.statusCode = c; return this; },
            json(o) { this.body = o; return this; }
        });

        const adminBlockedRes = makeRes();
        let adminNext = false;
        await requireAuth({ headers: { authorization: `Bearer ${adminTok}` } }, adminBlockedRes, () => { adminNext = true; });
        assert.equal(adminBlockedRes.statusCode, 403);
        assert.equal(adminNext, false);

        const stuRes = makeRes();
        let stuNext = false;
        await requireAuth({ headers: { authorization: `Bearer ${stuTok}` } }, stuRes, () => { stuNext = true; });
        assert.equal(stuRes.statusCode, 200);
        assert.equal(stuNext, true);
    } finally {
        if (prevTeam === undefined) delete process.env.CF_ACCESS_TEAM_DOMAIN;
        else process.env.CF_ACCESS_TEAM_DOMAIN = prevTeam;
        if (prevAud === undefined) delete process.env.CF_ACCESS_AUD;
        else process.env.CF_ACCESS_AUD = prevAud;
        if (prevReq === undefined) delete process.env.CF_ACCESS_REQUIRED;
        else process.env.CF_ACCESS_REQUIRED = prevReq;
        if (prevAllowed === undefined) delete process.env.CF_ACCESS_ALLOWED_EMAILS;
        else process.env.CF_ACCESS_ALLOWED_EMAILS = prevAllowed;
        cloudflareAccess.clearCloudflareKeyCache();
    }
});

test('Redis versioned cache invalidation, B2 URL caching, and disk-spooled upload cleanup work cleanly', async () => {
    const os = require('node:os');
    const redis = require('../src/redis');
    const uploadQueue = require('../src/uploadQueue');

    const store = new Map();
    const mockRedis = {
        get: async (k) => (store.has(k) ? store.get(k) : null),
        set: async (k, v) => { store.set(k, String(v)); return 'OK'; },
        del: async (k) => { store.delete(k); return 1; },
        incr: async (k) => {
            const next = Number(store.get(k) || 0) + 1;
            store.set(k, String(next));
            return next;
        },
        expire: async () => 1
    };

    redis.setCacheClientForTest(mockRedis);
    try {
        // 1. Versioned keys change cleanly on user & global bumps (O(1) invalidation)
        const k1 = await redis.buildVersionedCacheKey('bootstrap', { userId: 'u_1', extra: 'STUDENT' });
        await redis.cacheSetJson(k1, { users: [{ id: 'u_1' }], certificates: [] }, 60);
        assert.deepEqual(await redis.cacheGetJson(k1), { users: [{ id: 'u_1' }], certificates: [] });

        await redis.bumpUserCache('u_1');
        const k2 = await redis.buildVersionedCacheKey('bootstrap', { userId: 'u_1', extra: 'STUDENT' });
        assert.notEqual(k1, k2);
        assert.equal(await redis.cacheGetJson(k2), null);

        await redis.bumpGlobalCache();
        const k3 = await redis.buildVersionedCacheKey('bootstrap', { userId: 'u_1', extra: 'STUDENT' });
        assert.notEqual(k2, k3);

        // 2. Oversized cache value guard skips storing values > 256 KB
        const tooBig = 'x'.repeat(300 * 1024);
        assert.equal(await redis.cacheSetString('cweb:huge', tooBig, 60), false);
        assert.equal(await redis.cacheGetString('cweb:huge'), null);

        // 3. Stale temp upload sweep deletes only old files
        const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cweb-tmp-'));
        const oldFile = path.join(tmpDir, 'stale.jpg');
        const freshFile = path.join(tmpDir, 'fresh.jpg');
        await fs.promises.writeFile(oldFile, 'old');
        await fs.promises.writeFile(freshFile, 'fresh');
        const twoHoursAgo = new Date(Date.now() - 2 * 3600 * 1000);
        await fs.promises.utimes(oldFile, twoHoursAgo, twoHoursAgo);

        const removed = await uploadQueue.sweepStaleTempFiles(tmpDir, 3600 * 1000);
        assert.equal(removed, 1);
        assert.equal(fs.existsSync(oldFile), false);
        assert.equal(fs.existsSync(freshFile), true);
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    } finally {
        redis.setCacheClientForTest(null);
    }
});
