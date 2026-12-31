import pg from 'pg';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// Neon closes idle connections; without this listener that would crash the process.
pool.on('error', (err) => console.error('Database connection error:', err.message));
