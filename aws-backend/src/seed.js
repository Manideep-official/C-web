require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool, initSchema, toMysqlDate, slugifyCategory } = require('./db');
const { hashSecret } = require('./auth');

const DATA_DIR = process.env.DATA_DIR || './data';
const BANNED_IDS = new Set(['f1', 's1', 's2', 's3', '3fy34O3VW5hJb2DnwnKaYw2GJqz1']);

async function seedValidStudentsAndAdmins() {
    const validPath = path.join(DATA_DIR, 'valid_students.json');
    if (!fs.existsSync(validPath)) {
        console.log('  ℹ️  No valid_students.json found at', path.resolve(validPath));
        return { inserted: 0 };
    }

    const raw = await fs.promises.readFile(validPath, 'utf8');
    const records = JSON.parse(raw);
    if (!Array.isArray(records) || records.length === 0) return { inserted: 0 };

    const [existingRolls] = await pool.execute(
        'SELECT UPPER(roll_number) AS roll FROM valid_accounts WHERE roll_number IS NOT NULL'
    );
    const [existingEmails] = await pool.execute(
        'SELECT LOWER(email) AS email FROM valid_accounts WHERE email IS NOT NULL'
    );
    const rollSet = new Set(existingRolls.map(r => r.roll));
    const emailSet = new Set(existingEmails.map(e => e.email));

    const conn = await pool.getConnection();
    let inserted = 0;

    try {
        await conn.beginTransaction();
        for (const item of records) {
            if (item.email && item.password && !item.rollNumber) {
                const email = item.email.trim().toLowerCase();
                if (!email || emailSet.has(email)) continue;
                await conn.execute(
                    `INSERT IGNORE INTO valid_accounts (account_type, email, secret_hash, name, department)
                     VALUES ('ADMIN', ?, ?, ?, 'ADMIN')`,
                    [email, hashSecret(item.password.trim()), item.name || 'Administrator']
                );
                emailSet.add(email);
                inserted++;
            } else if (item.rollNumber && item.aaparId) {
                const roll = item.rollNumber.trim().toUpperCase();
                if (!roll || rollSet.has(roll)) continue;
                await conn.execute(
                    `INSERT IGNORE INTO valid_accounts (account_type, roll_number, email, secret_hash, name, department)
                     VALUES ('STUDENT', ?, ?, ?, ?, ?)`,
                    [
                        roll,
                        item.email ? item.email.trim().toLowerCase() : null,
                        hashSecret(String(item.aaparId).trim()),
                        item.name || 'Student',
                        item.department || 'Unknown'
                    ]
                );
                rollSet.add(roll);
                inserted++;
            }
        }
        await conn.commit();
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }

    if (inserted > 0) {
        console.log(`  ✅ Seeded ${inserted} student/admin account(s) from valid_students.json into MySQL.`);
    }
    return { inserted };
}

async function seedValidFaculty() {
    const facultyPath = path.join(DATA_DIR, 'faculty_auth.json');
    if (!fs.existsSync(facultyPath)) {
        console.log('  ℹ️  No faculty_auth.json found at', path.resolve(facultyPath));
        return { inserted: 0 };
    }

    const raw = await fs.promises.readFile(facultyPath, 'utf8');
    const records = JSON.parse(raw);
    if (!Array.isArray(records) || records.length === 0) return { inserted: 0 };

    const [existingFac] = await pool.execute(
        'SELECT UPPER(faculty_id) AS fid FROM valid_accounts WHERE faculty_id IS NOT NULL'
    );
    const facSet = new Set(existingFac.map(r => r.fid));

    const conn = await pool.getConnection();
    let inserted = 0;

    try {
        await conn.beginTransaction();
        for (const item of records) {
            const facId = (item.facultyId || item.faculty_id || '').trim().toUpperCase();
            const name = (item.name || '').trim();
            const rawSecret = String(item.secret || item.pin || item.password || '').trim();
            if (!facId || !name) continue;
            if (facSet.has(facId)) {
                await conn.execute(
                    `UPDATE valid_accounts
                     SET name = ?,
                         department = ?,
                         designation = ?,
                         email = COALESCE(?, email),
                         secret_hash = IF(? <> '', ?, secret_hash),
                         updated_at = CURRENT_TIMESTAMP(3)
                     WHERE account_type = 'FACULTY' AND UPPER(faculty_id) = ?`,
                    [
                        name,
                        item.department || '',
                        item.designation || '',
                        item.email ? item.email.trim().toLowerCase() : null,
                        rawSecret,
                        rawSecret ? hashSecret(rawSecret) : '',
                        facId
                    ]
                );
                continue;
            }
            await conn.execute(
                `INSERT IGNORE INTO valid_accounts (account_type, faculty_id, email, secret_hash, name, department, designation)
                 VALUES ('FACULTY', ?, ?, ?, ?, ?, ?)`,
                [
                    facId,
                    item.email ? item.email.trim().toLowerCase() : null,
                    rawSecret ? hashSecret(rawSecret) : '',
                    name,
                    item.department || '',
                    item.designation || ''
                ]
            );
            facSet.add(facId);
            inserted++;
        }
        await conn.commit();
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }

    if (inserted > 0) {
        console.log(`  ✅ Seeded ${inserted} faculty account(s) from faculty_auth.json into MySQL.`);
    }
    return { inserted };
}

