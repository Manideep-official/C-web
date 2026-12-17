# C-web — AWS Backend Deployment (MySQL 8 + Backblaze B2 + Firebase Google + Gmail API)

Production Express + Socket.IO backend backed by **MySQL 8** (Docker Compose on EC2), **Backblaze B2** hierarchical private storage, **Firebase Sign-In with Google**, **Google Gmail API** password recovery OTPs, and **JWT** role-based access control (`STUDENT`, `FACULTY`, `ADMIN`).

## Authentication Flow

- **Page-by-Page 2-Layer Login & Setup (`STUDENT` & `FACULTY`)**:
  1. **Page 1 (`POST /auth/verify-registry`)**: Validates Student (`Roll Number` + `AAPAR ID` from `valid_students.json`) or Faculty (`Name` + `Faculty ID` from `faculty_auth.json`) and returns a short-lived `stepToken`.
  2. **Page 2A (`POST /auth/login-password`)**: Returning users enter their personal password (+ optional Google linking).
  3. **Page 2B (`POST /auth/setup-account`)**: First-time users create a personal password and verify their Gmail with **Firebase Sign in with Google** (`firebaseIdToken`).
- **Direct Sign in with Google (`POST /auth/google`)**: Returning users with a linked Google account sign in directly via Firebase Auth.
- **Forgot Password (`POST /auth/password-reset/request` → `POST /auth/password-reset/verify`)**: Sends a 6-digit OTP to the user's verified Gmail using the **Google Gmail API** (OAuth2), then updates `password_hash`.
- **Admin Login (`POST /auth/login`)**: Validates Admin email + password.

---

## 1. Configure Firebase Sign-In with Google

1. In [Firebase Console](https://console.firebase.google.com):
   - Enable **Authentication → Sign-in method → Google**.
   - Add `c-web.duckdns.org` and `localhost` under **Authentication → Settings → Authorized domains**.
   - Copy your Firebase web config into root `.env.local` (`VITE_FIREBASE_*`).
   - Set `FIREBASE_PROJECT_ID=your-project-id` in `aws-backend/.env`.
2. **For Android APK (`@capacitor-firebase/authentication`)**:
   - In Firebase Console, add an **Android app** with package name `com.students.era` and your debug/release SHA-1 fingerprint (`cd android && ./gradlew signingReport`).
   - Download `google-services.json` into `android/app/google-services.json` and rebuild the APK.

## 2. Configure Google Gmail API (Forgot Password OTPs Only)

1. In [Google Cloud Console](https://console.cloud.google.com) (same project or new project):
   - Enable the **Gmail API**.
   - Under **OAuth consent screen**, configure External (add yourself as a Test User while in testing, or publish the app for public users).
   - Under **Credentials → Create OAuth client ID → Web application**:
     - Add Authorized redirect URI: `https://developers.google.com/oauthplayground`
     - Copy `Client ID` and `Client secret`.
2. Get a `refresh_token`:
   - Open [OAuth 2.0 Playground](https://developers.google.com/oauthplayground).
   - Click the gear icon (top right) → check **Use your own OAuth credentials** → paste your `Client ID` and `Client secret`.
   - Select scope: `https://www.googleapis.com/auth/gmail.send` → **Authorize APIs** → sign in with your Gmail sender account → **Exchange authorization code for tokens** → copy `Refresh token`.
3. Set in `aws-backend/.env`:
   ```env
   GMAIL_CLIENT_ID=xxxx.apps.googleusercontent.com
   GMAIL_CLIENT_SECRET=GOCSPX-xxxx
   GMAIL_REFRESH_TOKEN=1//xxxx
   GMAIL_SENDER_EMAIL=your-sender@gmail.com
   GMAIL_SENDER_NAME=C-web Portal
   ```

## 3. Configure Backblaze B2 (Private Bucket) & Deploy

See `aws-backend/.env.example`, copy `valid_students.json` and `faculty_auth.json` into `~/C-web/aws-backend/data/`, and run:
```bash
cd ~/C-web && git pull
cd aws-backend
cp -n .env.example .env
nano .env
./deploy-ec2.sh
```
Verify:
```bash
curl https://c-web.duckdns.org/health
```

---

## 4. Private Admin Dashboard (`https://c-web-admin.octoide.in`) via Cloudflare Tunnel + Zero Trust Access

Admin routes (`/auth/login` and `/admin/*`) are blocked (`404`) on `c-web.duckdns.org` in `nginx.conf` and exposed **only** on `127.0.0.1:8080` through a Cloudflare Tunnel.

1. **Build the Admin-only frontend bundle locally (excludes Student/Faculty tabs & keeps Admin out of mobile APKs):**
   ```bash
   npm run build:admin
   # Copy dist-admin/ to EC2: /var/www/c-web-admin/
   ```
2. **Create a Cloudflare Tunnel (`octoide.in`):**
   - In Cloudflare Zero Trust → **Networks → Tunnels → Create a tunnel** (`Cloudflared`), name it `cweb-admin`.
   - Copy the tunnel token into `aws-backend/.env` as `CLOUDFLARE_TUNNEL_TOKEN=...`.
   - Under **Public Hostname**, route `c-web-admin.octoide.in` → Service Type `HTTP`, URL `127.0.0.1:8080`.
3. **Protect with Cloudflare Access:**
   - In Cloudflare Zero Trust → **Access → Applications → Add an application → Self-hosted** for `c-web-admin.octoide.in`.
   - Add an **Allow** policy with your college authority emails (Google SSO or One-Time PIN).
   - Copy the **Application Audience (AUD) Tag** and your **Team Domain** (e.g. `octoide`) into `aws-backend/.env`:
     ```env
     ADMIN_URL=https://c-web-admin.octoide.in
     CF_ACCESS_TEAM_DOMAIN=octoide
     CF_ACCESS_AUD=<your-aud-tag>
     CF_ACCESS_REQUIRED=true
     ```
4. **Update EC2 Nginx & restart Docker stack:**
   ```bash
   sudo cp ~/C-web/aws-backend/nginx.conf /etc/nginx/sites-available/c-web
   sudo nginx -t && sudo systemctl reload nginx
   cd ~/C-web/aws-backend && ./deploy-ec2.sh
   ```
