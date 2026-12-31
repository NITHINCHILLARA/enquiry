import pg from 'pg';

const globalForPg = globalThis;

export function getPool() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set');
  }
  if (!globalForPg.__enquiryPool) {
    const pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
    });
    // Neon closes idle connections; without this listener that would crash the process.
    pool.on('error', (err) => {
      console.error('Database connection error:', err.message);
    });
    globalForPg.__enquiryPool = pool;
  }
  return globalForPg.__enquiryPool;
}
