import crypto from 'node:crypto';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { classifyDbError, pool, setPoolErrorHandler } from './db.js';
import { createLoggerConfig, sanitizeError } from './logger.js';
import {
  appUp,
  dbErrorsTotal,
  dbQueryDurationSeconds,
  dbUp,
  enquirySubmissionsTotal,
  httpRequestDurationSeconds,
  httpRequestsTotal,
  startMetricsServer,
} from './metrics.js';

const REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{1,64}$/;

const app = Fastify({
  logger: createLoggerConfig(),
  disableRequestLogging: true,
  bodyLimit: 16 * 1024,
  genReqId: (req) => {
    const incoming = req.headers['x-request-id'];
    if (typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming)) {
      return incoming;
    }
    return crypto.randomUUID();
  },
});

setPoolErrorHandler((err) => {
  const errorType = classifyDbError(err);
  dbErrorsTotal.inc({ operation: 'pool_error', error_type: errorType });
  if (errorType === 'connection' || errorType === 'timeout') {
    dbUp.set(0);
  }
  app.log.error(
    { event: 'db_pool_error', error_type: errorType, err: sanitizeError(err) },
    'Database pool error'
  );
});

await app.register(cors, {
  origin: process.env.CORS_ORIGIN ?? 'http://localhost:3000',
  exposedHeaders: ['X-Request-Id'],
});
await app.register(rateLimit, { global: false });

const requestStartTimes = new WeakMap();

app.addHook('onRequest', async (req, reply) => {
  requestStartTimes.set(req, process.hrtime.bigint());
  reply.header('X-Request-Id', req.id);
});

app.addHook('onResponse', async (req, reply) => {
  const startedAt = requestStartTimes.get(req);
  const durationSeconds = startedAt
    ? Number(process.hrtime.bigint() - startedAt) / 1e9
    : 0;
  const route = req.routeOptions?.url ?? 'unmatched';
  const statusCode = String(reply.statusCode);
  const method = req.method;

  httpRequestsTotal.inc({ method, route, status_code: statusCode });
  httpRequestDurationSeconds.observe({ method, route, status_code: statusCode }, durationSeconds);

  const logPayload = {
    event: 'http_request',
    request_id: req.id,
    method,
    route,
    status_code: reply.statusCode,
    duration_ms: Math.round(durationSeconds * 10000) / 10,
  };

  if (reply.statusCode >= 500) {
    app.log.error(logPayload, 'HTTP request failed');
  } else if (reply.statusCode >= 400) {
    app.log.warn(logPayload, 'HTTP request client error');
  } else if (route === '/health') {
    app.log.debug(logPayload, 'Health check completed');
  } else {
    app.log.info(logPayload, 'HTTP request completed');
  }
});

const text = (minLength, maxLength) => ({ type: 'string', minLength, maxLength });

const enquirySchema = {
  body: {
    type: 'object',
    required: ['name', 'email', 'subject', 'message'],
    additionalProperties: false,
    properties: {
      name: text(2, 100),
      email: { ...text(5, 200), pattern: '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$' },
      phone: { type: 'string', pattern: '^([0-9+()\\- ]{7,20})?$' },
      subject: text(2, 150),
      message: text(10, 2000),
    },
  },
};

// Trim before validating, so a field made only of spaces is rejected.
app.addHook('preValidation', async (req) => {
  if (req.body && typeof req.body === 'object') {
    for (const [key, value] of Object.entries(req.body)) {
      if (typeof value === 'string') req.body[key] = value.trim();
    }
  }
});

app.get('/health', async (req, reply) => {
  const startedAt = process.hrtime.bigint();
  try {
    await pool.query('SELECT 1');
    const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
    dbQueryDurationSeconds.observe({ operation: 'health_check', outcome: 'success' }, durationSeconds);
    dbUp.set(1);
    return reply.code(200).send({ status: 'ok', db: 'ok' });
  } catch (err) {
    const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
    const errorType = classifyDbError(err);
    dbQueryDurationSeconds.observe({ operation: 'health_check', outcome: 'error' }, durationSeconds);
    dbErrorsTotal.inc({ operation: 'health_check', error_type: errorType });
    dbUp.set(0);
    req.log.error(
      { event: 'db_health_check_failed', request_id: req.id, error_type: errorType, err: sanitizeError(err) },
      'Database health check failed'
    );
    return reply.code(503).send({ status: 'degraded', db: 'error' });
  }
});

