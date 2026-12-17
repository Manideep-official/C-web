# C-web Security, Endpoint & Mobile App Audit Report

**Date:** 2026-12-17  
**Scope:** Backend (`aws-backend/`), Frontend (`App.tsx`, `components/`, `services/`), Android Capacitor App (`android/`), Infrastructure (`nginx.conf`, `docker-compose.yml`), and Legacy Files (`backend/`, root artifacts).

---

## Executive Summary

C-web already implements strong core security foundations (hashed secrets with `scrypt` + `timingSafeEqual`, RS256 Firebase ID token validation, Gmail API OTP challenges with cooldown/attempt limits, Helmet, rate limiting, and non-secret APK builds). However, this audit identified **2 Critical**, **3 High**, **7 Medium**, and **3 Low/Hygiene** issues—most urgently **unauthenticated media/verify routes**, **cross-user attachment key injection**, **name-only faculty onboarding**, **plaintext passwords cached in client IndexedDB**, and **cross-role certificate broadcasting**.

| Severity | Count | Key Themes |
|---|---:|---|
| **Critical** | 2 | Arbitrary B2 key signing (IDOR), Faculty account takeover without secret |
| **High** | 3 | Unauthenticated `/verify/:id` & `/b2/*`, global cross-role data leaks, client-side plaintext password & logout cache leak |
| **Medium** | 7 | `javascript:` link XSS, unrevoked JWTs after reset, insecure dev JWT fallback, CORS/port/CSP gaps, Android backup/R8 flags |
| **Low / Hygiene** | 3 | Legacy `backend/` with 428 plaintext credentials, UI/memo bugs, unused dependencies |

---

## 1. Critical Findings

### C1. Arbitrary Attachment Key / URL Injection (Private Bucket Read Bypass)
- **Where:** `aws-backend/server.js` (`POST /certificates` L1068, `PATCH /certificates/:id` L1113), `aws-backend/src/db.js` (`normalizeAttachmentRecord` L509–526), `aws-backend/src/b2.js` (`signCertificateAttachments` L231–244)
- **Flaw:** Clients send arbitrary `attachments[].key` and `attachments[].url` strings when creating or editing a certificate. The backend persists `object_key` without verifying that it starts with the authenticated user's folder (`student/<cat>/<roll>/` or `faculty/<cat>/<facultyId>/`), then signs any stored `object_key` with a presigned Backblaze B2 `GetObject` URL.
- **Impact:** Any logged-in user can reference another user's private B2 `object_key` in a record and receive a valid signed download URL.
- **Fix:** Validate on the server that every submitted `object_key` begins with `${ownerRole.toLowerCase()}/` and the caller's slugified `userFolder` (or store pending upload keys in MySQL during `/uploads/presign` and bind only server-issued upload tokens).

### C2. Faculty Account Takeover via Name-Only Registry Step
- **Where:** `aws-backend/server.js` (`POST /auth/verify-registry` L452–483), `aws-backend/src/seed.js` (`seedValidFaculty` L124), `aws-backend/data/faculty_auth.json`
- **Flaw:** Faculty Step 1 only verifies `facultyId` + `name` (case-insensitive string match) and checks no secret (`aws-backend/data/faculty_auth.json` stores `0` rows with a password/secret, leaving `secret_hash = ''`).
- **Impact:** Because faculty names and IDs are typically public in college directories/timetables, anyone can submit a faculty member's ID + name before first-time setup, receive a valid `stepToken`, and bind their own Gmail in `POST /auth/setup-account`.
- **Fix:** Require a faculty onboarding secret/employee PIN in `valid_accounts` **or** enforce during `setup-account` that `googleUser.email` matches the pre-approved institutional `email` recorded in `valid_accounts` for that `faculty_id`.

---

## 2. High Findings

### H1. Unauthenticated Public Endpoints Exposing Records & Private Media
- **Where:** `aws-backend/server.js`:
  - `GET /verify/:id` (L311–441)
  - `GET /b2/*` (L214–233)
  - `app.use('/uploads', express.static(...))` (L129–134)
