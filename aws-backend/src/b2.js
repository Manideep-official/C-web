const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const {
    B2_URL_CACHE_TTL_SECONDS,
    cacheGetString,
    cacheSetString,
    cacheDel,
    getB2UrlCacheKey
} = require('./redis');

const MAX_UPLOAD_BYTES = (Number(process.env.MAX_UPLOAD_MB) || 25) * 1024 * 1024;
const PRESIGN_GET_EXPIRES_SECONDS = Number(process.env.B2_GET_EXPIRES_SECONDS) || 7200;

const ALLOWED_MIME_TYPES = new Map([
    // Images
    ['image/jpeg', '.jpg'],
    ['image/jpg', '.jpg'],
    ['image/png', '.png'],
    ['image/webp', '.webp'],
    ['image/gif', '.gif'],
    ['image/heic', '.heic'],
    ['image/heif', '.heif'],
    // Videos
    ['video/mp4', '.mp4'],
    ['video/quicktime', '.mov'],
    ['video/webm', '.webm'],
    ['video/3gpp', '.3gp'],
    // Documents (Faculty Activity Evidence: PDF, DOC/DOCX, XLS/XLSX)
    ['application/pdf', '.pdf'],
    ['application/msword', '.doc'],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
    ['application/vnd.ms-excel', '.xls'],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx']
]);

function extractRegionFromEndpoint(endpoint) {
    if (!endpoint) return '';
    const match = endpoint.match(/s3\.([a-z0-9-]+)\.backblazeb2\.com/i);
    return match ? match[1] : '';
}

