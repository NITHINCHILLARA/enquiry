# Enquiry Form — Monitoring & Logging Stack

Local Docker monitoring and centralized logging using **Prometheus**, **Loki**, **Grafana Alloy**, and **Grafana** for the containerized Fastify API (`api/`), alongside PII-safe structured JSON logging for the Vercel Next.js Route Handler (`web/app/api/enquiries/route.js`).

> **Neon PostgreSQL stays external.** This stack does **not** replace your database.

---

## Architecture

- **Application stack** (`docker-compose.yml`, network `enquiry-net`):
  - `enquiry-web` (Next.js) → `http://localhost:3000`
  - `enquiry-api` (Fastify) → `http://localhost:4000` (public API + `GET /health`)
  - `enquiry-api:9100/metrics` → **internal Docker network only** (not published to the host)
- **Monitoring stack** (`monitoring/docker-compose.monitoring.yml`, network `enquiry-net`):
  - **Prometheus** → `http://127.0.0.1:9090` (localhost only; scrapes `enquiry-api:9100/metrics` every 15s)
  - **Loki** → internal only (`http://loki:3100`, 7-day retention)
  - **Grafana Alloy** → internal only (tails `enquiry-api` and `enquiry-web` stdout via `/var/run/docker.sock`, masks any PostgreSQL URI, extracts low-cardinality labels, pushes to Loki)
  - **Grafana** → `http://127.0.0.1:3001` (localhost only; authentication required; auto-provisions Prometheus, Loki, and the **Enquiry Form — Monitoring & Logs** dashboard)

---

## Environment Variables

### Monitoring (`monitoring/.env` — never commit)

Copy `monitoring/.env.example` to `monitoring/.env` and set a strong password:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `GRAFANA_ADMIN_USER` | No | `admin` | Grafana admin username |
| `GRAFANA_ADMIN_PASSWORD` | **Yes** | — | Grafana admin password (Compose refuses to start without it) |
| `METRICS_TOKEN` | No | `""` | Optional Bearer token guarding `/metrics` (if set, configure `authorization` in `monitoring/prometheus/prometheus.yml`) |

### Application (`api/`)

| Variable | Default | Description |
| --- | --- | --- |
| `DATABASE_URL` | *(required)* | External Neon PostgreSQL connection string (no surrounding quotes) |
| `CORS_ORIGIN` | `http://localhost:3000` | Allowed browser origin |
| `PORT` | `4000` | Public Fastify HTTP port |
| `METRICS_PORT` | `9100` | Internal Prometheus `/metrics` port (do **not** expose publicly) |
| `METRICS_HOST` | `0.0.0.0` | Bind address for internal metrics server inside container |
| `METRICS_TOKEN` | `""` | Optional Bearer token for `/metrics` |
| `LOG_LEVEL` | `info` | Pino log level (`debug`, `info`, `warn`, `error`) |

---

## Start & Stop on Windows (PowerShell)

### 1. Create `monitoring/.env` (first time only)

```powershell
Copy-Item monitoring\.env.example monitoring\.env
notepad monitoring\.env
```

Set a strong `GRAFANA_ADMIN_PASSWORD`.

### 2. Start the application stack (creates `enquiry-net`)

```powershell
docker compose up -d --build
```

### 3. Start the monitoring stack

```powershell
docker compose -f monitoring\docker-compose.monitoring.yml --env-file monitoring\.env up -d
```

### 4. Open UIs (localhost only)

- **Enquiry Form:** http://localhost:3000
- **Grafana:** http://127.0.0.1:3001 (log in with `monitoring/.env` credentials → **Dashboards → Enquiry App → Enquiry Form — Monitoring & Logs**)
- **Prometheus & Alerts:** http://127.0.0.1:9090 (`/targets` and `/alerts`)

### 5. Stop both stacks

```powershell
# Stop monitoring (keeps persistent volumes)
docker compose -f monitoring\docker-compose.monitoring.yml --env-file monitoring\.env down

# Stop application
docker compose down
```

*(Add `-v` only if you intentionally want to wipe stored Prometheus, Loki, Alloy, and Grafana data.)*

---

## Metrics Exposed (`enquiry-api:9100/metrics`)