- **Flaw:** Even though Share functionality was removed from the mobile/web UI, `/verify/:id` remains publicly accessible without JWT auth and renders full owner metadata (`name`, `rollNumber`/`facultyId`, `department`) plus live presigned B2 attachment URLs. Similarly, `GET /b2/*` redirects unauthenticated requests to 1-hour presigned B2 URLs, and `/uploads/*` serves disk fallback files publicly with `Access-Control-Allow-Origin: *`.
- **Impact:** Anyone who accesses `/verify/:id` or discovers a `/b2/*` or `/uploads/*` path can read private certificates and media without logging in.
- **Fix:** Disable or require `requireAuth` on `/verify/:id` (and remove `'View All Media (Link)'` in `FacultyDashboard.tsx:605` if public links are not desired); gate `/b2/*` and `/uploads/*` behind `requireAuth` (and update `CachedMedia.tsx` / `App.tsx` to send `Authorization: Bearer <token>` or use pre-signed URLs from authenticated API responses).

### H2. Cross-Role Data Overexposure (`/bootstrap`, `/certificates`, WebSocket Broadcasts)
- **Where:** `aws-backend/server.js` (L158–164, L198–209, L953–960, L1008–1021), `aws-backend/src/db.js` (`getUsersForRequester` L439–443)
- **Flaw:** Every authenticated user—including every Student—receives **all non-deleted certificates across both Students and Faculty** (including faculty patents, books, seminar evidence, and signed attachment URLs) in `GET /bootstrap`, `GET /certificates`, WebSocket `sync_state`, and global `io.emit('db_delta', ...)` broadcasts.
- **Impact:** Students can inspect every faculty member's private uploads via API/WebSocket inspection, and payload sizes grow linearly with total college-wide records.
- **Fix:** Scope queries and socket rooms by role:
  - `STUDENT`: own certificates + dedicated search endpoint for student-only records (`owner_role = 'STUDENT'`) when looking up a peer roll number.
  - `FACULTY`: own certificates (`owner_role = 'FACULTY'` & `student_id = req.user.sub`).
  - `ADMIN`: full access; emit `db_delta` / `cert_deleted` only to `role:ADMIN` and `user:<ownerId>`.

### H3. Plaintext Password Stored in Client State & IndexedDB + Shared-Device Logout Leak
- **Where:** `components/Auth.tsx` (L334, L389, L428), `App.tsx` (`saveState` L220–224, `handleLogout` L330–338, `handleUpdateProfile` L411), `services/persistence.ts` (`saveState` L92–121, `clearState` L186–200)
- **Flaw:**
  1. `Auth.tsx` attaches the user's plaintext password to `user.aaparId` (`onLogin({ ...res.user, aaparId: personalPassword })`), which `App.tsx` writes unencrypted into browser/WebView IndexedDB (`CertiVault_DB`).
  2. `handleLogout()` clears the JWT token (`clearAuthToken()`), but **never clears** `users`, `certificates`, `notifications`, `STORE_STATE`, or cached files in `STORE_FILES`.
- **Impact:** On shared or compromised devices, another user logging in inherits cached data/blobs from the previous user, and raw passwords sit readable in IndexedDB.
- **Fix:** Stop attaching passwords to `user.aaparId`; call `clearState()`, clear IndexedDB `STORE_FILES`, and reset React state (`users`, `certificates`, `notifications`) inside `handleLogout()`.

---

## 3. Medium Findings (Backend, Web & Mobile)

### M1. Stored `javascript:` URI Risk in `referenceLink`
- **Where:** `components/StudentDashboard.tsx` (L926), `aws-backend/server.js` (L1059, L1101)
- **Flaw:** `referenceLink` is saved verbatim and rendered directly in `<a href={selectedCert.referenceLink}>` without URL protocol sanitization.
- **Fix:** Enforce `https://` or `http://` schemes on both backend (`POST`/`PATCH /certificates`) and frontend before rendering links.

### M2. Unrevoked JWTs After Password Reset & Endpoint Enumeration
- **Where:** `aws-backend/server.js` (`POST /auth/verify-registry` L472–514, `POST /auth/password-reset/request` L751–789, `verify` L831–895)
- **Flaw:**
  - Existing 7-day JWTs remain valid after a password reset (no `token_version` / revocation check).
  - Forgot-password and Step 1 endpoints return distinct errors (`404` vs `400` vs `maskedEmail` + `suggestedName`), enabling account-status and email-link enumeration.
