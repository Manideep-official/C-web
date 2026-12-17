# C-web Admin Portal — Cloudflare Tunnel & Zero Trust Setup (`c-web-admin.octoide.in`)

This guide walks through configuring `https://c-web-admin.octoide.in` using **Cloudflare Tunnel (`cloudflared`)** and **Cloudflare Zero Trust Access**, keeping the Admin Dashboard completely isolated from the public student/faculty API (`https://c-web.duckdns.org`).

---

## Architecture Summary

| Surface | URL | Listening On | Protected By |
| :--- | :--- | :--- | :--- |
| **Student & Faculty Mobile API** | `https://c-web.duckdns.org` | Nginx `:80` / `:443` → Express `127.0.0.1:3000` | JWT RBAC (`STUDENT` / `FACULTY`), `/auth/login` & `/admin*` return `404` |
| **College Admin Web Portal** | `https://c-web-admin.octoide.in` | Nginx `127.0.0.1:8080` *(localhost only)* ← Cloudflare Tunnel (`cloudflared`) | Cloudflare DDoS/WAF + Cloudflare Zero Trust Access (`Cf-Access-Jwt-Assertion`) + Admin login |

---

## Step 1: Create the Cloudflare Tunnel & Public Hostname

1. Sign in to [Cloudflare Zero Trust](https://one.dash.cloudflare.com) and select your team/account managing `octoide.in` (Zero Trust **Free** plan covers up to 50 users).
2. Go to **Networks → Tunnels → Create a tunnel**.
3. Select **Cloudflared** as the connector and name it `cweb-admin`.
4. Copy the **Tunnel Token** shown on the install command (`--token <TOKEN>`). You will paste this as `CLOUDFLARE_TUNNEL_TOKEN` in `aws-backend/.env`.
5. Click **Next** and add a **Public Hostname**:
   - **Subdomain:** `c-web-admin`
   - **Domain:** `octoide.in`
   - **Path:** *(leave empty)*
   - **Service Type:** `HTTP`
   - **URL:** `127.0.0.1:8080`
6. Save the tunnel. Cloudflare automatically creates the proxied DNS `CNAME` record for `c-web-admin.octoide.in`.

---

## Step 2: Find Your Team Domain (`CF_ACCESS_TEAM_DOMAIN`)

1. In [Cloudflare Zero Trust](https://one.dash.cloudflare.com), go to **Settings → Custom Pages** (or **Settings → General**).
2. Locate **Team domain** (example: `octoide.cloudflareaccess.com`).
3. Use either the team name (`octoide`) or full domain (`octoide.cloudflareaccess.com`) for `CF_ACCESS_TEAM_DOMAIN`.

---

## Step 3: Create the Access Application & Get `CF_ACCESS_AUD`

1. In Cloudflare Zero Trust, go to **Access → Applications → Add an application**.
2. Choose **Self-hosted**.
3. Under **Configure application**:
   - **Application name:** `C-web Admin Portal`
   - **Session Duration:** `24 hours` *(or shorter, e.g., `12 hours`)*
   - **Application domain:**
     - Subdomain: `c-web-admin`
     - Domain: `octoide.in`
     - Path: *(leave blank so all UI routes, `/auth/login`, `/admin/*`, and `/socket.io/*` are protected)*
4. Click **Next** and configure your **Policy**:
   - **Policy name:** `College Authorities`
   - **Action:** `Allow`
   - **Include rule:** Selector = **Emails**, Value = add each approved authority's email (Principal, HODs, Coordinators).
   - *(Tip: **One-time PIN** login works out of the box. To enable 1-click Google Sign-In on the Cloudflare screen, add Google under **Settings → Authentication → Login methods** first.)*
5. Click **Next → Save application**.
6. Re-open **Access → Applications → C-web Admin Portal → Overview** and copy the **Application Audience (AUD) Tag** (64-character hex string) under **Basic information**.

---

## Step 4: Build & Upload the Admin-Only Frontend Bundle

Build the separate Admin frontend bundle from your local machine (`package.json` script `build:admin` compiles with `VITE_APP_MODE=admin` into `dist-admin/`):

```bash
# On your Mac (project root)
npm run build:admin
```

Upload `dist-admin/` to your AWS EC2 instance at `/var/www/c-web-admin`:

```bash
# Example upload via SCP from your Mac
ssh -i /path/to/key.pem ubuntu@13.55.52.62 "sudo mkdir -p /var/www/c-web-admin && sudo chown -R ubuntu:ubuntu /var/www/c-web-admin"
scp -i /path/to/key.pem -r dist-admin/* ubuntu@13.55.52.62:/var/www/c-web-admin/
```

*(Keep running regular `npm run build` + `npx cap sync android` for mobile `.apk` builds — those omit Admin UI and `FacultyDashboard` automatically.)*

---

## Step 5: Configure `aws-backend/.env` on EC2

Edit `~/C-web/aws-backend/.env` on EC2 and add/update:

```env
PUBLIC_URL=https://c-web.duckdns.org
ADMIN_URL=https://c-web-admin.octoide.in
CORS_ORIGIN=https://c-web.duckdns.org,https://c-web-admin.octoide.in,capacitor://localhost,http://localhost,https://localhost

# Cloudflare Tunnel + Zero Trust Access
CLOUDFLARE_TUNNEL_TOKEN=<your-tunnel-token>
CF_ACCESS_TEAM_DOMAIN=octoide
CF_ACCESS_AUD=<64-char-aud-tag-from-cloudflare-access>
CF_ACCESS_REQUIRED=true
# Optional extra backend email allowlist (comma-separated)
CF_ACCESS_ALLOWED_EMAILS=
```

> **Tip:** To test the tunnel alone before enabling Zero Trust JWT enforcement, set `CF_ACCESS_REQUIRED=false`, verify `https://c-web-admin.octoide.in` loads, then set `CF_ACCESS_REQUIRED=true` and re-run `./deploy-ec2.sh`.

---

## Step 6: Update Nginx & Deploy Docker Stack on EC2

1. Pull latest code and install the split `nginx.conf` (blocks `/auth/login` & `/admin*` on `c-web.duckdns.org` and binds `c-web-admin.octoide.in` to `127.0.0.1:8080`):
   ```bash
   cd ~/C-web && git pull
   sudo cp ~/C-web/aws-backend/nginx.conf /etc/nginx/sites-available/c-web
   sudo nginx -t && sudo systemctl reload nginx
   ```
   *(If you previously ran `certbot --nginx` on `/etc/nginx/sites-available/c-web`, preserve your SSL `listen 443 ssl` block for `c-web.duckdns.org` and ensure the `location = /auth/login` and `location ^~ /admin` `return 404;` rules are inside it alongside the `127.0.0.1:8080` server block.)*

2. Deploy backend, MySQL, and `cloudflared` (automatically enabled when `CLOUDFLARE_TUNNEL_TOKEN` is set in `.env`):
   ```bash
   cd ~/C-web/aws-backend
   ./deploy-ec2.sh
   ```

3. Check logs to confirm both `cweb-backend` and `cweb-cloudflared` are healthy:
   ```bash
   docker compose --profile tunnel logs --tail=40 backend cloudflared
   ```
   Look for `CF Zero : Access Enforced` in the `cweb-backend` startup banner and `Registered tunnel connection` in `cweb-cloudflared`.

---

## Verification Checklist

1. **Public mobile endpoint still works:**
   ```bash
   curl -s https://c-web.duckdns.org/health
   # Expected: {"status":"ok"}
   ```
2. **Public domain blocks Admin endpoints:**
   ```bash
   curl -i https://c-web.duckdns.org/admin/bulk-download
   curl -i -X POST https://c-web.duckdns.org/auth/login
   # Expected: HTTP 404
   ```
3. **Cloudflare Zero Trust protects Admin Portal:**
   - Visit `https://c-web-admin.octoide.in` in an incognito browser.
   - Cloudflare Access prompts for an allowlisted email / Google login before any C-web page or API request reaches EC2.
   - Sign in with an allowlisted email → you land directly on **C-web Admin Gateway** → sign in with Admin credentials to open the Admin Dashboard.
