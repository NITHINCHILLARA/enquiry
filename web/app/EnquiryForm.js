'use client';

import { useState } from 'react';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

const fields = [
  { name: 'name', label: 'Full name', autoComplete: 'name', required: true, minLength: 2, maxLength: 100 },
  { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', required: true, maxLength: 200 },
  { name: 'phone', label: 'Phone (optional)', type: 'tel', autoComplete: 'tel', maxLength: 20 },
  { name: 'subject', label: 'Subject', required: true, minLength: 2, maxLength: 150 },
];

const inputClass =
  'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200';

export default function EnquiryForm() {
  const [status, setStatus] = useState({ type: 'idle', message: '' });
  const sending = status.type === 'sending';

  async function handleSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setStatus({ type: 'sending', message: '' });

    try {
      const res = await fetch(`${API_URL}/api/enquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      form.reset();
      setStatus({ type: 'success', message: `Thank you! Your reference number is #${data.id}.` });
    } catch (err) {
      const message = err instanceof TypeError ? 'Cannot reach the server. Please try again.' : err.message;
      setStatus({ type: 'error', message });
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl bg-white p-6 shadow">
      {fields.map(({ label, ...props }) => (
        <label key={props.name} className="block text-sm font-medium">
          {label}
          <input {...props} className={inputClass} />
        </label>
      ))}
      <label className="block text-sm font-medium">
        Message
        <textarea name="message" rows={5} required minLength={10} maxLength={2000} className={inputClass} />
      </label>
      <button
        disabled={sending}
        className="w-full cursor-pointer rounded-lg bg-indigo-600 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:cursor-wait disabled:opacity-60"
      >
        {sending ? 'Sending…' : 'Submit enquiry'}
      </button>
      <p role="status" className={status.type === 'error' ? 'text-red-600' : 'text-green-700'}>
        {status.message}
      </p>
    </form>
  );
}
