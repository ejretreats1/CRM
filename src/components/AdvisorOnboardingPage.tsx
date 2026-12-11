import { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, CheckCircle2, Loader, AlertCircle, FileSignature, ArrowRight, ShieldCheck } from 'lucide-react';
import SignaturePad, { type SignaturePadHandle } from './SignaturePad';
import { useStandalonePageScroll } from '../hooks/useStandalonePageScroll';
import {
  AGREEMENT_PREAMBLE, AGREEMENT_SECTIONS, INITIAL_ITEMS, PROGRAM_TAGLINE, fillAgreementText, type AgreementFill,
} from '../../api/_advisorAgreement';

interface InviteData {
  advisor: { id: string; name: string; email: string; phone: string; address: string; market: string; rate: number; status: string; agreementSignedAt: string | null };
  settings: { companyLegalName: string };
  agreementVersion: string;
}

const inputCls = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1e3a5a]/30 focus:border-[#1e3a5a]';

export default function AdvisorOnboardingPage({ token }: { token: string }) {
  const [data, setData] = useState<InviteData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [legalName, setLegalName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [initials, setInitials] = useState('');
  const [initialed, setInitialed] = useState<Record<string, boolean>>({});
  const [agreed, setAgreed] = useState(false);
  const [readAll, setReadAll] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [done, setDone] = useState<{ portalUrl: string } | null>(null);
  const sigRef = useRef<SignaturePadHandle>(null);
  const agreementRef = useRef<HTMLDivElement>(null);
  useStandalonePageScroll();

  useEffect(() => {
    fetch(`/api/advisors?flow=onboard&token=${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then(async r => { const b = await r.json(); if (!r.ok) throw new Error(b.error ?? 'Could not load your invitation.'); return b as InviteData; })
      .then(d => { setData(d); setLegalName(d.advisor.name); setAddress(d.advisor.address); setPhone(d.advisor.phone); setEmail(d.advisor.email); })
      .catch(e => setLoadError(e.message));
  }, [token]);

  const fill: AgreementFill = useMemo(() => ({
    companyLegalName: data?.settings.companyLegalName ?? 'E&J Retreats',
    advisorName: legalName, advisorAddress: address, advisorEmail: email, advisorPhone: phone,
    effectiveDate: new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
    rate: data?.advisor.rate ?? 5,
  }), [data, legalName, address, email, phone]);

  const initialsOk = initials.trim().length >= 1;
  const allInitialed = INITIAL_ITEMS.every(i => initialed[i.id]);
  const detailsOk = legalName.trim().length >= 2 && address.trim().length >= 4 && phone.trim().length >= 7 && /\S+@\S+\.\S+/.test(email);
  const canSubmit = detailsOk && initialsOk && allInitialed && agreed && hasSignature && readAll && !submitting;

  function onAgreementScroll() {
    const el = agreementRef.current; if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 40) setReadAll(true);
  }

  function stamp(id: string) {
    if (!initialsOk) { alert('Type your initials first.'); return; }
    setInitialed(prev => ({ ...prev, [id]: !prev[id] }));
  }

  async function submit() {
    if (!canSubmit || !sigRef.current) return;
    setSubmitting(true); setSubmitError('');
    try {
      const r = await fetch('/api/advisors', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          flow: 'onboard', action: 'sign', token, legalName: legalName.trim(), address: address.trim(), phone: phone.trim(), email: email.trim(),
          initials: initials.trim().toUpperCase(), initialedItems: INITIAL_ITEMS.filter(i => initialed[i.id]).map(i => i.id),
          signatureDataUrl: sigRef.current.toDataURL('image/png'), agreed: true,
        }),
      });
      const b = await r.json();
      if (!r.ok) throw new Error(b.error ?? 'Could not submit. Please try again.');
      setDone({ portalUrl: b.portalUrl });
      window.scrollTo({ top: 0 });
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally { setSubmitting(false); }
  }

  if (loadError) return <Shell><Card><div className="flex items-start gap-3 text-red-700"><AlertCircle size={20} className="mt-0.5 flex-shrink-0" /><p className="text-sm">{loadError}</p></div></Card></Shell>;
  if (!data) return <Shell><div className="flex items-center justify-center py-24 text-slate-500"><Loader className="animate-spin mr-2" size={18} /> Loading your invitation…</div></Shell>;

  if (done) {
    return (
      <Shell>
        <Card>
          <div className="text-center py-6">
            <div className="mx-auto w-16 h-16 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center mb-4"><CheckCircle2 size={32} className="text-emerald-600" /></div>
            <h1 className="text-2xl font-bold text-slate-900 mb-2">You're in, {legalName.split(' ')[0]}.</h1>
            <p className="text-slate-600 mb-6 max-w-md mx-auto">Your agreement is signed and your Advisor Portal is unlocked. We also emailed the link to {email}. Keep it private: it is your login.</p>
            <a href={done.portalUrl} className="inline-flex items-center gap-2 bg-[#1e3a5a] hover:bg-[#162c46] text-white font-semibold px-6 py-3 rounded-xl transition-colors">Open my Advisor Portal <ArrowRight size={18} /></a>
            <p className="text-xs text-slate-500 mt-5">Tip: once it opens, add it to your phone's home screen so it works like an app.</p>
          </div>
        </Card>
      </Shell>
    );
  }

  const a = data.advisor;
  return (
    <Shell>
      <Card>
        <p className="text-[11px] font-bold tracking-[0.12em] text-[#1e40af] uppercase mb-1">Property Advisor Partner Program</p>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-2">Welcome, {a.name.split(' ')[0]}. Let's make it official.</h1>
        <p className="text-slate-600 text-sm sm:text-base mb-4">{PROGRAM_TAGLINE}</p>
        <div className="grid sm:grid-cols-3 gap-3 text-sm">
          <Stat label="You earn" value={`${a.rate}%`} sub="of gross accommodation revenue, every month" />
          <Stat label="Paid" value="10 days" sub="after the client's monthly invoice is paid" />
          <Stat label="Term" value="No cap" sub="unlimited clients, properties and commissions" />
        </div>
        <ol className="mt-5 text-sm text-slate-600 space-y-1.5 list-decimal pl-5">
          <li>Read the agreement below (scroll to the end).</li>
          <li>Confirm your details.</li>
          <li>Initial the eleven key provisions.</li>
          <li>Sign. Your portal unlocks immediately.</li>
        </ol>
      </Card>

      {/* 1. Agreement */}
      <Card>
        <SectionTitle n={1} title="Independent Vacation Rental Property Advisor Agreement" done={readAll} />
        <p className="text-xs text-slate-500 mb-3">Version {data.agreementVersion}. The blanks fill in from your details in step 2. Scroll to the bottom to continue.</p>
        <div ref={agreementRef} onScroll={onAgreementScroll} className="h-[420px] overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-4 sm:p-6 text-[13.5px] leading-relaxed text-slate-800">
          <h2 className="text-center font-bold text-[#1e3a5a] text-base">E&amp;J RETREATS</h2>
          <h3 className="text-center font-bold text-slate-900 mt-1">INDEPENDENT VACATION RENTAL PROPERTY ADVISOR AGREEMENT</h3>
          <p className="text-center text-xs text-slate-500 mt-1 mb-5">Including Compensation, Confidentiality, Non-Disclosure, Non-Competition, Non-Solicitation and Non-Circumvention Provisions</p>
          {AGREEMENT_PREAMBLE.map((p, i) => <p key={i} className="mb-2">{fillAgreementText(p, fill)}</p>)}
          {AGREEMENT_SECTIONS.map(s => (
            <div key={s.id} className="mt-5">
              <h4 className="font-bold text-[#1e3a5a] uppercase text-[13px] tracking-wide mb-2">{s.title}</h4>
              {s.body.map((b, i) => {
                const text = fillAgreementText(b, fill);
                if (/^\d+\.\d+ /.test(text)) return <p key={i} className="font-semibold mt-3 mb-1">{text}</p>;
                if (text.startsWith('- ')) return <p key={i} className="pl-5 mb-1 relative before:content-['•'] before:absolute before:left-1.5">{text.slice(2)}</p>;
                return <p key={i} className="mb-2">{text}</p>;
              })}
            </div>
          ))}
          <div className="mt-6 pt-4 border-t border-slate-300 text-xs text-slate-500">End of agreement. Initials and signatures are captured below.</div>
        </div>
        {!readAll && <p className="text-xs text-amber-700 mt-2">Scroll through the whole agreement to unlock signing.</p>}
      </Card>

      {/* 2. Details */}
      <Card>
        <SectionTitle n={2} title="Your details" done={detailsOk} />
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Full legal name"><input className={inputCls} value={legalName} onChange={e => setLegalName(e.target.value)} autoComplete="name" /></Field>
          <Field label="Email"><input className={inputCls} type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" /></Field>
          <Field label="Mobile phone"><input className={inputCls} type="tel" value={phone} onChange={e => setPhone(e.target.value)} autoComplete="tel" /></Field>
          <Field label="Mailing address"><input className={inputCls} value={address} onChange={e => setAddress(e.target.value)} placeholder="Street, City, State ZIP" autoComplete="street-address" /></Field>
        </div>
        <p className="text-xs text-slate-500 mt-3">We will ask for a W-9 separately before your first commission payment.</p>
      </Card>

      {/* 3. Initials */}
      <Card>
        <SectionTitle n={3} title="Initial the material provisions" done={allInitialed} />
        <div className="flex items-center gap-3 mb-4">
          <label className="text-sm text-slate-700 font-medium">Your initials</label>
          <input className={`${inputCls} !w-28 uppercase tracking-widest font-bold`} maxLength={5} value={initials} onChange={e => setInitials(e.target.value.toUpperCase())} placeholder="AB" />
          <span className="text-xs text-slate-500">then tap each box</span>
        </div>
        <div className="grid sm:grid-cols-2 gap-2">
          {INITIAL_ITEMS.map(item => {
            const on = !!initialed[item.id];
            return (
              <button key={item.id} type="button" onClick={() => stamp(item.id)}
                className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors ${on ? 'border-[#1e3a5a] bg-[#1e3a5a]/5' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
                <span className="text-slate-800">{item.label}</span>
                <span className={`min-w-[3.25rem] text-center rounded-md border px-2 py-1 text-xs font-bold tracking-widest ${on ? 'border-[#1e3a5a] bg-[#1e3a5a] text-white' : 'border-dashed border-slate-300 text-slate-400'}`}>{on ? initials : '____'}</span>
              </button>
            );
          })}
        </div>
      </Card>

      {/* 4. Sign */}
      <Card>
        <SectionTitle n={4} title="Sign" done={hasSignature && agreed} />
        <p className="text-sm text-slate-600 mb-2">Sign with your finger or mouse.</p>
        <div className="rounded-lg border border-slate-300 bg-white overflow-hidden">
          <SignaturePad ref={sigRef} className="w-full" style={{ height: 180 }} backgroundColor="white" onEnd={() => setHasSignature(!(sigRef.current?.isEmpty() ?? true))} />
        </div>
        <div className="flex items-center justify-between mt-2">
          <span className="text-xs text-slate-500">Signing as <strong>{legalName || '…'}</strong></span>
          <button type="button" className="text-xs text-slate-500 hover:text-slate-800 underline" onClick={() => { sigRef.current?.clear(); setHasSignature(false); }}>Clear</button>
        </div>
        <label className="flex items-start gap-3 mt-4 text-sm text-slate-700 cursor-pointer">
          <input type="checkbox" className="mt-1 w-4 h-4" checked={agreed} onChange={e => setAgreed(e.target.checked)} />
          <span>I have read and understand this Agreement, I have had the opportunity to ask questions and seek independent legal advice, and I agree to be bound by it. I agree that my electronic signature and typed initials are the legal equivalent of my handwritten signature.</span>
        </label>
        {submitError && <p className="mt-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{submitError}</p>}
        <button type="button" disabled={!canSubmit} onClick={submit}
          className="mt-5 w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-[#1e3a5a] hover:bg-[#162c46] disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-semibold px-6 py-3 rounded-xl transition-colors">
          {submitting ? <Loader size={18} className="animate-spin" /> : <FileSignature size={18} />} Sign agreement &amp; open my portal
        </button>
        {!canSubmit && !submitting && (
          <p className="text-xs text-slate-500 mt-2">
            Still needed: {[!readAll && 'read the agreement', !detailsOk && 'your details', !initialsOk && 'type your initials', !allInitialed && 'initial every provision', !hasSignature && 'your signature', !agreed && 'the acknowledgment'].filter(Boolean).join(', ')}.
          </p>
        )}
        <p className="flex items-center gap-1.5 text-[11px] text-slate-400 mt-4"><ShieldCheck size={13} /> Your signature, initials, time and IP address are recorded with agreement version {data.agreementVersion}. You will get a PDF copy in your portal.</p>
      </Card>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#f3f6fa] text-slate-900">
      <header className="bg-[#1e3a5a] text-white">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center gap-3">
          <img src="/logo.png" alt="" className="w-9 h-9 rounded-lg object-cover" onError={e => { e.currentTarget.style.display = 'none'; }} />
          <div><div className="font-bold leading-tight">E&amp;J Retreats</div><div className="text-[11px] text-white/70">Advisor Partner Program</div></div>
          <Building2 size={18} className="ml-auto text-white/60" />
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-4 py-6 space-y-5 pb-16">{children}</main>
    </div>
  );
}
function Card({ children }: { children: React.ReactNode }) { return <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-7">{children}</section>; }
function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return <div className="rounded-xl bg-[#f3f6fa] border border-slate-200 p-3"><div className="text-[11px] uppercase tracking-wider text-slate-500">{label}</div><div className="text-xl font-bold text-[#1e3a5a]">{value}</div><div className="text-xs text-slate-600">{sub}</div></div>;
}
function SectionTitle({ n, title, done }: { n: number; title: string; done: boolean }) {
  return (
    <div className="flex items-center gap-3 mb-4">
      <span className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold ${done ? 'bg-emerald-500 text-white' : 'bg-[#1e3a5a] text-white'}`}>{done ? '✓' : n}</span>
      <h2 className="text-lg font-bold text-slate-900">{title}</h2>
    </div>
  );
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="block text-xs font-semibold text-slate-600 mb-1">{label}</span>{children}</label>;
}
