import pg from 'pg';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const CONNECTION_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  '57P01',
  '57P02',
  '57P03',
  '08000',
  '08003',
  '08006',
]);

export function classifyDbError(err) {
  const code = String(err?.code ?? '');
  const message = String(err?.message ?? '').toLowerCase();
  if (code === 'ETIMEDOUT' || code === '57014' || message.includes('timeout')) {
    return 'timeout';
  }
  if (
    CONNECTION_CODES.has(code) ||
    message.includes('connection terminated') ||
    message.includes('connect')
  ) {
    return 'connection';
  }
  if (/^[0-9A-Z]{5}$/.test(code)) {
    return 'query';
  }
  return 'other';
}

let poolErrorHandler = null;

export function setPoolErrorHandler(handler) {
  poolErrorHandler = handler;
}

// Neon closes idle connections; without this listener that would crash the process.
pool.on('error', (err) => {
  if (poolErrorHandler) {
    poolErrorHandler(err);
  } else {
    console.error('Database connection error:', err.message);
  }
});
