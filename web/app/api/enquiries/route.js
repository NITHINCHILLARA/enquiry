import { NextResponse } from 'next/server';
import { getPool } from '../../../lib/db';

export const runtime = 'nodejs';

const MAX_BODY_BYTES = 16 * 1024;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE_PATTERN = /^([0-9+()\- ]{7,20})?$/;

function trimString(value) {
  return typeof value === 'string' ? value.trim() : undefined;
}

function validateEnquiry(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Please check the form field.' };
  }

  const name = trimString(body.name);
  const email = trimString(body.email);
  const phone = body.phone === undefined ? '' : trimString(body.phone);
  const subject = trimString(body.subject);
  const message = trimString(body.message);

  if (!name || name.length < 2 || name.length > 100) {
    return { error: 'Please check the name field.' };
  }
  if (!email || email.length < 5 || email.length > 200 || !EMAIL_PATTERN.test(email)) {
    return { error: 'Please check the email field.' };
  }
  if (phone === undefined || !PHONE_PATTERN.test(phone)) {
    return { error: 'Please check the phone field.' };
  }
  if (!subject || subject.length < 2 || subject.length > 150) {
    return { error: 'Please check the subject field.' };
  }
  if (!message || message.length < 10 || message.length > 2000) {
    return { error: 'Please check the message field.' };
  }

  return { data: { name, email, phone: phone || null, subject, message } };
}

export async function POST(req) {
  try {
    const raw = await req.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Request body is too large.' }, { status: 413 });
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }

    const { data, error } = validateEnquiry(body);
    if (error) {
      return NextResponse.json({ error }, { status: 400 });
    }

    const pool = getPool();
    const { rows } = await pool.query(
      `INSERT INTO enquiries (name, email, phone, subject, message)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [data.name, data.email, data.phone, data.subject, data.message]
    );

    return NextResponse.json({ id: rows[0].id }, { status: 201 });
  } catch (err) {
    console.error('Failed to save enquiry:', err);
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.' },
      { status: 500 }
    );
  }
}
