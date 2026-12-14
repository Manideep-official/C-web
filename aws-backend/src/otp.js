const crypto = require('crypto');

const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';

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

function isBrevoConfigured() {
    const apiKey = (process.env.BREVO_API_KEY || '').trim();
    const senderEmail = (process.env.BREVO_SENDER_EMAIL || '').trim();
    return Boolean(apiKey && senderEmail && !apiKey.includes('your_'));
}

async function sendOtpEmail({ toEmail, recipientName, otp, roleLabel }) {
    const apiKey = (process.env.BREVO_API_KEY || '').trim();
    const senderEmail = (process.env.BREVO_SENDER_EMAIL || '').trim();
    const senderName = (process.env.BREVO_SENDER_NAME || 'C-web Portal').trim();

    if (!isBrevoConfigured()) {
        if (process.env.OTP_DEV_ECHO === 'true' && process.env.NODE_ENV !== 'production') {
            console.log(`  📧 [DEV OTP ECHO] ${toEmail} (${roleLabel}): ${otp}`);
            return { delivered: false, devOtp: otp };
        }
        const err = new Error('Email OTP service is not configured on the server (set BREVO_API_KEY and BREVO_SENDER_EMAIL).');
        err.statusCode = 503;
        throw err;
    }

    const safeName = recipientName || 'User';
    const htmlContent = `
        <div style="font-family: Inter, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; background: #ffffff;">
            <div style="margin-bottom: 16px;">
                <span style="display:inline-block; background:#4f46e5; color:#ffffff; font-weight:800; font-size:18px; padding:8px 14px; border-radius:10px;">C-web</span>
            </div>
            <h2 style="margin:0 0 8px; color:#0f172a; font-size:20px;">Verification Code</h2>
            <p style="margin:0 0 18px; color:#475569; font-size:14px; line-height:1.5;">
                Hello ${safeName}, use this one-time verification code to complete your <strong>${roleLabel}</strong> login on C-web:
            </p>
            <div style="background:#eef2ff; border:1px solid #c7d2fe; border-radius:12px; padding:18px; text-align:center; margin-bottom:18px;">
                <span style="font-family: monospace; font-size:32px; font-weight:900; letter-spacing:8px; color:#312e81;">${otp}</span>
            </div>
            <p style="margin:0; color:#64748b; font-size:12px;">
                This code expires in <strong>5 minutes</strong>. If you did not request this login, you can safely ignore this email.
            </p>
        </div>
    `;

    const response = await fetch(BREVO_API_URL, {
        method: 'POST',
        headers: {
            'accept': 'application/json',
            'content-type': 'application/json',
            'api-key': apiKey
        },
        body: JSON.stringify({
            sender: { name: senderName, email: senderEmail },
            to: [{ email: toEmail, name: safeName }],
            subject: `${otp} is your C-web ${roleLabel} verification code`,
            htmlContent,
            textContent: `Hello ${safeName}, your C-web ${roleLabel} verification code is ${otp}. It expires in 5 minutes.`
        })
    });

    if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        console.error('  ❌ Brevo API error:', response.status, bodyText);
        const err = new Error('Failed to send OTP email via Brevo. Please try again shortly.');
        err.statusCode = 502;
        throw err;
    }

    return { delivered: true };
}

module.exports = {
    isValidEmail,
    maskEmail,
    generateNumericOtp,
    isBrevoConfigured,
    sendOtpEmail
};
