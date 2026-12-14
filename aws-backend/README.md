# C-web — AWS Backend Deployment (MySQL 8 + Backblaze B2 + Brevo OTP)

Production Express + Socket.IO backend backed by **MySQL 8** (Docker Compose on EC2), **Backblaze B2** hierarchical private storage, **Brevo Gmail OTP 2FA**, and **JWT** role-based access control (`STUDENT`, `FACULTY`, `ADMIN`).

## Features & Security

- **3-Role Auth + Gmail OTP 2FA**:
  - **Student (`POST /auth/otp/request` → `/auth/otp/verify`)**: Validates `rollNumber` + `aaparId` against `valid_accounts`, sends a 6-digit OTP to the student's Gmail via Brevo (5-minute TTL, 5 max attempts, 60-second resend cooldown), and issues a signed `STUDENT` JWT.
  - **Faculty (`POST /auth/otp/request` → `/auth/otp/verify`)**: Validates `name` + `facultyId` against `faculty_auth.json` (seeded into `valid_accounts`), sends a 6-digit OTP to the faculty member's Gmail via Brevo, and issues a signed `FACULTY` JWT.
  - **Admin (`POST /auth/login`)**: Validates Admin email + password and issues an `ADMIN` JWT.
- **Hierarchical Backblaze B2 Folder Tree**:
  - Student uploads: `student/<category-slug>/<rollNumber>/<timestamp>-<uuid>.<ext>`
  - Faculty uploads: `faculty/<category-slug>/<facultyId>/<timestamp>-<uuid>.<ext>`
  - Supports Images, Videos, PDF, DOC/DOCX, and XLS/XLSX up to **25 MB** (`20 MB` in Faculty UI).
  - Bucket remains **Private**—reads use short-lived presigned `GetObjectCommand` URLs and `/b2/*`.
- **Admin Bulk Download (`GET /admin/bulk-download`)**:
  - Streams a `.zip` directly from private Backblaze B2 organized as `<student|faculty>/<category-slug>/<id_name>/...`.

---

## 1. Configure Brevo for Gmail OTP

1. Sign up at [brevo.com](https://www.brevo.com) (300 free emails/day, no custom domain required).
2. Verify your sender email under **Senders & IP → Senders** (your Gmail address or domain email).
3. Create an API key under **SMTP & API → API Keys**.
4. Set in `aws-backend/.env`:
   ```env
   BREVO_API_KEY=xkeysib-...
   BREVO_SENDER_EMAIL=your-verified-sender@gmail.com
   BREVO_SENDER_NAME=C-web Portal
   ```

## 2. Configure Backblaze B2 (Private Bucket)

1. Create a **Private** bucket in Backblaze B2 (e.g. `c-web-certificates`).
2. Under **Bucket Settings → CORS**, enable **Share everything in this bucket with every origin** for **B2 Native and S3 Compatible API** (or add `s3_put`, `s3_get`, `s3_head`).
3. Create an Application Key with Read & Write access to that bucket and set in `aws-backend/.env`:
   ```env
   B2_KEY_ID=005xxxxxxxxxxxxxxxxxxxxxx
   B2_APPLICATION_KEY=K005xxxxxxxxxxxxxxxxxxxxxxxxxxx
   B2_BUCKET_NAME=your-bucket-name
   B2_REGION=us-east-005
   B2_ENDPOINT=https://s3.us-east-005.backblazeb2.com
   B2_PUBLIC_URL=
   MAX_UPLOAD_MB=25
   ```

## 3. Seed Data (`valid_students.json` & `faculty_auth.json`)

Place both files in `~/C-web/aws-backend/data/` on EC2:
- `valid_students.json` — Student Roll Numbers / AAPAR IDs + Admin accounts
- `faculty_auth.json` — Faculty IDs & Names (see `aws-backend/faculty_auth.example.json`)

On startup (or via `docker compose exec backend npm run seed`), both files are seeded into MySQL and existing tables are automatically migrated idempotently.

## 4. Deploy on AWS EC2

```bash
cd ~/C-web && git pull
cd aws-backend
cp -n .env.example .env
nano .env   # Fill BREVO_*, B2_*, JWT_SECRET, MYSQL_*
./deploy-ec2.sh
```
Verify:
```bash
curl https://c-web.duckdns.org/health
```
