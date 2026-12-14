const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = 'test-secret-key-at-least-32-characters-long';

const {
    hashSecret,
    verifySecret,
    signToken,
    verifyToken,
    requireAuth,
    requireAdmin,
    requireAdminOrFaculty,
    socketAuthMiddleware
} = require('../src/auth');
const b2 = require('../src/b2');
const otp = require('../src/otp');
const { mapUserRow, mapCertificateRow, toMysqlDate, splitSqlStatements, slugifyCategory } = require('../src/db');

test('hashSecret and verifySecret validate matching secrets and reject wrong ones', () => {
    const hash = hashSecret('378984969458');
    assert.ok(hash.includes(':'));
    assert.equal(verifySecret('378984969458', hash), true);
    assert.equal(verifySecret('000000000000', hash), false);
    assert.equal(verifySecret('', hash), false);
});

test('JWT signToken and verifyToken preserve 3-role claims', () => {
    const facToken = signToken({
        id: 'fac_fac001',
        role: 'FACULTY',
        rollNumber: 'FAC001',
        facultyId: 'FAC001',
        email: 'fac@gmail.com'
    });
    const decoded = verifyToken(facToken);
    assert.equal(decoded.sub, 'fac_fac001');
    assert.equal(decoded.role, 'FACULTY');
    assert.equal(decoded.facultyId, 'FAC001');
});

