import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getPool } from '../../../lib/db';

export const runtime = 'nodejs';

const MAX_BODY_BYTES = 16 * 1024;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE_PATTERN = /^([0-9+()\- ]{7,20})?$/;
const REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{1,64}$/;
const URI_SECRET_PATTERN = /postgres(?:ql)?:\/\/[^\s'"]+/gi;

function getRequestId(req) {
  const incoming = req.headers.get('x-request-id');
  if (incoming && REQUEST_ID_PATTERN.test(incoming)) return incoming;
  return crypto.randomUUID();
}

function sanitizeMessage(value) {
  if (typeof value !== 'string') return '';
  return value.replace(URI_SECRET_PATTERN, '[REDACTED_DATABASE_URL]').slice(0, 300);
}

// Structured JSON logger safe for Vercel Runtime Logs (no PII or secrets).
function logEvent(level, payload) {
  const entry = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    service: 'enquiry-web-api',
    env: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? 'development',
    route: '/api/enquiries',
    ...payload,
  });
  if (level === 'error') {
    console.error(entry);
  } else if (level === 'warn') {
    console.warn(entry);
  } else {
    console.log(entry);
  }
}

function jsonResponse(body, status, requestId) {
  return NextResponse.json(body, {
    status,
    headers: { 'X-Request-Id': requestId },
  });
}

function trimString(value) {
  return typeof value === 'string' ? value.trim() : undefined;
}

function validateEnquiry(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { field: 'form', error: 'Please check the form field.' };
  }

  const name = trimString(body.name);
  const email = trimString(body.email);
  const phone = body.phone === undefined ? '' : trimString(body.phone);
  const subject = trimString(body.subject);
  const message = trimString(body.message);

  if (!name || name.length < 2 || name.length > 100) {
    return { field: 'name', error: 'Please check the name field.' };
  }
  if (!email || email.length < 5 || email.length > 200 || !EMAIL_PATTERN.test(email)) {
    return { field: 'email', error: 'Please check the email field.' };
  }
  if (phone === undefined || !PHONE_PATTERN.test(phone)) {
    return { field: 'phone', error: 'Please check the phone field.' };
  }
  if (!subject || subject.length < 2 || subject.length > 150) {
    return { field: 'subject', error: 'Please check the subject field.' };
  }
  if (!message || message.length < 10 || message.length > 2000) {
    return { field: 'message', error: 'Please check the message field.' };
  }

  return { data: { name, email, phone: phone || null, subject, message } };
}

export async function POST(req) {
  const startedAt = Date.now();
  const requestId = getRequestId(req);

  try {
    const raw = await req.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      logEvent('warn', {
        event: 'enquiry_body_too_large',
        request_id: requestId,
        status_code: 413,
        duration_ms: Date.now() - startedAt,
      });
      return jsonResponse({ error: 'Request body is too large.' }, 413, requestId);
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      logEvent('warn', {
        event: 'enquiry_invalid_json',
        request_id: requestId,
        status_code: 400,
        duration_ms: Date.now() - startedAt,
      });
      return jsonResponse({ error: 'Invalid JSON body.' }, 400, requestId);
    }

    const { data, field, error } = validateEnquiry(body);
    if (error) {
      logEvent('warn', {
        event: 'enquiry_validation_failed',
        request_id: requestId,
        field,
        status_code: 400,
        duration_ms: Date.now() - startedAt,
      });
      return jsonResponse({ error }, 400, requestId);
    }

    const pool = getPool();
    const { rows } = await pool.query(
      `INSERT INTO enquiries (name, email, phone, subject, message)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [data.name, data.email, data.phone, data.subject, data.message]
    );

    logEvent('info', {
      event: 'enquiry_submitted',
      request_id: requestId,
      enquiry_id: String(rows[0].id),
      status_code: 201,
      duration_ms: Date.now() - startedAt,
    });
    return jsonResponse({ id: rows[0].id }, 201, requestId);
  } catch (err) {
    logEvent('error', {
      event: 'enquiry_db_error',
      request_id: requestId,
      status_code: 500,
      duration_ms: Date.now() - startedAt,
      error: {
        type: err?.name || 'Error',
        code: err?.code ? String(err.code) : undefined,
        message: sanitizeMessage(err?.message || 'Unknown error'),
      },
    });
    return jsonResponse(
      { error: 'Something went wrong. Please try again.' },
      500,
      requestId
    );
  }
}
