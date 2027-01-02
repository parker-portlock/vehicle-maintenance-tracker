# Vehicle Maintenance Tracker

[![License: Apache 2.0 with Commons Clause](https://img.shields.io/badge/license-Apache%202.0%20with%20Commons%20Clause-red.svg)](./LICENSE)

Self-hosted vehicle maintenance tracking for individuals, small shops, and businesses.

---

## License

Vehicle Maintenance Tracker (VMT) is **free to use, modify, and redistribute — including for commercial purposes** — under
[Apache License 2.0 with Commons Clause](./LICENSE). You may not sell this software or any
derivative of its source code. See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for
third-party license attributions.

If VMT is useful to you or your business, use it freely — that's the point.

## *A note from the creator:*
Hello! This is a side project of mine I have been wanting to build for a while. This maintenance tracking app allows you to create maintenance logs, track your maintenance across multiple vehicles, track parts and consumable inventory, and more!

I felt like there was a gap I needed fill with keeping track of maintenance and parts inventory across my vehicles and garage. My goal with this is to build a straight-forward and useful tool that can give you insights into how often you have to maintain your vehicle and how much you are spending on it.

***Necessary Disclaimers:***

I built this with the aid of AI tools. I used Proton's Lumo to assist with planning the architecture, and I am using Qwen models locally on my machine to assist with code-related tasks. This is being used as a side project to assist with "career development" more than anything, but at the same time, I wanted to see how far I can push these tools to help me build something that involves technology I don't have experience with.

**This is not my full time job.**

With that being said, I hope you enjoy this application and find some use out of it.

## Prerequisites

- **Docker** with Docker Compose - `docker --version`

## Quick start

```bash
./vmt.sh setup
```

The script creates a `.env` file with a generated database password, asks
for the HTTP and HTTPS ports, builds and starts the app, and waits until it
is healthy. To do it by hand instead:

```bash
docker compose up --build -d
```

Open http://localhost:8080. The database schema is applied automatically on
startup, so no separate migration step is needed.

Create a vehicle, add a task, and log maintenance. Add parts to the inventory
and link them to a log (stock decreases by the amount used). Open a vehicle to
see its maintenance logs and the spending-trends graph. Set a mileage or month
interval on a task and the app tracks when it is next due: the dashboard lists
each vehicle's top due item, and the vehicle page shows a per-task breakdown,
with overdue items flagged (and by how much).

## Options

| Variable       | Purpose                             | Default    |
| -------------- | ----------------------------------- | ---------- |
| `DB_PASSWORD`  | PostgreSQL password                 | `postgres` |
| `APP_PORT`     | Host port for the app               | `8080`     |
| `APP_TLS_PORT` | Host port for HTTPS (TLS overlay)   | `443`      |

```bash
# Example: custom password and port
DB_PASSWORD=secret APP_PORT=9000 docker compose up --build -d
```

## HTTPS

The app can serve traffic over HTTPS. There are two ways to get a
certificate:

**Your own certificate** — put `fullchain.pem` and `privkey.pem` (from any
certificate provider) into a `certs` folder next to `docker-compose.yml`.

**Let's Encrypt, automatic** — the app can request a certificate from Let's
Encrypt and renew it on its own. This needs a domain name that points at the
machine running VMT, and port 80 on that domain must reach the app's HTTP
port: either run with `APP_PORT=80`, or forward port 80 to the HTTP port at
the network layer.

1. Set the domain (and optionally an email for expiry notices) in `.env`:
   ```bash
   TLS_DOMAIN=vmt.example.com
   TLS_EMAIL=you@example.com
   ```
2. Start the app with the TLS overlay:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.tls.yml up --build -d
   ```
   Or use the helper, which does both: `./vmt.sh setup --tls`.

The app then listens on HTTPS (default port 443; change it with
`APP_TLS_PORT`) and redirects plain HTTP to HTTPS. The health check stays on
HTTP. Certificates and the Let's Encrypt account are stored in volumes, so
they survive rebuilds. If the certificate request fails — for example the
domain does not point at this machine yet — the app keeps serving plain HTTP
and tries again on the next start.

On rootless Podman or Docker, the engine also needs permission to bind ports
below 1024, or startup fails with a "privileged port" error. For Podman, run
this once inside the machine VM (repeat after `podman machine start` on a
reboot):

```bash
podman machine ssh -- sudo sysctl -w net.ipv4.ip_unprivileged_port_start=80
```

## Your data

- **Back up / restore** - the Settings page downloads a JSON backup of the
  whole database and can restore one (restore replaces all current data).
- **Stop the app** - `docker compose down`
- **Start over** - `docker compose down -v` deletes the database. Take a
  backup first if you want to keep anything.

## Upgrading

Your data is stored in the `pgdata` volume and is not affected by upgrades.
Database migrations apply automatically when the app container starts.

The easy way — `update` checks the newest release tag, and when a newer
release exists it takes a backup, pulls, rebuilds, and restarts. When the
running version already is the newest release, it reports that and does
nothing:

```bash
./vmt.sh update
```

The manual way:

1. Take a backup from the Settings page (recommended).
2. Pull the latest build from `main`:
   ```bash
   git pull
   ```
3. Rebuild and recreate the containers:
   ```bash
   docker compose up --build -d --force-recreate
   ```
   `--force-recreate` guarantees the running containers are replaced with
   the new image. Without it, `podman-compose` (and `docker compose` when
   it cannot detect the image change) reuses the existing container, so
   the app keeps serving the old build even though the image rebuilt.
4. Confirm the new version in the watermark next to the app title.

**Dev channel**: stable releases are tagged `vX.Y.Z` (e.g. `v0.7.1`) and dev
channel builds are tagged `vX.Y.Z-dev` (prereleases). To run a specific
release instead of the latest build, check out its tag and repeat step 3:

```bash
git fetch --tags
git checkout v0.7.1      # or a dev channel tag, e.g. v0.7.1-dev
docker compose up --build -d
```

**Rolling back**: repeat the steps above with the previous build or tag.
Migrations only apply forward, so if the release you are upgrading to
has a `Database` section in [CHANGELOG.md](./CHANGELOG.md), the safe way
back is to restore the backup from step 1.

## For developers

Run the stack outside Docker (three terminal windows):

```bash
docker compose up db -d   # database

cd backend                # API on http://localhost:8000
python3 -m venv .venv && source .venv/bin/activate
pip install -e .
cp .env.example .env      # one-time
alembic upgrade head
uvicorn app.main:app --reload

cd frontend               # app on http://localhost:5173
npm ci
npm run dev
```

Backend tests:

```bash
cd backend
pip install pytest httpx
pytest
```

Backend configuration lives in `backend/.env` (see `backend/.env.example`):
`DATABASE_URL`, `S3_BUCKET`, `S3_REGION`, `CORS_ORIGINS`.

