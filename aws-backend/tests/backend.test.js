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
    requireFaculty,
    socketAuthMiddleware
} = require('../src/auth');
const b2 = require('../src/b2');
const { mapUserRow, mapCertificateRow, toMysqlDate, splitSqlStatements } = require('../src/db');

test('hashSecret and verifySecret validate matching secrets and reject wrong ones', () => {
    const hash = hashSecret('378984969458');
    assert.ok(hash.includes(':'));
    assert.equal(verifySecret('378984969458', hash), true);
    assert.equal(verifySecret('000000000000', hash), false);
    assert.equal(verifySecret('', hash), false);
});

test('JWT signToken and verifyToken preserve role and subject', () => {
    const token = signToken({
        id: 's_22kn1a6101',
        role: 'STUDENT',
        rollNumber: '22KN1A6101',
        email: '22kn1a6101@college.edu'
    });
    const decoded = verifyToken(token);
    assert.equal(decoded.sub, 's_22kn1a6101');
    assert.equal(decoded.role, 'STUDENT');
    assert.equal(decoded.rollNumber, '22KN1A6101');
});

test('requireAuth and requireFaculty enforce authentication and RBAC', () => {
    const studentToken = signToken({ id: 's_1', role: 'STUDENT', rollNumber: '22KN1A6101' });
    const facultyToken = signToken({ id: 'admin_1', role: 'FACULTY', rollNumber: 'ADMIN' });

    const makeRes = () => {
        const res = { statusCode: 200, body: null };
        res.status = (code) => { res.statusCode = code; return res; };
        res.json = (obj) => { res.body = obj; return res; };
        return res;
    };

    const res1 = makeRes();
    let nextCalled = false;
    requireAuth({ headers: {} }, res1, () => { nextCalled = true; });
    assert.equal(res1.statusCode, 401);
    assert.equal(nextCalled, false);

    const reqStudent = { headers: { authorization: `Bearer ${studentToken}` } };
    const res2 = makeRes();
    requireAuth(reqStudent, res2, () => { nextCalled = true; });
    assert.equal(nextCalled, true);

    const res3 = makeRes();
    let facultyNext = false;
    requireFaculty(reqStudent, res3, () => { facultyNext = true; });
    assert.equal(res3.statusCode, 403);
    assert.equal(facultyNext, false);

    const reqFaculty = { headers: { authorization: `Bearer ${facultyToken}` } };
    requireAuth(reqFaculty, makeRes(), () => {});
    requireFaculty(reqFaculty, makeRes(), () => { facultyNext = true; });
    assert.equal(facultyNext, true);
});

test('socketAuthMiddleware rejects unauthenticated sockets and accepts valid JWT', () => {
    const token = signToken({ id: 's_1', role: 'STUDENT', rollNumber: '22KN1A6101' });
    let errResult = null;
    socketAuthMiddleware({ handshake: {} }, (err) => { errResult = err; });
    assert.ok(errResult instanceof Error);

    let okErr = 'unset';
    const sock = { handshake: { auth: { token } } };
    socketAuthMiddleware(sock, (err) => { okErr = err; });
    assert.equal(okErr, undefined);
    assert.equal(sock.user.sub, 's_1');
});

test('Backblaze B2 validation, region parsing, and presigned URL generation', async () => {
    assert.equal(b2.extractRegionFromEndpoint('https://s3.us-west-004.backblazeb2.com'), 'us-west-004');
    assert.equal(b2.extractRegionFromEndpoint('https://s3.eu-central-003.backblazeb2.com'), 'eu-central-003');

    assert.deepEqual(b2.validateUploadMeta('image/jpeg', 1024), { normalizedType: 'image/jpeg', ext: '.jpg' });
    assert.deepEqual(b2.validateUploadMeta('video/mp4', 5 * 1024 * 1024), { normalizedType: 'video/mp4', ext: '.mp4' });
    assert.throws(() => b2.validateUploadMeta('text/html', 100), /Unsupported file type/);
    assert.throws(() => b2.validateUploadMeta('image/png', 100 * 1024 * 1024), /File size must be/);

    process.env.B2_KEY_ID = '004testkeyid0000000001';
    process.env.B2_APPLICATION_KEY = 'K004testapplicationkey';
    process.env.B2_BUCKET_NAME = 'c-web-certificates';
    process.env.B2_ENDPOINT = 'https://s3.us-west-004.backblazeb2.com';
    process.env.B2_PUBLIC_URL = '';

    assert.equal(b2.isB2Configured(), true);
    const presigned = await b2.createPresignedUpload({
        userId: 's_22kn1a6101',
        contentType: 'image/png',
        sizeBytes: 2048,
        originalName: 'cert.png'
    });
    assert.equal(presigned.mode, 'b2-presigned');
    assert.ok(presigned.uploadUrl.startsWith('https://s3.us-west-004.backblazeb2.com/c-web-certificates/certificates/s_22kn1a6101/'));
    assert.ok(presigned.publicUrl.startsWith('/b2/certificates/s_22kn1a6101/'));
    assert.equal(presigned.uploadUrl.includes('x-amz-checksum-crc32'), false);

    const signedCert = await b2.signCertificateAttachments({
        id: 'cert1',
        attachments: [{ id: 'att1', url: presigned.publicUrl, key: presigned.key, type: 'image' }]
    });
    assert.ok(signedCert.attachments[0].url.startsWith('https://s3.us-west-004.backblazeb2.com/c-web-certificates/certificates/s_22kn1a6101/'));
    assert.ok(signedCert.attachments[0].url.includes('X-Amz-Signature='));
});

