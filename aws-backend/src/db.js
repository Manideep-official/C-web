const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

function createPoolConfig() {
    if (process.env.DATABASE_URL) {
        return {
            uri: process.env.DATABASE_URL,
            waitForConnections: true,
            connectionLimit: Number(process.env.MYSQL_POOL_MAX) || 20,
            queueLimit: 0,
            timezone: 'Z',
            charset: 'utf8mb4'
        };
    }

    return {
        host: process.env.MYSQL_HOST || 'localhost',
        port: Number(process.env.MYSQL_PORT) || 3306,
        user: process.env.MYSQL_USER || 'cweb',
        password: process.env.MYSQL_PASSWORD || 'cweb_secret',
        database: process.env.MYSQL_DATABASE || 'cweb',
        waitForConnections: true,
        connectionLimit: Number(process.env.MYSQL_POOL_MAX) || 20,
        queueLimit: 0,
        timezone: 'Z',
        charset: 'utf8mb4',
        ssl: process.env.MYSQL_SSL === 'true' ? { rejectUnauthorized: false } : undefined
    };
}

const pool = process.env.DATABASE_URL
    ? mysql.createPool(process.env.DATABASE_URL)
    : mysql.createPool(createPoolConfig());

function toMysqlDate(val) {
    if (val instanceof Date && !Number.isNaN(val.getTime())) return val;
    if (typeof val === 'string' || typeof val === 'number') {
        const parsed = new Date(val);
        if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
}

function slugifyCategory(input) {
    const clean = String(input || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return clean || 'general';
}

function splitSqlStatements(sql) {
    return sql
        .split('\n')
        .filter(line => !line.trim().startsWith('--'))
        .join('\n')
        .split(';')
        .map(stmt => stmt.trim())
        .filter(Boolean);
}

async function columnExists(conn, tableName, columnName) {
    const [rows] = await conn.execute(
        `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
        [tableName, columnName]
    );
    return rows.length > 0;
}

async function indexExists(conn, tableName, indexName) {
    const [rows] = await conn.execute(
        `SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
        [tableName, indexName]
    );
    return rows.length > 0;
}

async function applyIdempotentMigrations(conn) {
    // 1. valid_accounts upgrades
    await conn.query(
        `ALTER TABLE valid_accounts MODIFY COLUMN account_type ENUM('STUDENT', 'FACULTY', 'ADMIN') NOT NULL`
    );
    if (!(await columnExists(conn, 'valid_accounts', 'faculty_id'))) {
        await conn.query(`ALTER TABLE valid_accounts ADD COLUMN faculty_id VARCHAR(64) NULL UNIQUE AFTER roll_number`);
    }
    if (!(await columnExists(conn, 'valid_accounts', 'designation'))) {
        await conn.query(`ALTER TABLE valid_accounts ADD COLUMN designation VARCHAR(128) NOT NULL DEFAULT '' AFTER department`);
    }

    // 2. users upgrades (migrate legacy ADMIN stored with role='FACULTY' & roll_number='ADMIN' -> role='ADMIN')
    await conn.query(
        `ALTER TABLE users MODIFY COLUMN role ENUM('STUDENT', 'FACULTY', 'ADMIN') NOT NULL`
    );
    if (!(await columnExists(conn, 'users', 'email_verified'))) {
        await conn.query(`ALTER TABLE users ADD COLUMN email_verified BOOLEAN NOT NULL DEFAULT FALSE AFTER email`);
    }
    if (!(await columnExists(conn, 'users', 'firebase_uid'))) {
        await conn.query(`ALTER TABLE users ADD COLUMN firebase_uid VARCHAR(128) NULL UNIQUE AFTER email_verified`);
    }
    if (!(await columnExists(conn, 'users', 'password_hash'))) {
        await conn.query(`ALTER TABLE users ADD COLUMN password_hash TEXT NULL AFTER firebase_uid`);
    }
    if (!(await columnExists(conn, 'users', 'token_version'))) {
        await conn.query(`ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 0 AFTER password_hash`);
    }
    if (!(await columnExists(conn, 'users', 'faculty_id'))) {
        await conn.query(`ALTER TABLE users ADD COLUMN faculty_id VARCHAR(64) NULL AFTER roll_number`);
    }
    if (!(await columnExists(conn, 'users', 'designation'))) {
        await conn.query(`ALTER TABLE users ADD COLUMN designation VARCHAR(128) NOT NULL DEFAULT '' AFTER department`);
    }
    if (!(await indexExists(conn, 'users', 'idx_users_faculty_id'))) {
        await conn.query(`CREATE INDEX idx_users_faculty_id ON users (faculty_id)`);
    }
    if (!(await indexExists(conn, 'users', 'idx_users_firebase_uid'))) {
        await conn.query(`CREATE INDEX idx_users_firebase_uid ON users (firebase_uid)`);
    }
    await conn.query(
        `UPDATE users SET role = 'ADMIN' WHERE roll_number = 'ADMIN' AND role = 'FACULTY'`
    );

    // 3. certificates upgrades
    if (!(await columnExists(conn, 'certificates', 'owner_role'))) {
        await conn.query(`ALTER TABLE certificates ADD COLUMN owner_role ENUM('STUDENT', 'FACULTY') NOT NULL DEFAULT 'STUDENT' AFTER student_id`);
    }
    if (!(await columnExists(conn, 'certificates', 'category_slug'))) {
        await conn.query(`ALTER TABLE certificates ADD COLUMN category_slug VARCHAR(128) NOT NULL DEFAULT 'general' AFTER category`);
    }
    if (!(await columnExists(conn, 'certificates', 'extra_fields'))) {
        await conn.query(`ALTER TABLE certificates ADD COLUMN extra_fields JSON NULL AFTER description`);
    }
    if (!(await indexExists(conn, 'certificates', 'idx_certificates_owner_category'))) {
        await conn.query(`CREATE INDEX idx_certificates_owner_category ON certificates (owner_role, category_slug)`);
    }

    // 4. attachments upgrades
    await conn.query(
        `ALTER TABLE attachments MODIFY COLUMN type ENUM('image', 'video', 'document') NOT NULL`
    );
    if (!(await columnExists(conn, 'attachments', 'owner_role'))) {
        await conn.query(`ALTER TABLE attachments ADD COLUMN owner_role ENUM('STUDENT', 'FACULTY') NOT NULL DEFAULT 'STUDENT' AFTER certificate_id`);
    }
    if (!(await columnExists(conn, 'attachments', 'category_slug'))) {
        await conn.query(`ALTER TABLE attachments ADD COLUMN category_slug VARCHAR(128) NOT NULL DEFAULT 'general' AFTER owner_role`);
    }
    if (!(await columnExists(conn, 'attachments', 'file_name'))) {
        await conn.query(`ALTER TABLE attachments ADD COLUMN file_name VARCHAR(255) NOT NULL DEFAULT '' AFTER object_key`);
    }
    if (!(await columnExists(conn, 'attachments', 'mime_type'))) {
        await conn.query(`ALTER TABLE attachments ADD COLUMN mime_type VARCHAR(128) NOT NULL DEFAULT '' AFTER file_name`);
    }
    if (!(await indexExists(conn, 'attachments', 'idx_attachments_category'))) {
        await conn.query(`CREATE INDEX idx_attachments_category ON attachments (owner_role, category_slug)`);
    }
}

async function initSchema() {
    const schemaPath = path.join(__dirname, '..', 'sql', 'schema.sql');
    const sql = await fs.promises.readFile(schemaPath, 'utf8');
    const statements = splitSqlStatements(sql);
    const conn = await pool.getConnection();
    try {
        for (const stmt of statements) {
            await conn.query(stmt);
        }
        await applyIdempotentMigrations(conn);
    } finally {
        conn.release();
    }
}

function mapUserRow(row, { sanitize = false } = {}) {
    if (!row) return null;
    if (sanitize) {
        return {
            id: row.id,
            name: row.name,
            email: '',
            emailVerified: Boolean(row.email_verified),
            rollNumber: row.roll_number,
            facultyId: row.faculty_id || undefined,
            role: row.role,
            department: row.department || '',
            designation: row.designation || '',
            year: row.year || 'N/A',
            branch: row.branch || ''
        };
    }
    return {
        id: row.id,
        name: row.name,
        email: row.email,
        emailVerified: Boolean(row.email_verified),
        tokenVersion: Number(row.token_version || 0),
        rollNumber: row.roll_number,
        facultyId: row.faculty_id || undefined,
        role: row.role,
        mobile: row.mobile || '',
        department: row.department || '',
        designation: row.designation || '',
        year: row.year || 'N/A',
        branch: row.branch || '',
        bio: row.bio || ''
    };
}

function parseJsonSafe(val) {
    if (!val) return undefined;
    if (typeof val === 'object') return val;
    try {
        return JSON.parse(val);
    } catch (_) {
        return undefined;
    }
}

function mapCertificateRow(row, attachments = []) {
    const uploadDate =
        row.upload_date instanceof Date
            ? row.upload_date.toISOString()
            : row.upload_date
              ? new Date(row.upload_date).toISOString()
              : new Date().toISOString();

    return {
        id: row.id,
        studentId: row.student_id,
        ownerRole: row.owner_role || 'STUDENT',
        title: row.title,
        organizer: row.organizer || '',
        category: row.category,
        categorySlug: row.category_slug || slugifyCategory(row.type || row.category),
        type: row.type,
        achievementLevel: row.achievement_level || '',
        referenceLink: row.reference_link || '',
        academicYear: row.academic_year || '',
        fromDate: row.from_date,
        toDate: row.to_date,
        description: row.description || '',
        extraFields: parseJsonSafe(row.extra_fields),
        uploadDate,
        verified: Boolean(row.verified),
        isDeleted: Boolean(row.is_deleted),
        attachments: attachments.map(a => ({
            id: a.id,
            url: a.url,
            type: a.type,
            ...(a.object_key ? { key: a.object_key } : {}),
            ...(a.file_name ? { fileName: a.file_name } : {}),
            ...(a.mime_type ? { mimeType: a.mime_type } : {})
        }))
    };
}

async function getUserById(id, conn = pool) {
    const [rows] = await conn.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
    return mapUserRow(rows[0]);
}

async function getUserRawById(id, conn = pool) {
    const [rows] = await conn.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
    return rows[0] || null;
}

async function getUserByRoll(rollNumber, conn = pool) {
    const [rows] = await conn.execute(
        'SELECT * FROM users WHERE UPPER(roll_number) = UPPER(?) AND role = ? LIMIT 1',
        [rollNumber, 'STUDENT']
    );
    return mapUserRow(rows[0]);
}

async function getUserRawByRoll(rollNumber, conn = pool) {
    const [rows] = await conn.execute(
        'SELECT * FROM users WHERE UPPER(roll_number) = UPPER(?) AND role = ? LIMIT 1',
        [rollNumber, 'STUDENT']
    );
    return rows[0] || null;
}

async function getUserByFacultyId(facultyId, conn = pool) {
    const [rows] = await conn.execute(
        'SELECT * FROM users WHERE UPPER(faculty_id) = UPPER(?) AND role = ? LIMIT 1',
        [facultyId, 'FACULTY']
    );
    return mapUserRow(rows[0]);
}

async function getUserRawByFacultyId(facultyId, conn = pool) {
    const [rows] = await conn.execute(
        'SELECT * FROM users WHERE UPPER(faculty_id) = UPPER(?) AND role = ? LIMIT 1',
        [facultyId, 'FACULTY']
    );
    return rows[0] || null;
}

async function getUserByFirebaseOrEmail(firebaseUid, email, conn = pool) {
    if (firebaseUid) {
        const [byUid] = await conn.execute('SELECT * FROM users WHERE firebase_uid = ? LIMIT 1', [firebaseUid]);
        if (byUid[0]) return mapUserRow(byUid[0]);
    }
    if (email) {
        const [byEmail] = await conn.execute(
            'SELECT * FROM users WHERE LOWER(email) = LOWER(?) AND email_verified = TRUE LIMIT 1',
            [email]
        );
        if (byEmail[0]) return mapUserRow(byEmail[0]);
    }
    return null;
}

async function getUserByVerifiedEmail(email, conn = pool) {
    const [rows] = await conn.execute(
        'SELECT * FROM users WHERE LOWER(email) = LOWER(?) AND email_verified = TRUE LIMIT 1',
        [email]
    );
    return rows[0] || null;
}

async function isFirebaseUidClaimedByOtherUser(firebaseUid, excludeUserId, conn = pool) {
    if (!firebaseUid) return false;
    const [rows] = await conn.execute(
        'SELECT id FROM users WHERE firebase_uid = ? AND id <> ? LIMIT 1',
        [firebaseUid, excludeUserId || '']
    );
    return rows.length > 0;
}

async function isEmailClaimedByOtherUser(email, excludeUserId, conn = pool) {
    if (!email) return false;
    const [rows] = await conn.execute(
        `SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND email_verified = TRUE AND id <> ? LIMIT 1`,
        [email, excludeUserId || '']
    );
    return rows.length > 0;
}

async function createUser(user, conn = pool) {
    await conn.execute(
        `INSERT INTO users (
            id, name, email, email_verified, firebase_uid, password_hash,
            roll_number, faculty_id, role, mobile, department, designation, year, branch, bio
        )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           name = VALUES(name),
           email = IF(VALUES(email) <> '', VALUES(email), email),
           email_verified = IF(VALUES(email_verified) = TRUE, TRUE, email_verified),
           firebase_uid = COALESCE(VALUES(firebase_uid), firebase_uid),
           password_hash = COALESCE(VALUES(password_hash), password_hash),
           faculty_id = COALESCE(VALUES(faculty_id), faculty_id),
           department = IF(VALUES(department) <> '', VALUES(department), department),
           designation = IF(VALUES(designation) <> '', VALUES(designation), designation),
           mobile = IF(VALUES(mobile) <> '', VALUES(mobile), mobile),
           year = IF(VALUES(year) <> '' AND VALUES(year) <> 'N/A', VALUES(year), year),
           branch = IF(VALUES(branch) <> '', VALUES(branch), branch),
           updated_at = CURRENT_TIMESTAMP(3)`,
        [
            user.id,
            user.name,
            user.email || '',
            Boolean(user.emailVerified),
            user.firebaseUid || null,
            user.passwordHash || null,
            user.rollNumber || user.facultyId || user.id.toUpperCase(),
            user.facultyId || null,
            user.role,
            user.mobile || '',
            user.department || '',
            user.designation || '',
            user.year || 'N/A',
            user.branch || '',
            user.bio || ''
        ]
    );
    return getUserById(user.id, conn);
}

async function setUserPasswordAndGoogle(userId, { passwordHash, firebaseUid, email, emailVerified }) {
    const sets = ['updated_at = CURRENT_TIMESTAMP(3)'];
    const values = [];
    if (passwordHash) {
        sets.push('password_hash = ?');
        values.push(passwordHash);
    }
    if (firebaseUid) {
        sets.push('firebase_uid = ?');
        values.push(firebaseUid);
    }
    if (email) {
        sets.push('email = ?');
        values.push(email.toLowerCase());
    }
    if (emailVerified !== undefined) {
        sets.push('email_verified = ?');
        values.push(Boolean(emailVerified));
    }
    values.push(userId);
    await pool.execute(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, values);
    return getUserById(userId);
}

async function updateAdminSecretHash(email, secretHash) {
    await pool.execute(
        `UPDATE valid_accounts SET secret_hash = ?, updated_at = CURRENT_TIMESTAMP(3)
         WHERE account_type = 'ADMIN' AND LOWER(email) = LOWER(?)`,
        [secretHash, email]
    );
}

async function getUserTokenVersion(userId) {
    const [rows] = await pool.execute('SELECT token_version FROM users WHERE id = ? LIMIT 1', [userId]);
    if (!rows[0]) return null;
    return Number(rows[0].token_version || 0);
}

async function incrementUserTokenVersion(userId) {
    await pool.execute(
        'UPDATE users SET token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?',
        [userId]
    );
}

const ALLOWED_USER_FIELDS = ['name', 'email', 'mobile', 'department', 'designation', 'year', 'branch', 'bio'];

async function updateUserProfile(userId, fields) {
    const sets = [];
    const values = [];

    for (const key of ALLOWED_USER_FIELDS) {
        if (fields[key] !== undefined && fields[key] !== null) {
            sets.push(`${key} = ?`);
            values.push(String(fields[key]));
        }
    }
    if (fields.emailVerified !== undefined) {
        sets.push('email_verified = ?');
        values.push(Boolean(fields.emailVerified));
    }
    if (sets.length === 0) return getUserById(userId);

    sets.push('updated_at = CURRENT_TIMESTAMP(3)');
    values.push(userId);

    await pool.execute(
        `UPDATE users SET ${sets.join(', ')} WHERE id = ?`,
        values
    );
    return getUserById(userId);
}

async function getUsersForRequester(requester) {
    if (requester?.role === 'ADMIN') {
        const [rows] = await pool.execute('SELECT * FROM users ORDER BY role ASC, roll_number ASC');
        return rows.map(r => mapUserRow(r, { sanitize: false }));
    }
    if (!requester?.sub) return [];
    const self = await getUserById(requester.sub);
    return self ? [self] : [];
}

async function searchStudentByRollPublic(rollNumber) {
    const cleanRoll = String(rollNumber || '').trim();
    if (!cleanRoll) return null;

    const [rows] = await pool.execute(
        'SELECT * FROM users WHERE UPPER(roll_number) = UPPER(?) AND role = ? LIMIT 1',
        [cleanRoll, 'STUDENT']
    );
    if (rows[0]) {
        const student = mapUserRow(rows[0], { sanitize: true });
        student.bio = rows[0].bio || '';
        const certs = await getCertificates({ studentId: student.id, ownerRole: 'STUDENT' });
        return { user: student, certificates: certs };
    }

    // Also resolve valid college students who haven't signed in on the portal yet
    const [validRows] = await pool.execute(
        `SELECT roll_number, name, department FROM valid_accounts WHERE account_type = 'STUDENT' AND UPPER(roll_number) = UPPER(?) LIMIT 1`,
        [cleanRoll]
    );
    if (!validRows[0]) return null;

    const valid = validRows[0];
    return {
        user: {
            id: 's_' + valid.roll_number.toLowerCase().replace(/[^a-z0-9]/g, ''),
            name: valid.name && valid.name !== 'Student' ? valid.name : valid.roll_number,
            email: '',
            emailVerified: false,
            rollNumber: valid.roll_number,
            role: 'STUDENT',
            department: valid.department || '',
            designation: '',
            year: 'N/A',
            branch: '',
            bio: ''
        },
        certificates: []
    };
}

async function attachMediaToCertificates(certRows, conn = pool) {
    if (!certRows || certRows.length === 0) return [];
    const certIds = certRows.map(c => c.id);
    const placeholders = certIds.map(() => '?').join(', ');
    const [attRows] = await conn.execute(
        `SELECT * FROM attachments WHERE certificate_id IN (${placeholders}) ORDER BY sort_order ASC`,
        certIds
    );

    const grouped = new Map();
    for (const att of attRows) {
        if (!grouped.has(att.certificate_id)) grouped.set(att.certificate_id, []);
        grouped.get(att.certificate_id).push(att);
    }
    return certRows.map(c => mapCertificateRow(c, grouped.get(c.id) || []));
}

async function getCertificates({ studentId, ownerRole, categorySlug, verified } = {}) {
    const params = [];
    const conditions = ['is_deleted = FALSE'];
    if (studentId) {
        params.push(studentId);
        conditions.push('student_id = ?');
    }
    if (ownerRole && (ownerRole === 'STUDENT' || ownerRole === 'FACULTY')) {
        params.push(ownerRole);
        conditions.push('owner_role = ?');
    }
    if (categorySlug) {
        params.push(slugifyCategory(categorySlug));
        conditions.push('category_slug = ?');
    }
    if (verified !== undefined) {
        params.push(Boolean(verified));
        conditions.push('verified = ?');
    }
    const [rows] = await pool.execute(
        `SELECT * FROM certificates WHERE ${conditions.join(' AND ')} ORDER BY upload_date DESC`,
        params
    );
    return attachMediaToCertificates(rows);
}

async function getCertificateById(certId, { includeDeleted = false, conn = pool } = {}) {
    const where = includeDeleted ? 'id = ?' : 'id = ? AND is_deleted = FALSE';
    const [rows] = await conn.execute(`SELECT * FROM certificates WHERE ${where} LIMIT 1`, [certId]);
    if (!rows[0]) return null;
    const mapped = await attachMediaToCertificates(rows, conn);
    return mapped[0];
}

function sanitizeHttpUrl(url) {
    if (!url || typeof url !== 'string') return '';
    const trimmed = url.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return '';
}

function sanitizeAttachmentUrl(url) {
    if (!url || typeof url !== 'string') return '';
    if (
        url.startsWith('http://') ||
        url.startsWith('https://') ||
        url.startsWith('/uploads/') ||
        url.startsWith('/b2/')
    ) {
        return url;
    }
    return '';
}

function normalizeAttachmentRecord(att) {
    let key = att?.key ? String(att.key) : '';
    let url = sanitizeAttachmentUrl(att?.url);
    if (!key && url.includes('/b2/')) {
        key = url.slice(url.indexOf('/b2/') + 4).split('?')[0];
    }
    if (key && !process.env.B2_PUBLIC_URL) {
        url = `/b2/${key}`;
    }
    const type = att?.type === 'video' || att?.type === 'document' ? att.type : 'image';
    return {
        key: key || null,
        url,
        type,
        fileName: att?.fileName ? String(att.fileName).slice(0, 255) : '',
        mimeType: att?.mimeType ? String(att.mimeType).slice(0, 128) : ''
    };
}

async function createCertificateWithAttachments(cert, attachments = []) {
    const ownerRole = cert.ownerRole === 'FACULTY' ? 'FACULTY' : 'STUDENT';
    const categorySlug = slugifyCategory(cert.categorySlug || cert.type || cert.category);

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        await conn.execute(
            `INSERT INTO certificates (
                id, student_id, owner_role, title, organizer, category, category_slug, type,
                achievement_level, reference_link, academic_year,
                from_date, to_date, description, extra_fields, upload_date, verified, is_deleted
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE)`,
            [
                cert.id,
                cert.studentId,
                ownerRole,
                cert.title,
                cert.organizer || '',
                cert.category,
                categorySlug,
                cert.type,
                cert.achievementLevel || '',
                sanitizeHttpUrl(cert.referenceLink),
                cert.academicYear || '',
                cert.fromDate,
                cert.toDate,
                cert.description || '',
                cert.extraFields ? JSON.stringify(cert.extraFields) : null,
                toMysqlDate(cert.uploadDate),
                Boolean(cert.verified)
            ]
        );

        for (let i = 0; i < attachments.length; i++) {
            const att = attachments[i];
            const { key, url: cleanUrl, type, fileName, mimeType } = normalizeAttachmentRecord(att);
            if (!cleanUrl || !att?.id) continue;
            await conn.execute(
                `INSERT INTO attachments (
                    id, certificate_id, owner_role, category_slug, url, object_key, file_name, mime_type, type, sort_order
                )
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   owner_role = VALUES(owner_role),
                   category_slug = VALUES(category_slug),
                   url = VALUES(url),
                   object_key = COALESCE(VALUES(object_key), object_key),
                   file_name = IF(VALUES(file_name) <> '', VALUES(file_name), file_name),
                   mime_type = IF(VALUES(mime_type) <> '', VALUES(mime_type), mime_type),
                   type = VALUES(type),
                   sort_order = VALUES(sort_order)`,
                [att.id, cert.id, ownerRole, categorySlug, cleanUrl, key, fileName, mimeType, type, i]
            );
        }

        const created = await getCertificateById(cert.id, { conn });
        await conn.commit();
        return created;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

async function updateCertificateWithAttachments(certId, updates, attachments) {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const categorySlug =
            updates.categorySlug || updates.type || updates.category
                ? slugifyCategory(updates.categorySlug || updates.type || updates.category)
                : null;

        const [result] = await conn.execute(
            `UPDATE certificates SET
                title = COALESCE(?, title),
                organizer = COALESCE(?, organizer),
                category = COALESCE(?, category),
                category_slug = COALESCE(?, category_slug),
                type = COALESCE(?, type),
                achievement_level = COALESCE(?, achievement_level),
                reference_link = COALESCE(?, reference_link),
                academic_year = COALESCE(?, academic_year),
                from_date = COALESCE(?, from_date),
                to_date = COALESCE(?, to_date),
                description = COALESCE(?, description),
                extra_fields = COALESCE(?, extra_fields),
                verified = COALESCE(?, verified),
                updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ? AND is_deleted = FALSE`,
            [
                updates.title ?? null,
                updates.organizer ?? null,
                updates.category ?? null,
                categorySlug,
                updates.type ?? null,
                updates.achievementLevel ?? null,
                updates.referenceLink !== undefined ? sanitizeHttpUrl(updates.referenceLink) : null,
                updates.academicYear ?? null,
                updates.fromDate ?? null,
                updates.toDate ?? null,
                updates.description ?? null,
                updates.extraFields !== undefined ? JSON.stringify(updates.extraFields) : null,
                updates.verified !== undefined ? Boolean(updates.verified) : null,
                certId
            ]
        );

        if (result.affectedRows === 0) {
            await conn.rollback();
            return null;
        }

        const [certRows] = await conn.execute(
            'SELECT owner_role, category_slug FROM certificates WHERE id = ? LIMIT 1',
            [certId]
        );
        const currentOwnerRole = certRows[0]?.owner_role || 'STUDENT';
        const currentCatSlug = certRows[0]?.category_slug || 'general';

        if (Array.isArray(attachments)) {
            const [prevAttRows] = await conn.execute(
                'SELECT object_key FROM attachments WHERE certificate_id = ? AND object_key IS NOT NULL',
                [certId]
            );
            const nextKeys = new Set(
                attachments.map(a => normalizeAttachmentRecord(a).key).filter(Boolean)
            );
            const removedKeys = prevAttRows
                .map(r => r.object_key)
                .filter(k => k && !nextKeys.has(k));

            await conn.execute('DELETE FROM attachments WHERE certificate_id = ?', [certId]);
            for (let i = 0; i < attachments.length; i++) {
                const att = attachments[i];
                const { key, url: cleanUrl, type, fileName, mimeType } = normalizeAttachmentRecord(att);
                if (!cleanUrl || !att?.id) continue;
                await conn.execute(
                    `INSERT INTO attachments (
                        id, certificate_id, owner_role, category_slug, url, object_key, file_name, mime_type, type, sort_order
                    )
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [att.id, certId, currentOwnerRole, currentCatSlug, cleanUrl, key, fileName, mimeType, type, i]
                );
            }
            const updated = await getCertificateById(certId, { conn });
            await conn.commit();
            if (updated) updated._removedKeys = removedKeys;
            return updated;
        } else if (categorySlug) {
            await conn.execute(
                'UPDATE attachments SET category_slug = ? WHERE certificate_id = ?',
                [currentCatSlug, certId]
            );
        }

        const updated = await getCertificateById(certId, { conn });
        await conn.commit();
        return updated;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

async function verifyCertificate(certId, verified, verifierId) {
    const isVerified = Boolean(verified);
    let safeVerifierId = null;
    if (isVerified && verifierId) {
        const verifier = await getUserById(verifierId);
        safeVerifierId = verifier ? verifier.id : null;
    }
    const [result] = await pool.execute(
        `UPDATE certificates
         SET verified = ?,
             verified_by = ?,
             verified_at = IF(?, NOW(3), NULL),
             updated_at = CURRENT_TIMESTAMP(3)
         WHERE id = ? AND is_deleted = FALSE`,
        [isVerified, safeVerifierId, isVerified, certId]
    );
    if (result.affectedRows === 0) return null;
    return getCertificateById(certId);
}

async function softDeleteCertificate(certId) {
    const [existingRows] = await pool.execute(
        'SELECT id, student_id FROM certificates WHERE id = ? AND is_deleted = FALSE LIMIT 1',
        [certId]
    );
    if (!existingRows[0]) return null;

    const [attRows] = await pool.execute(
        'SELECT object_key FROM attachments WHERE certificate_id = ? AND object_key IS NOT NULL',
        [certId]
    );

    await pool.execute(
        'UPDATE certificates SET is_deleted = TRUE, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?',
        [certId]
    );
    return {
        ...existingRows[0],
        objectKeys: attRows.map(r => r.object_key).filter(Boolean)
    };
}

async function findActiveAttachmentByKey(objectKey) {
    const [rows] = await pool.execute(
        `SELECT a.id, a.object_key, a.file_name, a.mime_type, c.owner_role, c.student_id
         FROM attachments a
         INNER JOIN certificates c ON c.id = a.certificate_id
         WHERE a.object_key = ? AND c.is_deleted = FALSE
         LIMIT 1`,
        [objectKey]
    );
    return rows[0] || null;
}

async function findActiveAttachmentByLocalUrl(localUrl) {
    const [rows] = await pool.execute(
        `SELECT a.id, c.owner_role, c.student_id
         FROM attachments a
         INNER JOIN certificates c ON c.id = a.certificate_id
         WHERE a.url = ? AND c.is_deleted = FALSE
         LIMIT 1`,
        [localUrl]
    );
    return rows[0] || null;
}

const SECTOR_CATEGORY_SLUGS = {
    'Co-curricular Activities': [
        'paper-publication-in-journal', 'paper-presentations-in-conferences', 'hackathon', 'nptel',
        'youtube-videos', 'short-term-training-programs', 'project-expo', 'internship', 'workshops',
        'seminars', 'industrial-visit', 'skill-certifications', 'coding-competitions',
        'prototyping-competitions', 'online-courses', 'tech-talks', 'webinars'
    ],
    'Extracurricular Activities': [
        'sports', 'dance', 'photography', 'creative-writing', 'painting', 'pencil-art', 'poetry',
        'group-discussions', 'essay-writing', 'rangoli', 'public-speaking', 'volunteering',
        'event-management', 'music', 'yoga', 'film-ad-making', 'drama', 'social-service',
        'community-outreach', 'singing'
    ],
    'Research & Publications': [
        'journal-publication', 'presenter-attendee', 'books-published', 'book-chapter', 'patent'
    ],
    'FDP, Workshops & Seminars': [
        'seminar-attended', 'workshop-attended', 'fdp-attended',
        'fdp-conducted', 'workshop-conducted', 'seminar-conducted'
    ],
    'Certifications & Achievements': [
        'achievements', 'nptel'
    ]
};

async function queryAttachmentsForBulkDownload({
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
} = {}) {
    const conditions = ['c.is_deleted = FALSE'];
    const params = [];
    if (ownerRole && (ownerRole === 'STUDENT' || ownerRole === 'FACULTY')) {
        conditions.push('c.owner_role = ?');
        params.push(ownerRole);
    }
    if (sector && sector !== 'ALL') {
        const slugs = SECTOR_CATEGORY_SLUGS[sector];
        if (slugs && slugs.length > 0) {
            const ph = slugs.map(() => '?').join(', ');
            conditions.push(`(c.category = ? OR c.category_slug IN (${ph}))`);
            params.push(sector, ...slugs);
        } else {
            conditions.push('c.category = ?');
            params.push(sector);
        }
    }
    if (categorySlug && categorySlug !== 'all' && categorySlug !== 'ALL') {
        conditions.push('(c.category_slug = ? OR c.type = ? OR c.category = ?)');
        params.push(slugifyCategory(categorySlug), categorySlug, categorySlug);
    }
    if (year && year !== 'ALL') {
        conditions.push('u.year LIKE ?');
        params.push(`%${year}%`);
    }
    if (branch && branch !== 'ALL') {
        conditions.push('(u.branch = ? OR u.department = ?)');
        params.push(branch, branch);
    }
    if (search && String(search).trim()) {
        const like = `%${String(search).trim()}%`;
        conditions.push('(u.name LIKE ? OR u.roll_number LIKE ? OR u.faculty_id LIKE ? OR c.title LIKE ?)');
        params.push(like, like, like, like);
    }
    if (userId) {
        conditions.push('c.student_id = ?');
        params.push(userId);
    }
    if (verified === true || verified === false) {
        conditions.push('c.verified = ?');
        params.push(verified);
    }
    if (fromDate) {
        conditions.push('c.from_date >= ?');
        params.push(fromDate);
    }
    if (toDate) {
        conditions.push('c.from_date <= ?');
        params.push(toDate);
    }

    const [rows] = await pool.execute(
        `SELECT
            a.id AS attachment_id,
            a.url,
            a.object_key,
            a.file_name,
            a.type AS attachment_type,
            c.id AS certificate_id,
            c.title AS certificate_title,
            c.owner_role,
            c.category_slug,
            u.roll_number,
            u.faculty_id,
            u.name AS owner_name
         FROM attachments a
         INNER JOIN certificates c ON c.id = a.certificate_id
         INNER JOIN users u ON u.id = c.student_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY c.owner_role ASC, c.category_slug ASC, u.roll_number ASC, a.sort_order ASC`,
        params
    );
    return rows;
}

// --- OTP CHALLENGES ---
async function createOtpChallenge({ challengeId, accountType, accountKey, email, otpHash, profile, ttlSeconds = 300 }) {
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    await pool.execute(
        `INSERT INTO otp_challenges (
            challenge_id, account_type, account_key, email, otp_hash, profile_json, expires_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
            challengeId,
            accountType,
            accountKey,
            email.toLowerCase(),
            otpHash,
            profile ? JSON.stringify(profile) : null,
            expiresAt
        ]
    );
    return { challengeId, expiresAt };
}

async function getLatestOtpForEmail(email) {
    const [rows] = await pool.execute(
        `SELECT * FROM otp_challenges WHERE LOWER(email) = LOWER(?) ORDER BY created_at DESC LIMIT 1`,
        [email]
    );
    return rows[0] || null;
}

async function getOtpChallenge(challengeId) {
    const [rows] = await pool.execute(
        `SELECT * FROM otp_challenges WHERE challenge_id = ? LIMIT 1`,
        [challengeId]
    );
    return rows[0] || null;
}

async function incrementOtpAttempt(challengeId) {
    await pool.execute(
        `UPDATE otp_challenges SET attempts = attempts + 1 WHERE challenge_id = ?`,
        [challengeId]
    );
}

async function consumeOtpChallenge(challengeId) {
    await pool.execute(
        `UPDATE otp_challenges SET consumed_at = NOW(3) WHERE challenge_id = ?`,
        [challengeId]
    );
}

// --- VALID ACCOUNTS ---
async function findValidAdmin(email) {
    const [rows] = await pool.execute(
        `SELECT * FROM valid_accounts WHERE account_type = 'ADMIN' AND LOWER(email) = LOWER(?) LIMIT 1`,
        [email]
    );
    return rows[0] || null;
}

async function findValidStudent(rollNumber) {
    const [rows] = await pool.execute(
        `SELECT * FROM valid_accounts WHERE account_type = 'STUDENT' AND UPPER(roll_number) = UPPER(?) LIMIT 1`,
        [rollNumber]
    );
    return rows[0] || null;
}

async function findValidFaculty(facultyId) {
    const [rows] = await pool.execute(
        `SELECT * FROM valid_accounts WHERE account_type = 'FACULTY' AND UPPER(faculty_id) = UPPER(?) LIMIT 1`,
        [facultyId]
    );
    return rows[0] || null;
}

async function upsertValidStudentAccount({ rollNumber, email, secretHash, name, department }) {
    await pool.execute(
        `INSERT INTO valid_accounts (account_type, roll_number, email, secret_hash, name, department)
         VALUES ('STUDENT', ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           secret_hash = VALUES(secret_hash),
           name = IF(VALUES(name) <> '', VALUES(name), name),
           department = IF(VALUES(department) <> '', VALUES(department), department),
           updated_at = CURRENT_TIMESTAMP(3)`,
        [rollNumber, email || null, secretHash, name || '', department || '']
    );
}

async function upsertValidFacultyAccount({ facultyId, name, email, department, designation, secretHash }) {
    await pool.execute(
        `INSERT INTO valid_accounts (account_type, faculty_id, email, secret_hash, name, department, designation)
         VALUES ('FACULTY', ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           name = IF(VALUES(name) <> '', VALUES(name), name),
           email = COALESCE(VALUES(email), email),
           department = IF(VALUES(department) <> '', VALUES(department), department),
           designation = IF(VALUES(designation) <> '', VALUES(designation), designation),
           secret_hash = IF(VALUES(secret_hash) <> '', VALUES(secret_hash), secret_hash),
           updated_at = CURRENT_TIMESTAMP(3)`,
        [facultyId, email || null, secretHash || '', name || '', department || '', designation || '']
    );
}

module.exports = {
    pool,
    toMysqlDate,
    slugifyCategory,
    splitSqlStatements,
    initSchema,
    mapUserRow,
    mapCertificateRow,
    getUserById,
    getUserRawById,
    getUserByRoll,
    getUserRawByRoll,
    getUserByFacultyId,
    getUserRawByFacultyId,
    getUserByFirebaseOrEmail,
    getUserByVerifiedEmail,
    isEmailClaimedByOtherUser,
    isFirebaseUidClaimedByOtherUser,
    createUser,
    setUserPasswordAndGoogle,
    updateAdminSecretHash,
    getUserTokenVersion,
    incrementUserTokenVersion,
    updateUserProfile,
    getUsersForRequester,
    searchStudentByRollPublic,
    sanitizeHttpUrl,
    getCertificates,
    getCertificateById,
    createCertificateWithAttachments,
    updateCertificateWithAttachments,
    verifyCertificate,
    softDeleteCertificate,
    findActiveAttachmentByKey,
    findActiveAttachmentByLocalUrl,
    queryAttachmentsForBulkDownload,
    createOtpChallenge,
    getLatestOtpForEmail,
    getOtpChallenge,
    incrementOtpAttempt,
    consumeOtpChallenge,
    findValidAdmin,
    findValidStudent,
    findValidFaculty,
    upsertValidStudentAccount,
    upsertValidFacultyAccount
};