test('requireAuth, requireAdmin, and requireAdminOrFaculty enforce strict 3-role RBAC', () => {
    const studentToken = signToken({ id: 's_1', role: 'STUDENT', rollNumber: '24KN1A6164' });
    const facultyToken = signToken({ id: 'fac_1', role: 'FACULTY', rollNumber: 'FAC001', facultyId: 'FAC001' });
    const adminToken = signToken({ id: 'admin_1', role: 'ADMIN', rollNumber: 'ADMIN' });

    const makeRes = () => {
        const res = { statusCode: 200, body: null };
        res.status = (code) => { res.statusCode = code; return res; };
        res.json = (obj) => { res.body = obj; return res; };
        return res;
    };

    // Unauthenticated blocked
    const res1 = makeRes();
    let next1 = false;
    requireAuth({ headers: {} }, res1, () => { next1 = true; });
    assert.equal(res1.statusCode, 401);
    assert.equal(next1, false);

    // Student blocked from Admin & Faculty middlewares
    const reqStudent = { headers: { authorization: `Bearer ${studentToken}` } };
    requireAuth(reqStudent, makeRes(), () => {});
    const res2 = makeRes();
    requireAdmin(reqStudent, res2, () => {});
    assert.equal(res2.statusCode, 403);

    // Faculty passes requireAdminOrFaculty, blocked from requireAdmin
    const reqFaculty = { headers: { authorization: `Bearer ${facultyToken}` } };
    requireAuth(reqFaculty, makeRes(), () => {});
    let facOrAdminOk = false;
    requireAdminOrFaculty(reqFaculty, makeRes(), () => { facOrAdminOk = true; });
    assert.equal(facOrAdminOk, true);
    const res3 = makeRes();
    requireAdmin(reqFaculty, res3, () => {});
    assert.equal(res3.statusCode, 403);

    // Admin passes requireAdmin
    const reqAdmin = { headers: { authorization: `Bearer ${adminToken}` } };
    requireAuth(reqAdmin, makeRes(), () => {});
    let adminOk = false;
    requireAdmin(reqAdmin, makeRes(), () => { adminOk = true; });
    assert.equal(adminOk, true);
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

test('Brevo OTP helpers validate email, mask email, and generate 6-digit codes', () => {
    assert.equal(otp.isValidEmail('manideep@gmail.com'), true);
    assert.equal(otp.isValidEmail('bad-email'), false);
    assert.equal(otp.maskEmail('manideep@gmail.com'), 'ma*****@gmail.com');
    const code = otp.generateNumericOtp(6);
    assert.match(code, /^\d{6}$/);
});

test('Backblaze B2 hierarchical tree keys, document MIME types, and private bucket signing', async () => {
    assert.deepEqual(b2.validateUploadMeta('application/pdf', 2 * 1024 * 1024, 'paper.pdf'), {
        normalizedType: 'application/pdf',
        ext: '.pdf'
    });
    assert.deepEqual(
        b2.validateUploadMeta('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 1024, 'sheet.xlsx'),
        {
            normalizedType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            ext: '.xlsx'
        }
    );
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
    assert.ok(studentPresign.publicUrl.startsWith('/b2/student/internships/24kn1a6164/'));

    const facultyPresign = await b2.createPresignedUpload({
        ownerRole: 'FACULTY',
        category: 'JOURNAL_PUBLICATION',
        userFolder: 'FAC001',
        userId: 'fac_fac001',
        contentType: 'application/pdf',
        sizeBytes: 4096,
        originalName: 'paper.pdf'
    });
    assert.ok(facultyPresign.key.startsWith('faculty/journal_publication/fac001/'));
    assert.equal(facultyPresign.uploadUrl.includes('x-amz-checksum-crc32'), false);

    const signed = await b2.signCertificateAttachments({
        id: 'c1',
        attachments: [{ id: 'a1', url: facultyPresign.publicUrl, key: facultyPresign.key, type: 'document' }]
    });
    assert.ok(signed.attachments[0].url.includes('X-Amz-Signature='));
});

test('mapUserRow sanitizes peer PII and mapCertificateRow normalizes extraFields & MySQL types', () => {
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
    }, [{ id: 'a1', url: '/b2/faculty/journal-publication/fac001/paper.pdf', object_key: 'faculty/journal-publication/fac001/paper.pdf', type: 'document', file_name: 'paper.pdf' }]);

    assert.equal(cert.ownerRole, 'FACULTY');
    assert.equal(cert.extraFields.issn, '1234-5678');
    assert.equal(cert.attachments[0].type, 'document');
    assert.ok(toMysqlDate('2026-01-12T10:00:00.000Z') instanceof Date);
});

test('MySQL schema defines all 5 tables, foreign keys, and has zero duplicate routes or PostgreSQL syntax', async () => {
    const root = path.join(__dirname, '..');
    const schemaSql = await fs.promises.readFile(path.join(root, 'sql', 'schema.sql'), 'utf8');
    const statements = splitSqlStatements(schemaSql);

    assert.equal(statements.length, 5);
    for (const stmt of statements) {
        assert.match(stmt, /^CREATE TABLE IF NOT EXISTS /);
        assert.match(stmt, /ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci$/);
    }

    assert.match(schemaSql, /CONSTRAINT fk_certificates_student[\s\S]*FOREIGN KEY \(student_id\) REFERENCES users\(id\)/);
    assert.match(schemaSql, /CONSTRAINT fk_certificates_verifier[\s\S]*FOREIGN KEY \(verified_by\) REFERENCES users\(id\)/);
    assert.match(schemaSql, /CONSTRAINT fk_attachments_certificate[\s\S]*FOREIGN KEY \(certificate_id\) REFERENCES certificates\(id\)/);

    const filesToAudit = ['sql/schema.sql', 'src/db.js', 'src/seed.js', 'server.js'];
    for (const rel of filesToAudit) {
        const content = await fs.promises.readFile(path.join(root, rel), 'utf8');
        assert.equal(/\$\d+/.test(content), false, `${rel} contains PostgreSQL $n placeholder`);
        assert.equal(/\bRETURNING\b/i.test(content), false, `${rel} contains PostgreSQL RETURNING`);
        assert.equal(/\bON CONFLICT\b/i.test(content), false, `${rel} contains PostgreSQL ON CONFLICT`);
        assert.equal(/\bTIMESTAMPTZ\b/i.test(content), false, `${rel} contains PostgreSQL TIMESTAMPTZ`);
    }

    // Check server.js has no duplicate Express route registrations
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