async function migrateLegacyDbJson() {
    const dbPath = path.join(DATA_DIR, 'db.json');
    if (!fs.existsSync(dbPath)) return { users: 0, certificates: 0 };

    const [countRows] = await pool.execute('SELECT COUNT(*) AS cnt FROM users');
    if (countRows[0].cnt > 0) {
        return { users: 0, certificates: 0 };
    }

    let legacy;
    try {
        legacy = JSON.parse(await fs.promises.readFile(dbPath, 'utf8'));
    } catch (err) {
        console.warn('  ⚠️ Could not parse legacy db.json for migration:', err.message);
        return { users: 0, certificates: 0 };
    }

    const users = Array.isArray(legacy.users) ? legacy.users : [];
    const certs = Array.isArray(legacy.certificates) ? legacy.certificates : [];

    const conn = await pool.getConnection();
    let userCount = 0;
    let certCount = 0;
    const insertedUserIds = new Set();

    try {
        await conn.beginTransaction();
        for (const u of users) {
            if (!u?.id || BANNED_IDS.has(u.id)) continue;
            const mappedRole =
                u.rollNumber === 'ADMIN' || u.role === 'ADMIN'
                    ? 'ADMIN'
                    : u.role === 'FACULTY'
                      ? 'FACULTY'
                      : 'STUDENT';
            await conn.execute(
                `INSERT IGNORE INTO users (id, name, email, roll_number, role, mobile, department, year, branch, bio)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    u.id,
                    u.name || 'Student',
                    u.email || `${u.id}@college.edu`,
                    u.rollNumber || u.id.toUpperCase(),
                    mappedRole,
                    u.mobile || '',
                    u.department || '',
                    u.year || 'N/A',
                    u.branch || '',
                    u.bio || ''
                ]
            );
            insertedUserIds.add(u.id);
            userCount++;
        }

        for (const c of certs) {
            if (!c?.id || !c?.studentId || BANNED_IDS.has(c.studentId)) continue;
            if (!insertedUserIds.has(c.studentId)) {
                await conn.execute(
                    `INSERT IGNORE INTO users (id, name, email, roll_number, role, department, year)
                     VALUES (?, 'Student', ?, ?, 'STUDENT', 'Unknown', 'N/A')`,
                    [c.studentId, `${c.studentId}@college.edu`, c.studentId.toUpperCase()]
                );
                insertedUserIds.add(c.studentId);
            }

            const catSlug = slugifyCategory(c.type || c.category);
            await conn.execute(
                `INSERT IGNORE INTO certificates (
                    id, student_id, owner_role, title, organizer, category, category_slug, type,
                    achievement_level, reference_link, academic_year,
                    from_date, to_date, description, upload_date, verified, is_deleted
                ) VALUES (?, ?, 'STUDENT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    c.id,
                    c.studentId,
                    c.title || 'Untitled',
                    c.organizer || '',
                    c.category || 'Co-curricular Activities',
                    catSlug,
                    c.type || 'Certificate',
                    c.achievementLevel || '',
                    c.referenceLink || '',
                    c.academicYear || '',
                    c.fromDate || new Date().toISOString().split('T')[0],
                    c.toDate || new Date().toISOString().split('T')[0],
                    c.description || '',
                    toMysqlDate(c.uploadDate),
                    Boolean(c.verified),
                    Boolean(c.isDeleted)
                ]
            );

            const atts = Array.isArray(c.attachments) ? c.attachments : [];
            for (let i = 0; i < atts.length; i++) {
                const att = atts[i];
                if (!att?.id || !att?.url) continue;
                if (att.url.startsWith('blob:') || att.url.startsWith('idb://')) continue;
                await conn.execute(
                    `INSERT IGNORE INTO attachments (id, certificate_id, owner_role, category_slug, url, type, sort_order)
                     VALUES (?, ?, 'STUDENT', ?, ?, ?, ?)`,
                    [att.id, c.id, catSlug, att.url, att.type === 'video' ? 'video' : 'image', i]
                );
            }
            certCount++;
        }

        await conn.commit();
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }

    if (userCount > 0 || certCount > 0) {
        console.log(`  ✅ Migrated ${userCount} user(s) and ${certCount} certificate(s) from db.json to MySQL.`);
    }
    return { users: userCount, certificates: certCount };
}

async function runSeed() {
    await initSchema();
    await seedValidStudentsAndAdmins();
    await seedValidFaculty();
    await migrateLegacyDbJson();
}

if (require.main === module) {
    runSeed()
        .then(() => {
            console.log('  ✅ Seed complete.');
            return pool.end();
        })
        .catch((err) => {
            console.error('  ❌ Seed failed:', err);
            process.exit(1);
        });
}

module.exports = { runSeed, seedValidStudentsAndAdmins, seedValidFaculty, migrateLegacyDbJson };
