const crypto = require('crypto');

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GMAIL_SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

let cachedAccessToken = '';
let accessTokenExpiresAt = 0;

function cleanEnv(val) {
    if (!val) return '';
    return String(val).trim().replace(/^["']|["']$/g, '');
}

function getGmailConfig() {
    return {
        clientId: cleanEnv(process.env.GMAIL_CLIENT_ID),
        clientSecret: cleanEnv(process.env.GMAIL_CLIENT_SECRET),
        refreshToken: cleanEnv(process.env.GMAIL_REFRESH_TOKEN),
        senderEmail: cleanEnv(process.env.GMAIL_SENDER_EMAIL),
        senderName: cleanEnv(process.env.GMAIL_SENDER_NAME) || 'C-web Portal'
    };
}

function isGmailApiConfigured() {
    const cfg = getGmailConfig();
    return Boolean(
        cfg.clientId &&
        cfg.clientSecret &&
        cfg.refreshToken &&
        cfg.senderEmail &&
        !cfg.clientId.includes('your_')
    );
}

function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function maskEmail(email) {
    const clean = String(email || '').trim();
    const [local, domain] = clean.split('@');
    if (!local || !domain) return clean;
    if (local.length <= 2) return `${local[0] || '*'}***@${domain}`;
    return `${local.slice(0, 2)}${'*'.repeat(Math.min(5, local.length - 2))}@${domain}`;
}

function generateNumericOtp(digits = 6) {
    const min = 10 ** (digits - 1);
    const max = 10 ** digits;
    return String(crypto.randomInt(min, max));
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function encodeBase64Url(input) {
    return Buffer.from(input, 'utf8')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
}

function buildRawMimeMessage({ fromName, fromEmail, toEmail, subject, htmlBody }) {
    const headers = [
        `From: "${fromName.replace(/"/g, '')}" <${fromEmail}>`,
        `To: ${toEmail}`,
        `Subject: =?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`,
        'MIME-Version: 1.0',
        'Content-Type: text/html; charset="UTF-8"',
        'Content-Transfer-Encoding: 8bit',
        '',
        htmlBody
    ];
    return encodeBase64Url(headers.join('\r\n'));
}

async function getGmailAccessToken() {
    if (cachedAccessToken && Date.now() < accessTokenExpiresAt) {
        return cachedAccessToken;
    }

    const cfg = getGmailConfig();
    const body = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: cfg.refreshToken,
        grant_type: 'refresh_token'
    });

    const res = await fetch(OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
    });

    if (!res.ok) {
        const text = await res.text().catch(() => '');
        console.error('  ❌ Google OAuth2 token error:', res.status, text);
        const err = new Error('Gmail API OAuth2 token refresh failed. Check GMAIL_CLIENT_ID / SECRET / REFRESH_TOKEN.');
        err.statusCode = 502;
        throw err;
    }

    const data = await res.json();
    cachedAccessToken = data.access_token;
    const expiresInSec = Number(data.expires_in) || 3600;
    accessTokenExpiresAt = Date.now() + Math.max(60, expiresInSec - 60) * 1000;
    return cachedAccessToken;
}

async function sendPasswordResetOtpEmail({ toEmail, recipientName, otp, roleLabel }) {
    if (!isGmailApiConfigured()) {
        if (process.env.OTP_DEV_ECHO === 'true' && process.env.NODE_ENV !== 'production') {
            console.log(`  📧 [DEV RESET OTP ECHO] ${toEmail} (${roleLabel}): ${otp}`);
            return { delivered: false, devOtp: otp };
        }
        const err = new Error(
            'Google Gmail API is not configured on the server (set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, and GMAIL_SENDER_EMAIL).'
        );
        err.statusCode = 503;
        throw err;
    }

    const cfg = getGmailConfig();
    const safeName = escapeHtml(recipientName || 'User');
    const safeRole = escapeHtml(roleLabel || 'User');
    const htmlBody = `
        <div style="font-family: Inter, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; background: #ffffff;">
            <div style="margin-bottom: 16px;">
                <span style="display:inline-block; background:#EC691F; color:#ffffff; font-weight:800; font-size:18px; padding:8px 14px; border-radius:10px;">C-web</span>
            </div>
            <h2 style="margin:0 0 8px; color:#18181b; font-size:20px;">Password Reset Verification Code</h2>
            <p style="margin:0 0 18px; color:#52525b; font-size:14px; line-height:1.5;">
                Hello ${safeName}, use this OTP to reset your <strong>${safeRole}</strong> password on C-web:
            </p>
            <div style="background:#FFF4EC; border:1px solid #FAD4BD; border-radius:12px; padding:18px; text-align:center; margin-bottom:18px;">
                <span style="font-family: monospace; font-size:32px; font-weight:900; letter-spacing:8px; color:#B8490D;">${escapeHtml(otp)}</span>
            </div>
            <p style="margin:0; color:#64748b; font-size:12px;">
                This code expires in <strong>5 minutes</strong>. If you did not request a password reset, ignore this email.
            </p>
        </div>
    `;

    const accessToken = await getGmailAccessToken();
    const raw = buildRawMimeMessage({
        fromName: cfg.senderName,
        fromEmail: cfg.senderEmail,
        toEmail,
        subject: `${otp} is your C-web password reset OTP`,
        htmlBody
    });

    const response = await fetch(GMAIL_SEND_URL, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ raw })
    });

    if (!response.ok) {
        const errText = await response.text().catch(() => '');
        console.error('  ❌ Gmail API send error:', response.status, errText);
        const err = new Error('Failed to send OTP via Google Gmail API.');
        err.statusCode = 502;
        throw err;
    }

    return { delivered: true };
}

module.exports = {
    getGmailConfig,
    isGmailApiConfigured,
    isValidEmail,
    maskEmail,
    generateNumericOtp,
    buildRawMimeMessage,
    sendPasswordResetOtpEmail
};
