# Deploy the demo on AWS EC2

A single Ubuntu server runs the whole Compose stack behind Caddy, which serves HTTPS with automatic certificates. Copy and paste the commands in order. Replace `demo.example.com` with your domain.

What is public: Caddy on ports 80 and 443 only. The dashboard, API and live view go through it. Postgres, the backend, the worker and the noVNC ports stay on the internal Docker network.

## 1. Server

- **Instance:** `t3.large` (2 vCPU, 8 GB RAM) or bigger. Chromium runs headed under Xvfb, and two runs at once need about 2 GB. `t3.medium` (4 GB) is the floor and only suits one run at a time.
- **OS:** Ubuntu Server 24.04 LTS.
- **Disk:** 30 GB gp3 or more (images, the `pgdata` and `artifacts` volumes, run screenshots and DOM snapshots).
- **Elastic IP:** allocate one and attach it, so the DNS record survives a stop/start.
- **Security group:**

  | Port | Source | Why |
  |---|---|---|
  | 80/tcp | `0.0.0.0/0` | Let's Encrypt validation and the redirect to HTTPS |
  | 443/tcp | `0.0.0.0/0` | The site |
  | 22/tcp | **your IP only** (`x.x.x.x/32`) | SSH |

  Nothing else. Do not open 3000, 5432, 6080, 6081, 8000 or 8080.

## 2. DNS

Create an A record for `demo.example.com` pointing at the Elastic IP. If you want the mock portal on its own name (to try the extension on its form from your own browser), add a second A record, for example `portal.demo.example.com`, to the same IP.

Caddy asks Let's Encrypt for certificates on first start, so the records must resolve to the server and ports 80 and 443 must be reachable before you start the stack. Check from your laptop:

```bash
nslookup demo.example.com
```

## 3. Install Docker and the Compose plugin

```bash
ssh -i your-key.pem ubuntu@demo.example.com

sudo apt-get update && sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu
newgrp docker
docker compose version
```

Add swap, because Chromium spikes in memory:

```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 4. Get the code and configure it

```bash
git clone https://github.com/Dadiya-Harsh/browser-automation-full-stack-solution.git
cd browser-automation-full-stack-solution
cp .env.prod.example .env
chmod 600 .env
```

Generate the secrets on the server and paste them into `.env` (never reuse your local ones):

```bash
openssl rand -hex 32          # JWT_SECRET
openssl rand -base64 24       # DB_PASSWORD
docker run --rm python:3.12-slim sh -c "pip install -q cryptography && python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())'"   # FERNET_KEY
```

Edit `.env` (`nano .env`) and set at least:

- `DOMAIN`, `ACME_EMAIL`, and `PORTAL_DOMAIN` if you added the second record.
- `JWT_SECRET`, `FERNET_KEY`, `DB_PASSWORD`.
- `SEED_USER_EMAIL` and a long, unique `SEED_USER_PASSWORD`. This is the dashboard login the demo keeps. With `COOKIE_SECURE=true` the backend refuses to start if the password is empty or still the placeholder `change-me-demo-password`, and Compose refuses it when empty.
- `PORTAL_USERNAME` / `PORTAL_PASSWORD`: the mock portal login. The portal's `/config.js` is readable by anyone who can open it, so pick values you do not use elsewhere.
- `GROQ_API_KEY`, `GROQ_MODEL`, `GEMINI_API_KEY`, `GEMINI_MODEL`.

## 5. Start

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

The first build takes several minutes (it builds the dashboard, the portal, the extension and the Playwright image). Then check:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f caddy      # look for "certificate obtained successfully"
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f backend worker
curl -s https://demo.example.com/api/health
```

`/api/health` should report `"db":"ok"` and the worker as alive. If the certificate is not issued, the usual causes are a DNS record that has not propagated, or port 80 closed in the security group.

To avoid retyping the two `-f` flags, put `export COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` in your shell profile.

## 6. First login and smoke test

Open `https://demo.example.com` and sign in with `SEED_USER_EMAIL` / `SEED_USER_PASSWORD`.

