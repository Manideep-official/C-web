const jwt = require('jsonwebtoken');

const GOOGLE_CERTS_URL =
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts = null;
let certsExpiresAt = 0;

function getFirebaseProjectId() {
    return (
        process.env.FIREBASE_PROJECT_ID ||
        process.env.VITE_FIREBASE_PROJECT_ID ||
        ''
    ).trim().replace(/^["']|["']$/g, '');
}

function isFirebaseAuthConfigured() {
    const pid = getFirebaseProjectId();
    return Boolean(pid && !pid.includes('your-project'));
}

async function fetchGoogleCerts() {
    if (cachedCerts && Date.now() < certsExpiresAt) {
        return cachedCerts;
    }
    const res = await fetch(GOOGLE_CERTS_URL);
    if (!res.ok) {
        throw new Error(`Failed to fetch Google Firebase public keys (${res.status})`);
    }
    const cacheControl = res.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
    cachedCerts = await res.json();
    certsExpiresAt = Date.now() + Math.max(60, maxAgeSec - 30) * 1000;
    return cachedCerts;
}

async function verifyFirebaseIdToken(idToken, { fetchCerts = fetchGoogleCerts } = {}) {
    if (!idToken || typeof idToken !== 'string') {
        const err = new Error('Firebase Google ID token is required.');
        err.statusCode = 400;
        throw err;
    }

    const projectId = getFirebaseProjectId();
    if (!isFirebaseAuthConfigured()) {
        const err = new Error('FIREBASE_PROJECT_ID is not configured on the server.');
        err.statusCode = 503;
        throw err;
    }

    const decodedHeader = jwt.decode(idToken, { complete: true });
    const kid = decodedHeader?.header?.kid;
    if (!kid || decodedHeader?.header?.alg !== 'RS256') {
        const err = new Error('Invalid Firebase ID token header.');
        err.statusCode = 401;
        throw err;
    }

    const certs = await fetchCerts();
    const cert = certs?.[kid];
    if (!cert) {
        const err = new Error('Firebase signing key not found.');
        err.statusCode = 401;
        throw err;
    }

    let payload;
    try {
        payload = jwt.verify(idToken, cert, {
            algorithms: ['RS256'],
            audience: projectId,
            issuer: `https://securetoken.google.com/${projectId}`
        });
    } catch (verifyErr) {
        const err = new Error('Invalid or expired Google Sign-In token.');
        err.statusCode = 401;
        throw err;
    }

    if (!payload?.sub || !payload?.email) {
        const err = new Error('Google account email is missing from Firebase token.');
        err.statusCode = 401;
        throw err;
    }
    if (payload.email_verified !== true) {
        const err = new Error('Your Google account email must be verified.');
        err.statusCode = 401;
        throw err;
    }

    return {
        uid: payload.sub,
        email: String(payload.email).trim().toLowerCase(),
        name: payload.name ? String(payload.name).trim() : '',
        emailVerified: true
    };
}

module.exports = {
    getFirebaseProjectId,
    isFirebaseAuthConfigured,
    verifyFirebaseIdToken
};