test('mapUserRow sanitizes peer PII and mapCertificateRow normalizes MySQL booleans/dates', () => {
    const row = {
        id: 's_1',
        name: 'Student A',
        email: 'secret@college.edu',
        roll_number: '22KN1A6101',
        role: 'STUDENT',
        mobile: '9999999999',
        department: 'CSE',
        year: '3rd',
        branch: 'AI&ML',
        bio: 'Private bio'
    };
    const sanitized = mapUserRow(row, { sanitize: true });
    assert.equal(sanitized.email, '');
    assert.equal(sanitized.mobile, undefined);
    assert.equal(sanitized.bio, undefined);
    assert.equal(sanitized.rollNumber, '22KN1A6101');

    const full = mapUserRow(row, { sanitize: false });
    assert.equal(full.email, 'secret@college.edu');
    assert.equal(full.mobile, '9999999999');

    const cert = mapCertificateRow({
        id: 'c1',
        student_id: 's_1',
        title: 'Hackathon',
        organizer: 'IEEE',
        category: 'Co-curricular Activities',
        type: 'Hackathon',
        from_date: '2026-01-10',
        to_date: '2026-01-11',
        upload_date: '2026-01-12T10:00:00.000Z',
        verified: 1,
        is_deleted: 0
    }, [{ id: 'a1', url: 'https://f004.backblazeb2.com/file/c-web-certificates/a1.png', object_key: 'certificates/s_1/a1.png', type: 'image' }]);

    assert.equal(cert.verified, true);
    assert.equal(cert.isDeleted, false);
    assert.equal(cert.attachments[0].key, 'certificates/s_1/a1.png');
    assert.ok(toMysqlDate('2026-01-12T10:00:00.000Z') instanceof Date);
});

test('MySQL schema defines valid InnoDB tables, foreign keys, and has zero PostgreSQL syntax', async () => {
    const root = path.join(__dirname, '..');
    const schemaSql = await fs.promises.readFile(path.join(root, 'sql', 'schema.sql'), 'utf8');
    const statements = splitSqlStatements(schemaSql);

    assert.equal(statements.length, 4);
    for (const stmt of statements) {
        assert.match(stmt, /^CREATE TABLE IF NOT EXISTS /);
        assert.match(stmt, /ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci$/);
    }

    // Foreign key relations check
    assert.match(schemaSql, /CONSTRAINT fk_certificates_student[\s\S]*FOREIGN KEY \(student_id\) REFERENCES users\(id\)[\s\S]*ON DELETE CASCADE ON UPDATE CASCADE/);
    assert.match(schemaSql, /CONSTRAINT fk_certificates_verifier[\s\S]*FOREIGN KEY \(verified_by\) REFERENCES users\(id\)[\s\S]*ON DELETE SET NULL ON UPDATE CASCADE/);
    assert.match(schemaSql, /CONSTRAINT fk_attachments_certificate[\s\S]*FOREIGN KEY \(certificate_id\) REFERENCES certificates\(id\)[\s\S]*ON DELETE CASCADE ON UPDATE CASCADE/);

    // Ensure no PostgreSQL syntax remains in SQL or JS modules
    const filesToAudit = ['sql/schema.sql', 'src/db.js', 'src/seed.js', 'server.js'];
    for (const rel of filesToAudit) {
        const content = await fs.promises.readFile(path.join(root, rel), 'utf8');
        assert.equal(/\$\d+/.test(content), false, `${rel} contains PostgreSQL $n placeholder`);
        assert.equal(/\bRETURNING\b/i.test(content), false, `${rel} contains PostgreSQL RETURNING`);
        assert.equal(/\bON CONFLICT\b/i.test(content), false, `${rel} contains PostgreSQL ON CONFLICT`);
        assert.equal(/\bTIMESTAMPTZ\b/i.test(content), false, `${rel} contains PostgreSQL TIMESTAMPTZ`);
    }
});
