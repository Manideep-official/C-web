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
const { mapUserRow, mapCertificateRow, toMysqlDate, splitSqlStatements, slugifyCategory } = require('../src/db');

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

test('JWT signToken, requireAuth, requireAdmin, and requireAdminOrFaculty enforce 3-role RBAC', () => {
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
    requireAuth({ headers: {} }, res1, () => {});
    assert.equal(res1.statusCode, 401);

    const reqStudent = { headers: { authorization: `Bearer ${studentToken}` } };
    requireAuth(reqStudent, makeRes(), () => {});
    const res2 = makeRes();
    requireAdmin(reqStudent, res2, () => {});
    assert.equal(res2.statusCode, 403);

    const reqFaculty = { headers: { authorization: `Bearer ${facultyToken}` } };
    requireAuth(reqFaculty, makeRes(), () => {});
    let facOrAdminOk = false;
    requireAdminOrFaculty(reqFaculty, makeRes(), () => { facOrAdminOk = true; });
    assert.equal(facOrAdminOk, true);
    const res3 = makeRes();
    requireAdmin(reqFaculty, res3, () => {});
    assert.equal(res3.statusCode, 403);

    const reqAdmin = { headers: { authorization: `Bearer ${adminToken}` } };
    requireAuth(reqAdmin, makeRes(), () => {});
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

test('socketAuthMiddleware rejects unauthenticated sockets and accepts valid JWT', () => {
    const token = signToken({ id: 's_1', role: 'STUDENT', rollNumber: '24KN1A6164' });
    let errResult = null;
    socketAuthMiddleware({ handshake: {} }, (err) => { errResult = err; });
    assert.ok(errResult instanceof Error);

    let okErr = 'unset';
    const sock = { handshake: { auth: { token } } };
    socketAuthMiddleware(sock, (err) => { okErr = err; });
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
