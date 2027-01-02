import http from 'node:http';
import crypto from 'node:crypto';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

export const registry = new Registry();
registry.setDefaultLabels({ service: 'enquiry-api' });

collectDefaultMetrics({
  register: registry,
  prefix: 'enquiry_api_',
});

export const httpRequestsTotal = new Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests handled by the API.',
  labelNames: ['method', 'route', 'status_code'],
  registers: [registry],
});

export const httpRequestDurationSeconds = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds.',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

export const enquirySubmissionsTotal = new Counter({
  name: 'enquiry_submissions_total',
  help: 'Total number of enquiry form submission attempts by outcome.',
  labelNames: ['outcome'],
  registers: [registry],
});

export const dbErrorsTotal = new Counter({
  name: 'db_errors_total',
  help: 'Total number of database errors by operation and error type.',
  labelNames: ['operation', 'error_type'],
  registers: [registry],
});

export const dbQueryDurationSeconds = new Histogram({
  name: 'db_query_duration_seconds',
  help: 'Database query duration in seconds.',
  labelNames: ['operation', 'outcome'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

export const appUp = new Gauge({
  name: 'app_up',
  help: 'Application availability gauge (1 = running, 0 = shutting down).',
  registers: [registry],
});

export const dbUp = new Gauge({
  name: 'db_up',
  help: 'Database connectivity gauge updated from queries and health checks (1 = up, 0 = down).',
  registers: [registry],
});

appUp.set(1);

// Pre-initialize label series so dashboards show 0 instead of "No data" on startup.
for (const outcome of ['success', 'validation_error', 'rate_limited', 'server_error']) {
  enquirySubmissionsTotal.inc({ outcome }, 0);
}
for (const errorType of ['connection', 'timeout', 'query', 'other']) {
  dbErrorsTotal.inc({ operation: 'insert_enquiry', error_type: errorType }, 0);
}

function isAuthorized(authHeader, expectedToken) {
  if (!expectedToken) return true;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) return false;
  const provided = Buffer.from(authHeader.slice(7));
  const expected = Buffer.from(expectedToken);
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

export function startMetricsServer({
  port = Number(process.env.METRICS_PORT ?? 9100),
  host = process.env.METRICS_HOST ?? '0.0.0.0',
  token = process.env.METRICS_TOKEN ?? '',
  logger,
} = {}) {
  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url ?? '').split('?')[0];
    if (req.method !== 'GET' || urlPath !== '/metrics') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found\n');
      return;
    }

    if (!isAuthorized(req.headers.authorization, token)) {
      res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Unauthorized\n');
      return;
    }

    try {
      const body = await registry.metrics();
      res.writeHead(200, {
        'Content-Type': registry.contentType,
        'Cache-Control': 'no-store',
      });
      res.end(body);
    } catch (err) {
      logger?.error({ event: 'metrics_scrape_error', err }, 'Failed to render metrics');
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error\n');
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      logger?.info(
        { event: 'metrics_server_started', metrics_port: port, auth_enabled: Boolean(token) },
        'Internal metrics server listening'
      );
      resolve(server);
    });
  });
}