| Metric | Type | Labels | Purpose |
| --- | --- | --- | --- |
| `http_requests_total` | Counter | `method`, `route`, `status_code` | Total HTTP requests & status codes |
| `http_request_duration_seconds` | Histogram | `method`, `route`, `status_code` | API latency (p50, p95, p99) |
| `enquiry_submissions_total` | Counter | `outcome` (`success`, `validation_error`, `rate_limited`, `server_error`) | Enquiry outcomes |
| `db_errors_total` | Counter | `operation`, `error_type` (`connection`, `timeout`, `query`, `other`) | PostgreSQL errors |
| `db_query_duration_seconds` | Histogram | `operation`, `outcome` | Database query latency |
| `app_up` | Gauge | — | API running state (`1` = up, `0` = shutting down) |
| `db_up` | Gauge | — | Neon connectivity state updated from real queries and `/health` |
| `enquiry_api_*` | Default | — | Node.js CPU, memory, and event loop metrics |

No PII (`name`, `email`, `phone`, `subject`, `message`), client IPs, request IDs, or secrets are ever placed in metric labels or logs.

---

## Alert Rules (`monitoring/prometheus/alerts.yml`)

- **`HighAPIErrorRate`** (`critical`): HTTP 5xx ratio > 5% over 5m (for 2m).
- **`SlowAPIResponseTime`** (`warning`): p95 HTTP latency > 1s over 5m (for 5m).
- **`ApplicationUnavailable`** (`critical`): `up{job="enquiry-api"} == 0` or `app_up == 0` (for 1m).
- **`DatabaseConnectionFailures`** (`critical`): `db_up == 0` or DB connection/timeout errors in 5m (for 1m).
- **`FailedEnquirySubmissions`** (`warning`): Server-side enquiry submission errors in 5m (for 1m).

To send notifications (Slack, email, PagerDuty), add **Alertmanager** to Prometheus or configure **Grafana Alerting → Contact Points**.

---

## Neon Free-Tier Auto-Suspend Note

`db_up` is intentionally updated only during real `/api/enquiries` queries and explicit `GET /health` requests — there is **no** background `SELECT 1` polling timer — so Neon serverless compute can auto-suspend when your app is idle.

---

## Security Checklist

- `/metrics` runs on internal port `9100`, never published in `docker-compose.yml` `ports:`, and supports optional `METRICS_TOKEN` Bearer auth.
- Prometheus (`127.0.0.1:9090`) and Grafana (`127.0.0.1:3001`) bind to localhost only.
- Loki and Grafana Alloy expose **no** host ports at all.
- Grafana anonymous access and sign-ups are disabled; credentials come from `monitoring/.env`.
- Fastify Pino `redact` rules and Alloy `stage.replace` strip credentials and PII (`DATABASE_URL`, `authorization`, `cookie`, `email`, `phone`, `name`, `subject`, `message`).

---

## Production Monitoring Architecture (Vercel Serverless)

Your live Vercel deployment (`https://enquiry-app-six.vercel.app`) uses the Next.js Route Handler (`web/app/api/enquiries/route.js`) on the **Hobby** plan:

- **Prometheus cannot scrape Vercel serverless functions** (ephemeral instances, no persistent in-memory registry).
- **What works right now on Vercel:** `web/app/api/enquiries/route.js` emits PII-free structured JSON logs (`timestamp`, `level`, `service`, `request_id`, `event`, `status_code`, `duration_ms`, sanitized `error`) viewable in **Vercel → Logs**.
- **If you want full Prometheus + Loki + Grafana in production:**
  1. Run the containerized Fastify API (`ghcr.io/nithinchillara/enquiry-api`) on a VPS, Kubernetes cluster, or container platform on a private network alongside Prometheus, Loki, Alloy, and Grafana (or push via Grafana Alloy to **Grafana Cloud**).
  2. Set `NEXT_PUBLIC_API_URL` on Vercel to your public API URL (keeping port `9100` internal only).
  3. On Vercel **Pro/Enterprise**, you can additionally enable **Log Drains** (forwarding JSON logs to Loki/Grafana Cloud) and **Observability Plus** for `@vercel/functions` `metric()`.
