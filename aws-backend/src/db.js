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

function splitSqlStatements(sql) {
    return sql
        .split('\n')
        .filter(line => !line.trim().startsWith('--'))
        .join('\n')
        .split(';')
        .map(stmt => stmt.trim())
        .filter(Boolean);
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
            rollNumber: row.roll_number,
            role: row.role,
            department: row.department || '',
            year: row.year || 'N/A',
            branch: row.branch || ''
        };
    }
    return {
        id: row.id,
        name: row.name,
        email: row.email,
        rollNumber: row.roll_number,
        role: row.role,
        mobile: row.mobile || '',
        department: row.department || '',
        year: row.year || 'N/A',
        branch: row.branch || '',
        bio: row.bio || ''
    };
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
        title: row.title,
        organizer: row.organizer || '',
        category: row.category,
        type: row.type,
        achievementLevel: row.achievement_level || '',
        referenceLink: row.reference_link || '',
        academicYear: row.academic_year || '',
        fromDate: row.from_date,
        toDate: row.to_date,
        description: row.description || '',
        uploadDate,
        verified: Boolean(row.verified),
        isDeleted: Boolean(row.is_deleted),
        attachments: attachments.map(a => ({
            id: a.id,
            url: a.url,
            type: a.type,
            ...(a.object_key ? { key: a.object_key } : {})
        }))
    };
}

async function getUserById(id, conn = pool) {
    const [rows] = await conn.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
    return mapUserRow(rows[0]);
}

async function getUserByRoll(rollNumber, conn = pool) {
    const [rows] = await conn.execute(
        'SELECT * FROM users WHERE UPPER(roll_number) = UPPER(?) AND role = ? LIMIT 1',
        [rollNumber, 'STUDENT']
    );
    return mapUserRow(rows[0]);
}

async function createUser(user, conn = pool) {
    await conn.execute(
        `INSERT INTO users (id, name, email, roll_number, role, mobile, department, year, branch, bio)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           name = VALUES(name),
           email = VALUES(email),
           department = VALUES(department),
           mobile = IF(VALUES(mobile) <> '', VALUES(mobile), mobile),
           year = IF(VALUES(year) <> '' AND VALUES(year) <> 'N/A', VALUES(year), year),
           branch = IF(VALUES(branch) <> '', VALUES(branch), branch),
           updated_at = CURRENT_TIMESTAMP(3)`,
        [
            user.id,
            user.name,
            user.email,
            user.rollNumber,
            user.role,
            user.mobile || '',
            user.department || '',
            user.year || 'N/A',
            user.branch || '',
            user.bio || ''
        ]
    );
    return getUserById(user.id, conn);
}

const ALLOWED_USER_FIELDS = ['name', 'email', 'mobile', 'department', 'year', 'branch', 'bio'];