- **Fix:** Add a `token_version` column on `users` checked in `requireAuth` / `socketAuthMiddleware` and incremented on password reset; return uniform reset-request responses where practical.

### M3. Dev JWT Secret Fallback & Client-Generated Certificate IDs
- **Where:** `aws-backend/src/auth.js` (`getJwtSecret` L7–15), `aws-backend/server.js` (L1044–1046), `components/StudentDashboard.tsx` (L558), `components/FacultyDashboard.tsx` (L492)
- **Flaw:** If `NODE_ENV` is not `production`, `auth.js` falls back to `'dev-insecure-jwt-secret-change-in-production'`. Also `POST /certificates` accepts client-supplied IDs generated via weak `Math.random().toString(36)`.
- **Fix:** Fail fast on startup if `JWT_SECRET` is weak/missing in any environment; always generate `crypto.randomUUID()` server-side on `POST /certificates`.

### M4. Infrastructure & Header Misconfigurations (`CORS`, Docker Port, Nginx, Helmet CSP)
- **Where:** `aws-backend/server.js` (L41, L100–103, L275, L393), `aws-backend/docker-compose.yml` (L41), `aws-backend/nginx.conf` (L5)
- **Flaw:**
  - `CORS_ORIGIN` defaults to `'*'` (`aws-backend/.env.example:5`).
  - `docker-compose.yml` publishes `3000:3000` on `0.0.0.0` instead of `127.0.0.1:3000:3000`, exposing plain HTTP port `3000` if EC2 Security Group permits it.
  - Repo `nginx.conf` only shows `listen 80;` (no TLS block or HSTS/security headers in template).
  - `server.js` loads `<script src="https://cdn.tailwindcss.com">` in `/` and `/verify/:id`, which `helmet()` default `Content-Security-Policy` blocks in browsers.
- **Fix:** Restrict `CORS_ORIGIN` to `https://c-web.duckdns.org,capacitor://localhost,http://localhost`; bind Docker port to `127.0.0.1:3000:3000`; replace CDN Tailwind on server HTML pages with small inline CSS (and remove public info pages).

### M5. Mobile App Hardening & Build Risks (`Android`)
- **Where:** `android/app/build.gradle` (L4, L21), `android/app/src/main/AndroidManifest.xml` (L5), `android/app/src/main/java/com/students/era/MainActivity.java`, `services/api.ts` (L4–21)
- **Flaw:**
  - `minifyEnabled false` in `release` buildType leaves Android Java/resource symbols unshrunk.
  - `android:allowBackup="true"` allows `adb backup` extraction of WebView localStorage (`CWEB_AUTH_TOKEN`) and IndexedDB on debuggable/unlocked setups.
  - If an APK is accidentally built without `VITE_BACKEND_URL` in `.env.local`, `Capacitor.isNativePlatform()` falls back to `API_URL = ''`, causing API calls to hit `https://localhost/...` and silently fail.
  - Legacy `namespace = "com.students.era"` and `MainActivity` package remain mismatched with `applicationId "com.c.web"`.
- **Fix:** Enable `minifyEnabled true` + `shrinkResources true` for release builds; set `android:allowBackup="false"`; throw a clear startup/build error if `VITE_BACKEND_URL` is missing when targeting native mobile; align Java package/namespace to `com.c.web`.

### M6. Orphaned Backblaze B2 Storage & Unbounded Bulk ZIP Endpoint
- **Where:** `aws-backend/src/b2.js` (`deleteB2Object` L251), `aws-backend/server.js` (`DELETE /certificates/:id` L1140, `GET /admin/bulk-download` L1230)
- **Flaw:** `deleteB2Object()` is never invoked when records are deleted or attachments replaced, causing orphaned B2 storage growth; `/admin/bulk-download` loads all matching rows and streams everything sequentially in a single HTTP request.
- **Fix:** Delete removed `object_key`s from B2 (or schedule purge after soft-delete retention) and enforce pagination/item limits on bulk ZIP exports.