app.post(
  '/api/enquiries',
  { schema: enquirySchema, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
  async (req, reply) => {
    const { name, email, phone, subject, message } = req.body;
    const startedAt = process.hrtime.bigint();

    try {
      const { rows } = await pool.query(
        `INSERT INTO enquiries (name, email, phone, subject, message)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [name, email, phone || null, subject, message]
      );
      const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
      dbQueryDurationSeconds.observe({ operation: 'insert_enquiry', outcome: 'success' }, durationSeconds);
      dbUp.set(1);
      enquirySubmissionsTotal.inc({ outcome: 'success' });

      req.log.info(
        {
          event: 'enquiry_submitted',
          request_id: req.id,
          enquiry_id: String(rows[0].id),
          db_duration_ms: Math.round(durationSeconds * 10000) / 10,
        },
        'Enquiry saved'
      );

      return reply.code(201).send({ id: rows[0].id });
    } catch (err) {
      const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
      const errorType = classifyDbError(err);
      dbQueryDurationSeconds.observe({ operation: 'insert_enquiry', outcome: 'error' }, durationSeconds);
      dbErrorsTotal.inc({ operation: 'insert_enquiry', error_type: errorType });
      if (errorType === 'connection' || errorType === 'timeout') {
        dbUp.set(0);
      }
      req.log.error(
        {
          event: 'enquiry_db_error',
          request_id: req.id,
          error_type: errorType,
          db_duration_ms: Math.round(durationSeconds * 10000) / 10,
          err: sanitizeError(err),
        },
        'Failed to insert enquiry into database'
      );
      throw err;
    }
  }
);

app.setErrorHandler((err, req, reply) => {
  const isEnquiryRoute = req.routeOptions?.url === '/api/enquiries';

  if (err.validation) {
    const field = err.validation[0].instancePath.slice(1) || 'form';
    if (isEnquiryRoute) {
      enquirySubmissionsTotal.inc({ outcome: 'validation_error' });
      req.log.warn(
        { event: 'enquiry_validation_failed', request_id: req.id, field },
        'Enquiry validation failed'
      );
    }
    return reply.code(400).send({ error: `Please check the ${field} field.` });
  }

  if (err.statusCode && err.statusCode < 500) {
    if (isEnquiryRoute) {
      const outcome = err.statusCode === 429 ? 'rate_limited' : 'validation_error';
      enquirySubmissionsTotal.inc({ outcome });
      req.log.warn(
        {
          event: err.statusCode === 429 ? 'enquiry_rate_limited' : 'enquiry_client_error',
          request_id: req.id,
          status_code: err.statusCode,
        },
        'Enquiry rejected'
      );
    }
    return reply.code(err.statusCode).send({ error: err.message });
  }

  if (isEnquiryRoute) {
    enquirySubmissionsTotal.inc({ outcome: 'server_error' });
  }
  req.log.error(
    { event: 'unexpected_error', request_id: req.id, err: sanitizeError(err) },
    'Unhandled API error'
  );
  return reply.code(500).send({ error: 'Something went wrong. Please try again.' });
});

const metricsServer = await startMetricsServer({ logger: app.log });

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  appUp.set(0);
  app.log.info({ event: 'shutdown_started', signal }, 'Graceful shutdown started');
  try {
    await app.close();
    await new Promise((resolve) => metricsServer.close(resolve));
    await pool.end();
    process.exit(0);
  } catch (err) {
    app.log.error({ event: 'shutdown_error', err: sanitizeError(err) }, 'Error during shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

await app.listen({ port: Number(process.env.PORT ?? 4000), host: '0.0.0.0' });
