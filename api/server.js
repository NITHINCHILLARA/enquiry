import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { pool } from './db.js';

const app = Fastify({ logger: true, bodyLimit: 16 * 1024 });

await app.register(cors, { origin: process.env.CORS_ORIGIN ?? 'http://localhost:3000' });
await app.register(rateLimit, { global: false });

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

app.post(
  '/api/enquiries',
  { schema: enquirySchema, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
  async (req, reply) => {
    const { name, email, phone, subject, message } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO enquiries (name, email, phone, subject, message)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [name, email, phone || null, subject, message]
    );
    return reply.code(201).send({ id: rows[0].id });
  }
);

app.setErrorHandler((err, req, reply) => {
  if (err.validation) {
    const field = err.validation[0].instancePath.slice(1) || 'form';
    return reply.code(400).send({ error: `Please check the ${field} field.` });
  }
  if (err.statusCode && err.statusCode < 500) {
    return reply.code(err.statusCode).send({ error: err.message });
  }
  req.log.error(err);
  return reply.code(500).send({ error: 'Something went wrong. Please try again.' });
});

await app.listen({ port: Number(process.env.PORT ?? 4000), host: '0.0.0.0' });
