# C-web — AWS Backend Deployment (MySQL 8 + Backblaze B2 + JWT)

Production Express + Socket.IO backend backed by **MySQL 8** (Docker Compose on EC2) and **Backblaze B2** presigned uploads with strict per-user JWT authentication and role-based access control.

## Architecture & Security

- **Authentication (`POST /auth/login`)**: Verifies student (`rollNumber` + `aaparId`) and admin (`email` + `password`) credentials against hashed `valid_accounts` in MySQL (`scrypt` + `timingSafeEqual`) and issues a signed JWT (`Authorization: Bearer <token>`).
- **Per-User Ownership & RBAC**:
  - Students can only create, edit, and delete **their own** certificates and edit their own profile (`PATCH /users/me`). They cannot set `verified = true` or modify other students' records.
  - Faculty/Admin (`role === 'FACULTY'`) can view full student profiles, verify certificates (`PATCH /certificates/:id/verify`), update student academic records, and run Excel bulk imports (`POST /admin/bulk-import`).
  - Authenticated Socket.IO connections receive scoped updates without leaking student PII (`email`, `mobile`, `bio`) to peer students.
  - `GET /verify/:id` remains public for certificate QR/link verification.
- **Backblaze B2 Presigned Uploads (`POST /uploads/presign`)**: Backend validates JWT, MIME type, and file size, then returns a short-lived (5-minute) presigned S3-compatible Backblaze B2 `PUT` URL scoped to `certificates/<userId>/...`. B2 keys stay private on EC2. Falls back to `/upload` local disk if B2 variables are blank.

---

## 1. Configure Backblaze B2

1. In Backblaze Dashboard → **Buckets → Create a Bucket**:
   - Name: e.g. `c-web-certificates`
   - Files in Bucket are: **Public** (so certificate images/videos load cleanly in the web app, APK, and `/verify/:id` page).
   - Note the **Endpoint** shown on the bucket (e.g. `s3.us-west-004.backblazeb2.com`) and friendly public base URL (`https://f004.backblazeb2.com/file/c-web-certificates` — check any uploaded file's Friendly URL in B2 to confirm `f004` vs `f005`/`f002`).
2. Under **Bucket Settings → CORS Rules**, allow S3-API presigned `PUT` uploads from browsers and mobile APKs:
   - Use Backblaze's custom CORS JSON (or **Share everything in this bucket with every origin** for `s3_put`, `s3_get`, `s3_head`):
     ```json
     [
       {
         "corsRuleName": "cweb-presigned-uploads",
         "allowedOrigins": ["*"],
         "allowedOperations": ["s3_put", "s3_get", "s3_head"],
         "allowedHeaders": ["content-type", "x-amz-*"],
         "exposeHeaders": ["ETag"],
         "maxAgeSeconds": 3600
       }
     ]
     ```
3. Under **Application Keys → Add a New Application Key**:
   - Allow access to your bucket with **Read and Write** permissions.
   - Put `keyID` → `B2_KEY_ID` and `applicationKey` → `B2_APPLICATION_KEY` in `aws-backend/.env`.

---

## 2. Deploy on AWS EC2 (`13.55.52.62`)

1. Pull the latest repo and ensure `valid_students.json` is in `aws-backend/data/`:
   ```bash
   cd ~/C-web && git pull
   mkdir -p ~/C-web/aws-backend/data
   # From your Mac if not already copied:
   # scp -i ksp-aws.pem /Users/manideep/Projects/C-web/backend/data/valid_students.json ubuntu@13.55.52.62:~/C-web/aws-backend/data/
   ```

2. Configure environment variables:
   ```bash
   cd ~/C-web/aws-backend
   cp -n .env.example .env
   nano .env   # set JWT_SECRET, MYSQL_PASSWORD, MYSQL_ROOT_PASSWORD, and B2_* variables
   ```

3. Start MySQL 8 + Backend:
   ```bash
   chmod +x deploy-ec2.sh
   ./deploy-ec2.sh
   ```
   On startup, the backend automatically initializes the MySQL InnoDB schema (`valid_accounts`, `users`, `certificates`, `attachments`) and seeds `valid_students.json` (plus any legacy `db.json`).

4. Verify health:
   ```bash
   curl https://c-web.duckdns.org/health
   ```
   Expected response includes `"status":"ok","db":"mysql","storage":"backblaze-b2"`.

---

## 3. EC2 1 GB RAM Note (`t2.micro` / `t3.micro`)
MySQL 8 + Node in Docker on 1 GB RAM should have a 2 GB swap file enabled once on EC2:
```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```
