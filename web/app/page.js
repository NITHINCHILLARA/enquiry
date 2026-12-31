import EnquiryForm from './EnquiryForm';

export default function Home() {
  return (
    <main className="mx-auto max-w-xl px-4 py-12">
      <h1 className="text-3xl font-bold">Send us an enquiry</h1>
      <p className="mt-2 mb-8 text-slate-600">Fill in the form and we will get back to you.</p>
      <EnquiryForm />
    </main>
  );
}