function cleanEnv(val) {
    if (!val) return '';
    return String(val).trim().replace(/^["']|["']$/g, '');
}

function getB2Config() {
    const keyId = cleanEnv(process.env.B2_KEY_ID);
    const applicationKey = cleanEnv(process.env.B2_APPLICATION_KEY);
    const bucket = cleanEnv(process.env.B2_BUCKET_NAME);
    const rawEndpoint = cleanEnv(process.env.B2_ENDPOINT).replace(/\/+$/, '');
    const region = cleanEnv(process.env.B2_REGION) || extractRegionFromEndpoint(rawEndpoint) || 'us-west-004';
    const endpoint = rawEndpoint || (region ? `https://s3.${region}.backblazeb2.com` : '');
    const publicUrl = cleanEnv(process.env.B2_PUBLIC_URL).replace(/\/+$/, '');

    return { keyId, applicationKey, bucket, region, endpoint, publicUrl };
}

function isB2Configured() {
    const cfg = getB2Config();
    return Boolean(
        cfg.keyId &&
        cfg.applicationKey &&
        cfg.bucket &&
        cfg.endpoint &&
        !cfg.keyId.includes('your_')
    );
}

let s3Client = null;
let cachedConfigKey = '';

function getB2Client() {
    if (!isB2Configured()) return null;
    const cfg = getB2Config();
    const configKey = `${cfg.endpoint}|${cfg.region}|${cfg.keyId}|${cfg.applicationKey}`;

    if (!s3Client || cachedConfigKey !== configKey) {
        s3Client = new S3Client({
            region: cfg.region,
            endpoint: cfg.endpoint,
            forcePathStyle: true,
            requestChecksumCalculation: 'WHEN_REQUIRED',
            responseChecksumValidation: 'WHEN_REQUIRED',
            credentials: {
                accessKeyId: cfg.keyId,
                secretAccessKey: cfg.applicationKey
            }
        });
        cachedConfigKey = configKey;
    }
    return { client: s3Client, config: cfg };
}

function inferMimeFromExtension(originalName) {
    const ext = path.extname(originalName || '').toLowerCase();
    for (const [mime, mappedExt] of ALLOWED_MIME_TYPES.entries()) {
        if (mappedExt === ext) return mime;
    }
    return '';
}

function validateUploadMeta(contentType, sizeBytes, originalName = '') {
    let normalizedType = (contentType || '').toLowerCase().split(';')[0].trim();
    if (!normalizedType || normalizedType === 'application/octet-stream') {
        const inferred = inferMimeFromExtension(originalName);
        if (inferred) normalizedType = inferred;
    }

    const ext = ALLOWED_MIME_TYPES.get(normalizedType);
    if (!ext) {
        const err = new Error('Unsupported file type. Allowed: JPEG, PNG, WebP, GIF, HEIC, MP4, MOV, WebM, PDF, DOC/DOCX, XLS/XLSX.');
        err.statusCode = 400;
        throw err;
    }
    if (sizeBytes !== undefined && sizeBytes !== null) {
        const numSize = Number(sizeBytes);
        if (!Number.isFinite(numSize) || numSize <= 0 || numSize > MAX_UPLOAD_BYTES) {
            const err = new Error(`File size must be between 1 byte and ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB.`);
            err.statusCode = 400;
            throw err;
        }
    }
    return { normalizedType, ext };
}

function slugifySegment(input, fallback = 'general') {
    const clean = String(input || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return clean || fallback;
}

/**
 * Hierarchical Backblaze B2 object key:
 *   student/<category-slug>/<rollNumberOrUserId>/<timestamp>-<uuid>.<ext>
 *   faculty/<category-slug>/<facultyIdOrUserId>/<timestamp>-<uuid>.<ext>
 */
function buildObjectKey({ ownerRole, category, userFolder, userId, ext, originalName }) {
    const roleFolder = ownerRole === 'FACULTY' ? 'faculty' : 'student';
    const categoryFolder = slugifySegment(category, 'general');
    const ownerFolder = slugifySegment(userFolder || userId, 'user');
    const unique = `${Date.now()}-${crypto.randomUUID()}`;
    const safeExt = ext || path.extname(originalName || '') || '.jpg';
    return `${roleFolder}/${categoryFolder}/${ownerFolder}/${unique}${safeExt}`;
}

function isKeyOwnedByUser(objectKey, ownerRole, userFolder) {
    if (!objectKey || typeof objectKey !== 'string') return false;
    if (objectKey.includes('..') || objectKey.startsWith('/')) return false;
    const parts = objectKey.split('/').filter(Boolean);
    if (parts.length < 4) return false;
    const expectedRoleFolder = ownerRole === 'FACULTY' ? 'faculty' : 'student';
    const expectedOwnerFolder = slugifySegment(userFolder, 'user');
    return parts[0] === expectedRoleFolder && parts[2] === expectedOwnerFolder;
}

function buildStoredUrl(cfg, key) {
    return cfg.publicUrl ? `${cfg.publicUrl}/${key}` : `/b2/${key}`;
}

async function createPresignedUpload({ ownerRole, category, userFolder, userId, contentType, sizeBytes, originalName }) {
    const b2 = getB2Client();
    if (!b2) return null;

    const { normalizedType, ext } = validateUploadMeta(contentType, sizeBytes, originalName);
    const key = buildObjectKey({ ownerRole, category, userFolder, userId, ext, originalName });
    const command = new PutObjectCommand({
        Bucket: b2.config.bucket,
        Key: key,
        ContentType: normalizedType
    });

    const uploadUrl = await getSignedUrl(b2.client, command, { expiresIn: 300 });
    return {
        mode: 'b2-presigned',
        uploadUrl,
        publicUrl: buildStoredUrl(b2.config, key),
        key,
        id: path.basename(key),
        expiresIn: 300
    };
}

async function uploadBufferToB2({ ownerRole, category, userFolder, userId, buffer, contentType, originalName }) {
    const b2 = getB2Client();
    if (!b2) return null;

    const { normalizedType, ext } = validateUploadMeta(contentType, buffer.length, originalName);
    const key = buildObjectKey({ ownerRole, category, userFolder, userId, ext, originalName });
    await b2.client.send(new PutObjectCommand({
        Bucket: b2.config.bucket,
        Key: key,
        Body: buffer,
        ContentType: normalizedType
    }));

    return {
        url: buildStoredUrl(b2.config, key),
        key,
        id: path.basename(key),
        size: buffer.length
    };
}

async function uploadFilePathToB2({ ownerRole, category, userFolder, userId, filePath, contentType, sizeBytes, originalName }) {
    const b2 = getB2Client();
    if (!b2) return null;

    const stat = await fs.promises.stat(filePath);
    const actualSize = Number.isFinite(Number(sizeBytes)) && Number(sizeBytes) > 0 ? Number(sizeBytes) : stat.size;
    const { normalizedType, ext } = validateUploadMeta(contentType, actualSize, originalName);
    const key = buildObjectKey({ ownerRole, category, userFolder, userId, ext, originalName });

    const stream = fs.createReadStream(filePath);
    await b2.client.send(new PutObjectCommand({
        Bucket: b2.config.bucket,
        Key: key,
        Body: stream,
        ContentLength: actualSize,
        ContentType: normalizedType
    }));

    return {
        url: buildStoredUrl(b2.config, key),
        key,
        id: path.basename(key),
        size: actualSize
    };
}

async function createPresignedGetUrl(key, expiresIn = PRESIGN_GET_EXPIRES_SECONDS) {
    const b2 = getB2Client();
    if (!b2 || !key) return null;
    if (b2.config.publicUrl) {
        return `${b2.config.publicUrl}/${key}`;
    }
    const cacheKey = getB2UrlCacheKey(key);
    const cachedUrl = await cacheGetString(cacheKey);
    if (cachedUrl) {
        return cachedUrl;
    }
    const command = new GetObjectCommand({
        Bucket: b2.config.bucket,
        Key: key
    });
    const signedUrl = await getSignedUrl(b2.client, command, { expiresIn });
    const cacheTtl = Math.max(60, Math.min(expiresIn - 300, B2_URL_CACHE_TTL_SECONDS));
    await cacheSetString(cacheKey, signedUrl, cacheTtl);
    return signedUrl;
}

async function getB2ObjectStream(key) {
    const b2 = getB2Client();
    if (!b2 || !key) return null;
    const res = await b2.client.send(new GetObjectCommand({
        Bucket: b2.config.bucket,
        Key: key
    }));
    return res.Body;
}

function extractKeyFromAttachment(att) {
    if (!att) return '';
    if (att.key) return att.key;
    if (att.url && att.url.includes('/b2/')) {
        const idx = att.url.indexOf('/b2/');
        return att.url.slice(idx + 4).split('?')[0];
    }
    return '';
}

async function signCertificateAttachments(cert) {
    if (!cert || !Array.isArray(cert.attachments) || cert.attachments.length === 0) return cert;
    if (!isB2Configured()) return cert;

    const signedAttachments = await Promise.all(
        cert.attachments.map(async (att) => {
            const key = extractKeyFromAttachment(att);
            if (!key) return att;
            const signedUrl = await createPresignedGetUrl(key);
            return signedUrl ? { ...att, url: signedUrl, key } : att;
        })
    );
    return { ...cert, attachments: signedAttachments };
}

async function signCertificateList(certs = []) {
    if (!Array.isArray(certs) || certs.length === 0 || !isB2Configured()) return certs;
    return Promise.all(certs.map(signCertificateAttachments));
}

async function deleteB2Object(key) {
    const b2 = getB2Client();
    if (!b2 || !key) return;
    await cacheDel(getB2UrlCacheKey(key));
    await b2.client.send(new DeleteObjectCommand({
        Bucket: b2.config.bucket,
        Key: key
    }));
}

module.exports = {
    MAX_UPLOAD_BYTES,
    extractRegionFromEndpoint,
    getB2Config,
    isB2Configured,
    slugifySegment,
    buildObjectKey,
    isKeyOwnedByUser,
    validateUploadMeta,
    createPresignedUpload,
    uploadBufferToB2,
    uploadFilePathToB2,
    createPresignedGetUrl,
    getB2ObjectStream,
    signCertificateAttachments,
    signCertificateList,
    deleteB2Object
};