- [ ] The dashboard loads over HTTPS (padlock, no warning) and `http://demo.example.com` redirects to HTTPS.
- [ ] **Workflows** lists the seeded workflows (`Add candidate - mock portal`, The Internet, SauceDemo, Juice Shop).
- [ ] `https://demo.example.com/api/docs` returns 404 (the API docs are hidden in production).
- [ ] Run **Add candidate - mock portal** with **Run now**: it passes with no AI calls.
- [ ] Run **SauceDemo checkout**: it passes (needs outbound internet from the worker).
- [ ] Run the workflow headed and open the live view: the browser appears.
- [ ] **Extension** page: **Download extension** gives a zip (see the README for installing it).
- [ ] Trigger a heal (README, "Run the self-healing demo"): it shows as healed with the old and new selector.

## Security checklist before sharing the URL

- [ ] Security group: only 80 and 443 are open to the world; 22 only from your IP.
- [ ] A strong, unique `SEED_USER_PASSWORD` is set (not the placeholder).
- [ ] `COOKIE_SECURE=true` (the production override forces it) and `DASHBOARD_ORIGIN=https://DOMAIN` (also forced by the override).
- [ ] A fresh `JWT_SECRET` and `FERNET_KEY` generated on the server, and `.env` is `chmod 600` and not committed.
- [ ] Juice Shop is reachable only through an SSH tunnel. The production override leaves it on the server's loopback (`127.0.0.1:3000`); from your laptop: `ssh -L 3000:localhost:3000 ubuntu@demo.example.com`, then open `http://localhost:3000`.
- [ ] You have changed the mock portal login away from `admin` / `admin123`.

## Optional: Cloudflare proxy (orange cloud)

Off by default: with grey-cloud (DNS-only) records, Caddy gets its own Let's Encrypt certificate and nothing here applies. To put Cloudflare in front:

1. In Cloudflare, set **SSL/TLS** mode to **Full (strict)**.
2. **SSL/TLS -> Origin Server -> Create Certificate**, covering `DOMAIN` (and `PORTAL_DOMAIN` if used; a wildcard such as `*.demo.example.com` plus the apex works). Choose PEM.
3. Save the certificate and private key on the server (they are gitignored; never commit them):

   ```bash
   nano deploy/certs/origin.pem     # paste the certificate
   nano deploy/certs/origin.key     # paste the private key
   chmod 600 deploy/certs/origin.pem deploy/certs/origin.key
   ```

4. Set `CLOUDFLARE_PROXY=true` in `.env`, turn the DNS records orange, and restart Caddy:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d caddy
   ```

In this mode Caddy trusts `CF-Connecting-IP` only from Cloudflare's address ranges (`deploy/caddy/true/global.caddy`, fetched 2026-12-13; refresh them from https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6 if they change) and passes the visitor address on, so login and extension-connect rate limits still count per visitor. Caveats:

- Cloudflare closes a request that takes longer than 100 seconds without a response. Normal dashboard calls are far shorter.
- Websockets are supported, but the live view through Cloudflare has not been tested here: try it before you record.
- Once the proxy works you can restrict the security group's 80/443 to Cloudflare's ranges.

## Update

```bash
cd browser-automation-full-stack-solution
git pull
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

The backend applies database migrations on start.

## Back up

The data lives in two named volumes. With the stack running (the Compose project is named `autofill-agent`, so the volumes are `autofill-agent_pgdata` and `autofill-agent_artifacts`; check with `docker volume ls`):

```bash
mkdir -p ~/backups
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip > ~/backups/db-$(date +%F).sql.gz
docker run --rm -v autofill-agent_artifacts:/data:ro -v ~/backups:/backup alpine tar czf /backup/artifacts-$(date +%F).tgz -C /data .
```

Copy `~/backups` off the server (for example `scp` or S3). Keep `.env` safe too: without `FERNET_KEY`, saved credentials cannot be decrypted.

## Tear down and stop AWS costs

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml down        # stop, keep data
docker compose -f docker-compose.yml -f docker-compose.prod.yml down -v     # also delete the database and artifacts
```

Then in the AWS console: terminate the instance, **release the Elastic IP** (an unattached one is billed), delete the EBS volume if it was kept, and remove the DNS records.