async function updateUserProfile(userId, fields) {
    const sets = [];
    const values = [];

    for (const key of ALLOWED_USER_FIELDS) {
        if (fields[key] !== undefined && fields[key] !== null) {
            sets.push(`${key} = ?`);
            values.push(String(fields[key]));
        }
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
    const [rows] = await pool.execute('SELECT * FROM users ORDER BY roll_number ASC');
    const isFaculty = requester?.role === 'FACULTY';
    return rows.map(r => mapUserRow(r, { sanitize: !isFaculty && r.id !== requester?.sub }));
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

async function getCertificates({ studentId } = {}) {
    const params = [];
    let where = 'WHERE is_deleted = FALSE';
    if (studentId) {
        params.push(studentId);
        where += ' AND student_id = ?';
    }
    const [rows] = await pool.execute(
        `SELECT * FROM certificates ${where} ORDER BY upload_date DESC`,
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
    // Always store canonical non-expiring /b2/<key> path when backed by private B2
    if (key && !process.env.B2_PUBLIC_URL) {
        url = `/b2/${key}`;
    }
    return { key: key || null, url };
}

async function createCertificateWithAttachments(cert, attachments = []) {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        await conn.execute(
            `INSERT INTO certificates (
                id, student_id, title, organizer, category, type,
                achievement_level, reference_link, academic_year,
                from_date, to_date, description, upload_date, verified, is_deleted
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE)`,
            [
                cert.id,
                cert.studentId,
                cert.title,
                cert.organizer || '',
                cert.category,
                cert.type,
                cert.achievementLevel || '',
                cert.referenceLink || '',
                cert.academicYear || '',
                cert.fromDate,
                cert.toDate,
                cert.description || '',
                toMysqlDate(cert.uploadDate),
                Boolean(cert.verified)
            ]
        );

        for (let i = 0; i < attachments.length; i++) {
            const att = attachments[i];
            const { key, url: cleanUrl } = normalizeAttachmentRecord(att);
            if (!cleanUrl || !att?.id) continue;
            const attType = att.type === 'video' ? 'video' : 'image';
            await conn.execute(
                `INSERT INTO attachments (id, certificate_id, url, object_key, type, sort_order)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   url = VALUES(url),
                   object_key = COALESCE(VALUES(object_key), object_key),
                   type = VALUES(type),
                   sort_order = VALUES(sort_order)`,
                [att.id, cert.id, cleanUrl, key, attType, i]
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
        const [result] = await conn.execute(
            `UPDATE certificates SET
                title = COALESCE(?, title),
                organizer = COALESCE(?, organizer),
                category = COALESCE(?, category),
                type = COALESCE(?, type),
                achievement_level = COALESCE(?, achievement_level),
                reference_link = COALESCE(?, reference_link),
                academic_year = COALESCE(?, academic_year),
                from_date = COALESCE(?, from_date),
                to_date = COALESCE(?, to_date),
                description = COALESCE(?, description),
                verified = COALESCE(?, verified),
                updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ? AND is_deleted = FALSE`,
            [
                updates.title ?? null,
                updates.organizer ?? null,
                updates.category ?? null,
                updates.type ?? null,
                updates.achievementLevel ?? null,
                updates.referenceLink ?? null,
                updates.academicYear ?? null,
                updates.fromDate ?? null,
                updates.toDate ?? null,
                updates.description ?? null,
                updates.verified !== undefined ? Boolean(updates.verified) : null,
                certId
            ]
        );

        if (result.affectedRows === 0) {
            await conn.rollback();
            return null;
        }

        if (Array.isArray(attachments)) {
            await conn.execute('DELETE FROM attachments WHERE certificate_id = ?', [certId]);
            for (let i = 0; i < attachments.length; i++) {
                const att = attachments[i];
                const { key, url: cleanUrl } = normalizeAttachmentRecord(att);
                if (!cleanUrl || !att?.id) continue;
                const attType = att.type === 'video' ? 'video' : 'image';
                await conn.execute(
                    `INSERT INTO attachments (id, certificate_id, url, object_key, type, sort_order)
                     VALUES (?, ?, ?, ?, ?, ?)`,
                    [att.id, certId, cleanUrl, key, attType, i]
                );
            }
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

    await pool.execute(
        'UPDATE certificates SET is_deleted = TRUE, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?',
        [certId]
    );
    return existingRows[0];
}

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

async function findActiveAttachmentByKey(objectKey) {
    const [rows] = await pool.execute(
        `SELECT a.id, a.object_key
         FROM attachments a
         INNER JOIN certificates c ON c.id = a.certificate_id
         WHERE a.object_key = ? AND c.is_deleted = FALSE
         LIMIT 1`,
        [objectKey]
    );
    return rows[0] || null;
}

module.exports = {
    pool,
    toMysqlDate,
    splitSqlStatements,
    initSchema,
    mapUserRow,
    mapCertificateRow,
    getUserById,
    getUserByRoll,
    createUser,
    updateUserProfile,
    getUsersForRequester,
    getCertificates,
    getCertificateById,
    createCertificateWithAttachments,
    updateCertificateWithAttachments,
    verifyCertificate,
    softDeleteCertificate,
    findActiveAttachmentByKey,
    findValidAdmin,
    findValidStudent,
    upsertValidStudentAccount
};