### M7. Missing HTML Escaping in OTP Email Template
- **Where:** `aws-backend/src/gmail.js` (`sendPasswordResetOtpEmail` L123–132)
- **Flaw:** `recipientName` and `roleLabel` are interpolated into `htmlBody` without escaping HTML characters.
- **Fix:** Escape dynamic strings (`&`, `<`, `>`, `"`, `'`) before inserting into the HTML email template.

---

## 4. Low Findings, Dummy Pages, Bugs & Hygiene

### L1. Dummy Status Pages & Legacy Workspace Files
- **Public server info pages (`aws-backend/server.js` `GET /` L262–309, `GET /health` L238–260):** Expose infrastructure stack details (`MySQL 8`, `Backblaze B2`, `Firebase Auth`, `Gmail API`, `connectedClients`, `uptime`, `PUBLIC_URL`). Replace `/` with a minimal `200 OK` / redirect to the web app, and keep `/health` minimal (`{ status: 'ok' }`).
- **Legacy `backend/` directory & root leftovers:** `backend/` still contains `ngrok.exe`, `backend/server.js`, `backend/stress_test.js`, `backend/uploads/`, and `backend/data/valid_students.json` (**428 entries with plaintext `aaparId` / admin `password`**). Root also contains deprecated stubs (`services/cloudflare.ts`, `services/googleDrive.ts`), unused `data/db.json`, `uploads/`, `docker-compose.yml`, `start_pipeline.*`, `build_cap.bat`, `make_mobile.bat`, `metadata.json` (`CertiVault`), and unused Android `drawable/ic_launcher_background.xml` + old `splash.png` / `ic_launcher-playstore.png`. Remove unused legacy files before production handover.

### L2. UI & React Bugs Observed
1. **Student Settings `email` illusion (`components/StudentDashboard.tsx:962-975` vs `aws-backend/server.js:978`):** `profileForm` lets students edit `email` and optimistically updates local state (`App.tsx:404`), even though `PATCH /users/me` ignores `email` on the server. Make email read-only in Settings.
2. **Dead state (`components/StudentDashboard.tsx:172, 423-429`):** `tempServerUrl` and its `window.confirm` reload check remain in `StudentDashboard.tsx` with no UI input.
3. **Stale Admin Analytics memo (`components/FacultyDashboard.tsx:349, 367`):** `analyticsData` filters by `filterYear`, but `filterYear` is missing from its `useMemo` dependency array.
4. **Unauthenticated media fetch in `CachedMedia.tsx:90`:** `fetch(resolvedUrl)` omits `Authorization` headers, which will fail once `/b2/*` is locked down with `requireAuth`.

### L3. Dependency & Git Config Hygiene
- **Unused packages in root `package.json`:** `@aws-sdk/client-s3`, `recharts`, `@capacitor/share`, and `@capacitor/ios` are unused in active frontend/Android builds.
- **Outdated packages with known CVEs:** `xlsx@0.18.5` (root `package.json`) and `multer@^1.4.5-lts.1` (`aws-backend/package.json` — upgrade to `multer@2.x`). `aws-backend/package.json` description still mentions `"Brevo OTP"`.
- **Firebase key restriction (`android/app/google-services.json`):** Tracked in git; while Firebase client identifiers are public by design, ensure the Google Cloud Android API key is strictly restricted to package `com.c.web` and your release/debug SHA-1 fingerprints.

---

## Priority Remediation Checklist

1. **Immediate (Before Public Launch):** Fix **C1** (validate `object_key` ownership), **C2** (require secret/email match for Faculty Step 1), **H1** (protect/remove `/verify/:id` & gate `/b2/*`), **H2** (scope `/bootstrap`, `/certificates`, and WebSocket rooms by role), and **H3** (remove plaintext password from `user.aaparId` + clear IndexedDB on logout).
2. **Short-Term:** Fix **M1**–**M7** (sanitize `referenceLink`, add `token_version`, require strong `JWT_SECRET`, tighten `CORS_ORIGIN` & Docker `127.0.0.1:3000`, set `allowBackup="false"` & release `minifyEnabled true`, escape OTP email HTML).
3. **Cleanup:** Delete legacy `backend/` (especially plaintext `valid_students.json`) and deprecated service files (**L1**), fix the 4 UI/memo bugs (**L2**), and prune/upgrade dependencies (**L3**).
