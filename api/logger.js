const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'headers.authorization',
  'headers.cookie',
  'password',
  '*.password',
  'database_url',
  '*.database_url',
  'DATABASE_URL',
  '*.DATABASE_URL',
  'email',
  '*.email',
  'phone',
  '*.phone',
  'name',
  '*.name',
  'subject',
  '*.subject',
  'message',
  '*.message',
  'body.email',
  'body.phone',
  'body.name',
  'body.subject',
  'body.message',
];

const URI_SECRET_PATTERN = /postgres(?:ql)?:\/\/[^\s'"]+/gi;

export function sanitizeText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(URI_SECRET_PATTERN, '[REDACTED_DATABASE_URL]').slice(0, 300);
}

export function sanitizeError(err) {
  if (!err) return undefined;
  return {
    type: err.name || 'Error',
    code: typeof err.code === 'string' || typeof err.code === 'number' ? String(err.code) : undefined,
    message: sanitizeText(err.message || 'Unknown error'),
  };
}

function stripQuery(url) {
  if (typeof url !== 'string') return '';
  const idx = url.indexOf('?');
  return idx === -1 ? url : url.slice(0, idx);
}

export function createLoggerConfig() {
  return {
    level: process.env.LOG_LEVEL ?? 'info',
    base: {
      service: 'enquiry-api',
      env: process.env.NODE_ENV ?? 'development',
    },
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    formatters: {
      level: (label) => ({ level: label }),
    },
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
    serializers: {
      req: (req) => ({
        method: req.method,
        url: stripQuery(req.url),
      }),
      res: (res) => ({
        statusCode: res.statusCode,
      }),
      err: sanitizeError,
    },
  };
}
