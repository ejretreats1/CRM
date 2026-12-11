import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStandalonePageScroll } from '../hooks/useStandalonePageScroll';
import {
  LayoutDashboard, Columns3, Users, Wallet, BookOpen, Loader, AlertCircle, Plus, X, Phone, Mail, MessageSquare,
  CalendarDays, RefreshCw, ChevronRight, Rocket, FileText, Home, CheckCircle2, Clock, Gift, Building2, TrendingUp, Download,
} from 'lucide-react';
import { PROGRAM_OVERVIEW, PROGRAM_TAGLINE, TALKING_POINTS } from '../../api/_advisorAgreement';

// ── Types mirror api/advisors.ts portalGet ───────────────────────────────────
type Stage = 'new' | 'contacted' | 'cold' | 'won';
interface PLead { id: string; name: string; email: string; phone: string; propertyAddress: string; propertyType: string; bedrooms: number; estimatedRevenue: number; stage: Stage; notes: string; source: string; scheduledCallAt: string | null; onboardingRequestedAt: string | null; createdAt: string; updatedAt: string }
interface POutreach { id: string; leadId: string | null; ownerId: string | null; contactName: string; contactType: string; type: string; subject: string; notes: string; date: string; outcome: string; followUpDate: string | null }
interface PProperty { id: string; address: string; status: string; joinedAt: string | null; excluded: boolean; hasListing: boolean; ytdGross: number; last30Gross: number; completedStays: number; nextCheckIn: string | null }
interface PClient { id: string; name: string; email: string; phone: string; attributedAt: string; properties: PProperty[] }
interface PLine { key: string; ownerName: string; address: string; reservations: number; gross: number; commission: number; invoicePaidAt: string | null; paidAt: string | null; paidReference: string | null; status: 'pending' | 'payable' | 'paid' | 'none'; dueAt: string | null }
interface PTotals { gross: number; commission: number; paid: number; payable: number; pending: number }
interface PStatement { id: string; period: string; periodLabel: string; rate: number; lines: PLine[]; totals: PTotals; generatedAt: string; sentAt: string | null }
interface PLive { period: string; periodLabel: string; lines: Omit<PLine, 'status' | 'dueAt'>[]; totals: PTotals; estimate: true }
interface PortalData {
  advisor: { id: string; name: string; email: string; phone: string; address: string; market: string; rate: number; status: string; agreementSignedAt: string | null };
  settings: { companyLegalName: string };
  leads: PLead[]; outreach: POutreach[]; clients: PClient[]; statements: PStatement[]; live: PLive[];
  earnings: { ytdCommission: number; paidTotal: number; payableTotal: number; pendingTotal: number; rate: number };
  serverTime: string; today: string;
}
type Tab = 'home' | 'pipeline' | 'clients' | 'earnings' | 'resources';

const CACHE_PREFIX = 'ej-advisor-portal:';
function readCache(key: string): PortalData | null { try { const raw = localStorage.getItem(CACHE_PREFIX + key); return raw ? JSON.parse(raw).data : null; } catch { return null; } }
function writeCache(key: string, data: PortalData) { try { localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ data, savedAt: Date.now() })); } catch { /* ignore */ } }

const money = (n: number) => '$' + Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const money2 = (n: number) => '$' + Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (iso?: string | null) => iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
const fmtShort = (iso?: string | null) => iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—';
const STAGES: { id: Stage; label: string; hint: string; cls: string }[] = [
  { id: 'new',       label: 'New',       hint: 'Registered, not yet reached', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  { id: 'contacted', label: 'In conversation', hint: 'Talking, meeting, walkthrough', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  { id: 'won',       label: 'Signed',    hint: 'Under management (set by E&J)', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { id: 'cold',      label: 'Not now',   hint: 'Parked; revisit later', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
];
const inputCls = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1e3a5a]/25 focus:border-[#1e3a5a]';

async function api(action: string, combined: string, payload: Record<string, unknown>) {
  const r = await fetch('/api/advisors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ flow: 'portal', action, advisor: combined, ...payload }) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? `Request failed (${r.status})`);
  return b;
}

export default function AdvisorPortalPage({ combined }: { combined: string }) {
  const [data, setData] = useState<PortalData | null>(() => readCache(combined));
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<Tab>('home');
  const [leadModal, setLeadModal] = useState<{ lead?: PLead } | null>(null);
  const [activityModal, setActivityModal] = useState<{ leadId?: string; ownerId?: string; name: string } | null>(null);
  const [detailLead, setDetailLead] = useState<PLead | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const r = await fetch(`/api/advisors?flow=portal&advisor=${encodeURIComponent(combined)}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      const b = await r.json();
      if (!r.ok) throw new Error(b.error ?? `Server error (${r.status})`);
      setData(b); writeCache(combined, b); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load your portal.'); }
    finally { setRefreshing(false); }
  }, [combined]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { document.title = 'Advisor Portal · E&J Retreats'; }, []);
  useStandalonePageScroll();

  const followUps = useMemo(() => {
    if (!data) return [];
    return data.leads.filter(l => l.scheduledCallAt && l.stage !== 'won' && l.stage !== 'cold').sort((a, b) => (a.scheduledCallAt ?? '').localeCompare(b.scheduledCallAt ?? ''));
  }, [data]);

  if (error && !data) return <Shell name="" tab={tab} setTab={setTab}><div className="m-4 p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex gap-2"><AlertCircle size={18} className="flex-shrink-0 mt-0.5" />{error}</div></Shell>;
  if (!data) return <Shell name="" tab={tab} setTab={setTab}><div className="flex items-center justify-center py-24 text-slate-500"><Loader className="animate-spin mr-2" size={18} /> Loading your portal…</div></Shell>;

  const { advisor, leads, clients, statements, live, earnings, outreach } = data;
  const first = advisor.name.split(' ')[0];
  const thisMonth = live.find(l => l.period === data.today.slice(0, 7));
  const activeLeads = leads.filter(l => l.stage === 'new' || l.stage === 'contacted');
  const propertyCount = clients.reduce((s, c) => s + c.properties.filter(p => !p.excluded).length, 0);

  function patchLead(lead: PLead) {
    setData(d => d ? { ...d, leads: d.leads.some(l => l.id === lead.id) ? d.leads.map(l => l.id === lead.id ? lead : l) : [lead, ...d.leads] } : d);
    setDetailLead(dl => dl?.id === lead.id ? lead : dl);
  }
  function addOutreach(entry: POutreach) { setData(d => d ? { ...d, outreach: [entry, ...d.outreach] } : d); }

  return (
    <Shell name={advisor.name} tab={tab} setTab={setTab} onRefresh={load} refreshing={refreshing}>
      {error && <div className="mx-4 mt-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs">Showing your last saved copy. {error}</div>}

      {tab === 'home' && (
        <div className="p-4 space-y-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Hi {first} 👋</h1>
            <p className="text-sm text-slate-500">{PROGRAM_TAGLINE}</p>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Tile icon={<TrendingUp size={16} />} label="This month so far" value={money(thisMonth?.totals.commission ?? 0)} sub={`${thisMonth?.lines.reduce((s, l) => s + l.reservations, 0) ?? 0} completed stays · estimate`} accent />
            <Tile icon={<Wallet size={16} />} label="Due to you" value={money(earnings.payableTotal)} sub="client invoice paid, paying within 10 days" />
            <Tile icon={<Clock size={16} />} label="Pending client payment" value={money(earnings.pendingTotal)} sub="earned, waiting on the client's invoice" />
            <Tile icon={<CheckCircle2 size={16} />} label="Paid to date" value={money(earnings.paidTotal)} sub={`${statements.length} statement${statements.length === 1 ? '' : 's'}`} />
          </div>
          <div className="grid lg:grid-cols-2 gap-4">
            <Panel title="Your book" action={<button onClick={() => setTab('clients')} className="text-xs text-[#1e40af] font-semibold">See clients</button>}>
              <div className="grid grid-cols-3 gap-2 text-center">
                <Mini label="Active leads" value={activeLeads.length} />
                <Mini label="Clients" value={clients.length} />
                <Mini label="Properties earning" value={propertyCount} />
              </div>
              <button onClick={() => setLeadModal({})} className="mt-3 w-full flex items-center justify-center gap-2 bg-[#1e3a5a] hover:bg-[#162c46] text-white text-sm font-semibold rounded-lg py-2.5"><Plus size={16} /> Register a new lead</button>
              <p className="text-[11px] text-slate-500 mt-2">Register every owner you talk to. Registration is what attributes the client to you (Agreement §7).</p>
            </Panel>
            <Panel title="Follow-ups" action={<button onClick={() => setTab('pipeline')} className="text-xs text-[#1e40af] font-semibold">Pipeline</button>}>
              {followUps.length === 0 ? <p className="text-sm text-slate-500">No follow-ups scheduled. Open a lead and set a next-step date.</p> : (
                <ul className="divide-y divide-slate-100">
                  {followUps.slice(0, 6).map(l => {
                    const overdue = (l.scheduledCallAt ?? '') < data.today;
                    return (
                      <li key={l.id} className="py-2 flex items-center gap-3 cursor-pointer" onClick={() => setDetailLead(l)}>
                        <CalendarDays size={16} className={overdue ? 'text-red-500' : 'text-slate-400'} />
                        <div className="flex-1 min-w-0"><div className="text-sm font-medium text-slate-900 truncate">{l.name}</div><div className="text-xs text-slate-500 truncate">{l.propertyAddress || 'No address yet'}</div></div>
                        <span className={`text-xs font-semibold ${overdue ? 'text-red-600' : 'text-slate-600'}`}>{fmtShort(l.scheduledCallAt)}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>
          <Panel title="Recent activity">
            {outreach.length === 0 ? <p className="text-sm text-slate-500">Log calls, meetings and walkthroughs so we can back you up.</p> : (
              <ul className="divide-y divide-slate-100">{outreach.slice(0, 8).map(o => <ActivityRow key={o.id} o={o} />)}</ul>
            )}
          </Panel>
          <Panel title="Your profile">
            <div className="text-sm text-slate-700 space-y-1">
              <div><span className="text-slate-500">Email</span> · {advisor.email}</div>
              <div><span className="text-slate-500">Phone</span> · {advisor.phone || '—'}</div>
              <div><span className="text-slate-500">Market</span> · {advisor.market || '—'}</div>
              <div><span className="text-slate-500">Commission</span> · {advisor.rate}% of gross accommodation revenue</div>
              <div><span className="text-slate-500">Agreement</span> · signed {fmtDate(advisor.agreementSignedAt)} · <a className="text-[#1e40af] font-medium inline-flex items-center gap-1" href={`/api/advisors?flow=agreement-pdf&advisor=${encodeURIComponent(combined)}`} target="_blank" rel="noreferrer"><Download size={12} /> PDF</a></div>
            </div>
          </Panel>
        </div>
      )}

      {tab === 'pipeline' && (
        <div className="p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div><h1 className="text-xl font-bold text-slate-900">Pipeline</h1><p className="text-xs text-slate-500">{leads.length} registered · {activeLeads.length} active</p></div>
            <button onClick={() => setLeadModal({})} className="flex items-center gap-1.5 bg-[#1e3a5a] text-white text-sm font-semibold rounded-lg px-3 py-2"><Plus size={16} /> Add lead</button>
          </div>
          <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-3">
            {STAGES.map(st => {
              const items = leads.filter(l => l.stage === st.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
              return (
                <div key={st.id} className="bg-white rounded-xl border border-slate-200 p-3">
                  <div className="flex items-center justify-between mb-2"><span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${st.cls}`}>{st.label}</span><span className="text-xs text-slate-400">{items.length}</span></div>
                  <p className="text-[11px] text-slate-400 mb-2">{st.hint}</p>
                  <div className="space-y-2">
                    {items.map(l => (
                      <button key={l.id} onClick={() => setDetailLead(l)} className="w-full text-left rounded-lg border border-slate-200 hover:border-[#1e3a5a]/40 bg-white p-2.5">
                        <div className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">{l.name}{l.onboardingRequestedAt && <Rocket size={12} className="text-emerald-600" />}</div>
                        <div className="text-xs text-slate-500 truncate">{l.propertyAddress || 'No address yet'}</div>
                        <div className="text-[11px] text-slate-400 mt-1 flex justify-between"><span>{l.propertyType}{l.bedrooms ? ` · ${l.bedrooms} bd` : ''}</span>{l.scheduledCallAt && <span className={(l.scheduledCallAt < data.today) ? 'text-red-600 font-semibold' : ''}>↻ {fmtShort(l.scheduledCallAt)}</span>}</div>
                      </button>
                    ))}
                    {items.length === 0 && <div className="text-xs text-slate-300 text-center py-3">Empty</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'clients' && (
        <div className="p-4 space-y-4">
          <div><h1 className="text-xl font-bold text-slate-900">Clients</h1><p className="text-xs text-slate-500">Owners attributed to you. You are their point of contact; E&amp;J runs the operations.</p></div>
          {clients.length === 0 && <Panel title="No clients yet"><p className="text-sm text-slate-500">When an owner you registered signs with E&amp;J Retreats, they show up here with every property and its revenue.</p></Panel>}
          {clients.map(c => (
            <Panel key={c.id} title={c.name} action={<button onClick={() => setActivityModal({ ownerId: c.id, name: c.name })} className="text-xs text-[#1e40af] font-semibold">Log activity</button>}>
              <div className="text-xs text-slate-500 mb-3 flex flex-wrap gap-x-4 gap-y-1">
                {c.email && <a className="inline-flex items-center gap-1" href={`mailto:${c.email}`}><Mail size={12} /> {c.email}</a>}
                {c.phone && <a className="inline-flex items-center gap-1" href={`tel:${c.phone}`}><Phone size={12} /> {c.phone}</a>}
                <span>Client since {fmtDate(c.attributedAt)}</span>
              </div>
              <div className="space-y-2">
                {c.properties.map(p => (
                  <div key={p.id} className={`rounded-lg border p-3 ${p.excluded ? 'border-dashed border-slate-200 opacity-70' : 'border-slate-200'}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0"><div className="text-sm font-semibold text-slate-900 flex items-center gap-1.5"><Home size={14} className="text-slate-400 flex-shrink-0" /><span className="truncate">{p.address || 'Property'}</span></div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{p.status}{p.excluded ? ' · not commissionable' : ''}{!p.hasListing && !p.excluded ? ' · not yet linked to a listing' : ''}{p.nextCheckIn ? ` · next check-in ${fmtShort(p.nextCheckIn)}` : ''}</div></div>
                      <div className="text-right flex-shrink-0"><div className="text-sm font-bold text-[#1e3a5a]">{money(p.ytdGross)}</div><div className="text-[10px] text-slate-500">gross YTD · {p.completedStays} stays</div></div>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-slate-600"><span>Last 30 days: <strong>{money(p.last30Gross)}</strong></span><span>Your {advisor.rate}% YTD: <strong>{money(p.ytdGross * advisor.rate / 100)}</strong></span></div>
                  </div>
                ))}
                {c.properties.length === 0 && <p className="text-xs text-slate-400">No properties on file yet.</p>}
              </div>
            </Panel>
          ))}
        </div>
      )}

      {tab === 'earnings' && (
        <div className="p-4 space-y-4">
          <div><h1 className="text-xl font-bold text-slate-900">Earnings</h1><p className="text-xs text-slate-500">{advisor.rate}% of gross accommodation revenue on completed stays. Paid within 10 days after each client's monthly invoice is paid.</p></div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Tile icon={<Gift size={16} />} label="Earned this year" value={money(earnings.ytdCommission)} sub="from issued statements" accent />
            <Tile icon={<Wallet size={16} />} label="Due to you" value={money2(earnings.payableTotal)} sub="paying within 10 days" />
            <Tile icon={<Clock size={16} />} label="Pending" value={money2(earnings.pendingTotal)} sub="waiting on client invoice" />
            <Tile icon={<CheckCircle2 size={16} />} label="Paid" value={money2(earnings.paidTotal)} sub="all time" />
          </div>
          {live.map(l => (
            <Panel key={l.period} title={`${l.periodLabel} · live estimate`} action={<span className="text-[11px] text-slate-400">updates as stays complete</span>}>
              <LinesTable lines={l.lines.map(x => ({ ...x, status: 'pending' as const, dueAt: null }))} totals={l.totals} estimate />
            </Panel>
          ))}
          {statements.length === 0 && <Panel title="Statements"><p className="text-sm text-slate-500">Your first monthly statement is issued after your first full month with a client under management.</p></Panel>}
          {statements.map(s => (
            <Panel key={s.id} title={`${s.periodLabel} statement`} action={<span className="text-[11px] text-slate-400">issued {fmtDate(s.generatedAt)}</span>}>
              <LinesTable lines={s.lines} totals={s.totals} />
            </Panel>
          ))}
          <p className="text-[11px] text-slate-400">Report any discrepancy in writing within 30 days of a statement (Agreement §6.5). Partial refunds and chargebacks reduce commissionable revenue and are reconciled on a later statement.</p>
        </div>
      )}

      {tab === 'resources' && (
        <div className="p-4 space-y-4">
          <div><h1 className="text-xl font-bold text-slate-900">Resources</h1><p className="text-xs text-slate-500">What to say, what we handle, and how you get paid.</p></div>
          <Panel title="Talking points for owners">
            <ul className="space-y-2 text-sm text-slate-700">{TALKING_POINTS.map((t, i) => <li key={i} className="flex gap-2"><ChevronRight size={16} className="text-[#1e40af] flex-shrink-0 mt-0.5" /><span>{t}</span></li>)}</ul>
          </Panel>
          <Panel title="How a deal flows">
            <ol className="list-decimal pl-5 text-sm text-slate-700 space-y-1.5">
              <li><strong>Register the lead</strong> in your Pipeline the day you first talk to them.</li>
              <li>Learn about the property: address, bedrooms, current use. Offer a <strong>free revenue projection</strong>; we run it and send you a report to share.</li>
              <li>Introduce E&amp;J Retreats. Ethan or Jess can join a call or walkthrough.</li>
              <li>When the owner is ready, tap <strong>Ready to onboard</strong> on the lead. We send the management agreement and onboarding form.</li>
              <li>Once signed, the lead becomes a <strong>Client</strong> in your portal and every completed stay on their properties earns your {advisor.rate}%.</li>
              <li>Stay in touch monthly. Pass operational questions (guests, cleaning, maintenance, statements) to the E&amp;J team.</li>
            </ol>
          </Panel>
          <Panel title="Not in scope">
            <p className="text-sm text-slate-700">Long-term residential leasing, tenant placement, real estate sales and anything that needs a license you do not hold. Never collect money from owners or guests, promise occupancy or revenue, or sign anything on E&amp;J's behalf. See §1 and §5 of your agreement.</p>
          </Panel>
          {PROGRAM_OVERVIEW.map(s => (
            <Panel key={s.title} title={s.title}>
              {s.intro && <p className="text-sm text-slate-700 mb-2">{s.intro.replace(/\{\{rate\}\}/g, String(advisor.rate))}</p>}
              {s.bullets && <ul className="list-disc pl-5 text-sm text-slate-700 space-y-1">{s.bullets.map((b, i) => <li key={i}>{b.replace(/\{\{rate\}\}/g, String(advisor.rate))}</li>)}</ul>}
              {s.outro && <p className="text-sm text-slate-600 mt-2">{s.outro.replace(/\{\{rate\}\}/g, String(advisor.rate))}</p>}
            </Panel>
          ))}
          <Panel title="Your agreement">
            <a className="inline-flex items-center gap-2 text-sm text-[#1e40af] font-semibold" href={`/api/advisors?flow=agreement-pdf&advisor=${encodeURIComponent(combined)}`} target="_blank" rel="noreferrer"><FileText size={16} /> Download signed agreement (PDF)</a>
          </Panel>
        </div>
      )}

      {leadModal && <LeadModal combined={combined} lead={leadModal.lead} onClose={() => setLeadModal(null)} onSaved={l => { patchLead(l); setLeadModal(null); }} />}
      {detailLead && (
        <LeadDetail lead={detailLead} outreach={outreach.filter(o => o.leadId === detailLead.id)} combined={combined} today={data.today}
          onClose={() => setDetailLead(null)} onEdit={() => setLeadModal({ lead: detailLead })} onLog={() => setActivityModal({ leadId: detailLead.id, name: detailLead.name })}
          onUpdated={patchLead} />
      )}
      {activityModal && <ActivityModal combined={combined} target={activityModal} onClose={() => setActivityModal(null)} onSaved={(entry, followUp) => { addOutreach(entry); if (activityModal.leadId && followUp) setData(d => d ? { ...d, leads: d.leads.map(l => l.id === activityModal.leadId ? { ...l, scheduledCallAt: followUp } : l) } : d); setActivityModal(null); }} />}
    </Shell>
  );
}

// ── Layout ───────────────────────────────────────────────────────────────────
const TABS: { id: Tab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'home', label: 'Home', icon: LayoutDashboard }, { id: 'pipeline', label: 'Pipeline', icon: Columns3 }, { id: 'clients', label: 'Clients', icon: Users },
  { id: 'earnings', label: 'Earnings', icon: Wallet }, { id: 'resources', label: 'Resources', icon: BookOpen },
];
function Shell({ name, tab, setTab, onRefresh, refreshing, children }: { name: string; tab: Tab; setTab: (t: Tab) => void; onRefresh?: () => void; refreshing?: boolean; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#f3f6fa] text-slate-900 flex">
      <aside className="hidden lg:flex w-60 flex-col bg-[#1e3a5a] text-white flex-shrink-0">
        <div className="px-5 py-5 border-b border-white/10 flex items-center gap-3"><img src="/logo.png" alt="" className="w-9 h-9 rounded-lg object-cover" onError={e => { e.currentTarget.style.display = 'none'; }} /><div><div className="font-bold text-sm">E&amp;J Retreats</div><div className="text-[11px] text-white/60">Advisor Portal</div></div></div>
        <nav className="p-3 space-y-0.5 flex-1">{TABS.map(t => <button key={t.id} onClick={() => setTab(t.id)} className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${tab === t.id ? 'bg-white/15 text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'}`}><t.icon size={18} /> {t.label}</button>)}</nav>
        <div className="p-4 border-t border-white/10 text-xs text-white/60 truncate">{name}</div>
      </aside>
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="lg:hidden bg-[#1e3a5a] text-white px-4 py-3 flex items-center gap-2 sticky top-0 z-20"><Building2 size={18} className="text-white/70" /><span className="font-bold text-sm flex-1">Advisor Portal</span>{onRefresh && <button onClick={onRefresh} className="p-1.5 rounded-lg hover:bg-white/10"><RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} /></button>}</header>
        <div className="hidden lg:flex items-center justify-end px-4 py-2">{onRefresh && <button onClick={onRefresh} className="text-xs text-slate-500 hover:text-slate-800 inline-flex items-center gap-1.5"><RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> Refresh</button>}</div>
        <main className="flex-1 max-w-5xl w-full mx-auto pb-24 lg:pb-8">{children}</main>
        <nav className="lg:hidden fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 z-20" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
          <div className="flex h-14">{TABS.map(t => <button key={t.id} onClick={() => setTab(t.id)} className={`flex-1 flex flex-col items-center justify-center gap-0.5 ${tab === t.id ? 'text-[#1e3a5a]' : 'text-slate-400'}`}><t.icon size={21} strokeWidth={tab === t.id ? 2.4 : 1.8} /><span className="text-[10px] font-medium">{t.label}</span></button>)}</div>
        </nav>
      </div>
    </div>
  );
}
function Panel({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return <section className="bg-white rounded-xl border border-slate-200 p-4"><div className="flex items-center justify-between mb-3"><h2 className="text-sm font-bold text-slate-900">{title}</h2>{action}</div>{children}</section>;
}
function Tile({ icon, label, value, sub, accent }: { icon: React.ReactNode; label: string; value: string; sub?: string; accent?: boolean }) {
  return <div className={`rounded-xl border p-3.5 ${accent ? 'bg-[#1e3a5a] border-[#1e3a5a] text-white' : 'bg-white border-slate-200'}`}><div className={`flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide ${accent ? 'text-white/70' : 'text-slate-500'}`}>{icon}{label}</div><div className="text-2xl font-bold mt-1">{value}</div>{sub && <div className={`text-[11px] mt-0.5 ${accent ? 'text-white/70' : 'text-slate-500'}`}>{sub}</div>}</div>;
}
function Mini({ label, value }: { label: string; value: number }) { return <div className="rounded-lg bg-slate-50 border border-slate-200 py-2"><div className="text-lg font-bold text-slate-900">{value}</div><div className="text-[10px] text-slate-500">{label}</div></div>; }
function ActivityRow({ o }: { o: POutreach }) {
  const Icon = o.type === 'call' ? Phone : o.type === 'email' ? Mail : o.type === 'text' ? MessageSquare : o.type === 'meeting' ? Users : FileText;
  return <li className="py-2 flex gap-3"><Icon size={15} className="text-slate-400 mt-0.5 flex-shrink-0" /><div className="min-w-0 flex-1"><div className="text-sm text-slate-900"><span className="font-medium">{o.contactName}</span> <span className="text-slate-500">· {o.subject || o.type}</span></div>{o.notes && <div className="text-xs text-slate-500 truncate">{o.notes}</div>}</div><span className="text-[11px] text-slate-400 flex-shrink-0">{fmtShort(o.date)}</span></li>;
}
function StatusPill({ s }: { s: PLine['status'] }) {
  const m = { paid: ['Paid', 'bg-emerald-50 text-emerald-700 border-emerald-200'], payable: ['Due', 'bg-sky-50 text-sky-700 border-sky-200'], pending: ['Pending client', 'bg-amber-50 text-amber-700 border-amber-200'], none: ['—', 'bg-slate-50 text-slate-400 border-slate-200'] }[s];
  return <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${m[1]}`}>{m[0]}</span>;
}
function LinesTable({ lines, totals, estimate }: { lines: PLine[]; totals: PTotals; estimate?: boolean }) {
  return (
    <div>
      {lines.length === 0 ? <p className="text-sm text-slate-500">No completed stays on your properties this month.</p> : (
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-[10px] uppercase tracking-wide text-slate-500"><th className="text-left py-1.5 pr-2 font-semibold">Client / property</th><th className="text-right py-1.5 px-2 font-semibold">Stays</th><th className="text-right py-1.5 px-2 font-semibold">Gross accom.</th><th className="text-right py-1.5 px-2 font-semibold">Your cut</th>{!estimate && <th className="text-left py-1.5 pl-2 font-semibold">Status</th>}</tr></thead>
          <tbody>{lines.map(l => <tr key={l.key} className="border-t border-slate-100"><td className="py-2 pr-2"><div className="font-medium text-slate-900">{l.ownerName}</div><div className="text-[11px] text-slate-500">{l.address}</div></td><td className="text-right px-2 text-slate-600">{l.reservations}</td><td className="text-right px-2 text-slate-600">{money2(l.gross)}</td><td className="text-right px-2 font-semibold text-[#1e3a5a]">{money2(l.commission)}</td>{!estimate && <td className="pl-2"><StatusPill s={l.status} />{l.status === 'payable' && l.dueAt && <div className="text-[10px] text-slate-400">by {fmtShort(l.dueAt)}</div>}{l.status === 'paid' && l.paidAt && <div className="text-[10px] text-slate-400">{fmtShort(l.paidAt)}{l.paidReference ? ` · ${l.paidReference}` : ''}</div>}</td>}</tr>)}</tbody></table></div>
      )}
      <div className="mt-3 pt-3 border-t border-slate-200 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600"><span>Gross <strong className="text-slate-900">{money2(totals.gross)}</strong></span><span>Commission <strong className="text-[#1e3a5a]">{money2(totals.commission)}</strong></span>{!estimate && <><span>Paid <strong>{money2(totals.paid)}</strong></span><span>Due <strong>{money2(totals.payable)}</strong></span><span>Pending <strong>{money2(totals.pending)}</strong></span></>}</div>
    </div>
  );
}

// ── Modals ───────────────────────────────────────────────────────────────────
function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onClose}>
      <div className={`bg-white w-full ${wide ? 'sm:max-w-2xl' : 'sm:max-w-lg'} rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[92vh] overflow-y-auto`} onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between"><h3 className="font-bold text-slate-900">{title}</h3><button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100"><X size={18} /></button></div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

function LeadModal({ combined, lead, onClose, onSaved }: { combined: string; lead?: PLead; onClose: () => void; onSaved: (l: PLead) => void }) {
  const [f, setF] = useState({ name: lead?.name ?? '', email: lead?.email ?? '', phone: lead?.phone ?? '', propertyAddress: lead?.propertyAddress ?? '', propertyType: lead?.propertyType ?? '', bedrooms: lead?.bedrooms ?? 0, estimatedRevenue: lead?.estimatedRevenue ?? 0, stage: (lead?.stage === 'won' ? 'contacted' : lead?.stage ?? 'new') as 'new' | 'contacted' | 'cold', notes: lead?.notes ?? '', scheduledCallAt: lead?.scheduledCallAt?.slice(0, 10) ?? '' });
  const [saving, setSaving] = useState(false); const [err, setErr] = useState('');
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(p => ({ ...p, [k]: v }));
  async function save() {
    if (!f.name.trim()) { setErr('Name is required.'); return; }
    if (!f.email.trim() && !f.phone.trim()) { setErr('Add an email or a phone number so we can match this owner.'); return; }
    setSaving(true); setErr('');
    try { const b = await api('lead-upsert', combined, { lead: { ...(lead ? { id: lead.id } : {}), ...f, scheduledCallAt: f.scheduledCallAt || null } }); onSaved(b.lead); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(false); }
  }
  return (
    <Modal title={lead ? 'Edit lead' : 'Register a lead'} onClose={onClose}>
      <div className="grid sm:grid-cols-2 gap-3">
        <L label="Owner name *"><input className={inputCls} value={f.name} onChange={e => set('name', e.target.value)} /></L>
        <L label="Phone"><input className={inputCls} type="tel" value={f.phone} onChange={e => set('phone', e.target.value)} /></L>
        <L label="Email"><input className={inputCls} type="email" value={f.email} onChange={e => set('email', e.target.value)} /></L>
        <L label="Property address"><input className={inputCls} value={f.propertyAddress} onChange={e => set('propertyAddress', e.target.value)} placeholder="Street, City, State" /></L>
        <L label="Property type"><select className={inputCls} value={f.propertyType} onChange={e => set('propertyType', e.target.value)}><option value="">Select…</option>{['House', 'Condo', 'Townhouse', 'Cabin', 'Apartment', 'Multi-unit', 'Other'].map(t => <option key={t}>{t}</option>)}</select></L>
        <L label="Bedrooms"><input className={inputCls} type="number" min={0} value={f.bedrooms} onChange={e => set('bedrooms', Number(e.target.value))} /></L>
        <L label="Stage"><select className={inputCls} value={f.stage} onChange={e => set('stage', e.target.value as typeof f.stage)}><option value="new">New</option><option value="contacted">In conversation</option><option value="cold">Not now</option></select></L>
        <L label="Next follow-up"><input className={inputCls} type="date" value={f.scheduledCallAt} onChange={e => set('scheduledCallAt', e.target.value)} /></L>
      </div>
      <L label="Notes"><textarea className={`${inputCls} min-h-[90px]`} value={f.notes} onChange={e => set('notes', e.target.value)} placeholder="How you know them, what they said, current use of the property…" /></L>
      {err && <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mt-3">{err}</p>}
      <div className="flex justify-end gap-2 mt-4"><button onClick={onClose} className="px-4 py-2 text-sm text-slate-600">Cancel</button><button onClick={save} disabled={saving} className="px-4 py-2 text-sm font-semibold bg-[#1e3a5a] text-white rounded-lg disabled:opacity-50">{saving ? 'Saving…' : lead ? 'Save' : 'Register lead'}</button></div>
      {!lead && <p className="text-[11px] text-slate-500 mt-3">Registering tells E&amp;J this owner is yours. If they are already a client or registered by someone else, we will let you know.</p>}
    </Modal>
  );
}

function LeadDetail({ lead, outreach, combined, today, onClose, onEdit, onLog, onUpdated }: { lead: PLead; outreach: POutreach[]; combined: string; today: string; onClose: () => void; onEdit: () => void; onLog: () => void; onUpdated: (l: PLead) => void }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const st = STAGES.find(s => s.id === lead.stage)!;
  async function move(stage: 'new' | 'contacted' | 'cold') {
    setBusy(true); setErr('');
    try { const b = await api('lead-upsert', combined, { lead: { id: lead.id, name: lead.name, email: lead.email, phone: lead.phone, propertyAddress: lead.propertyAddress, propertyType: lead.propertyType, bedrooms: lead.bedrooms, estimatedRevenue: lead.estimatedRevenue, stage, notes: lead.notes, scheduledCallAt: lead.scheduledCallAt } }); onUpdated(b.lead); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Failed.'); } finally { setBusy(false); }
  }
  async function ready() {
    const note = prompt('Anything we should know before we reach out? (optional)') ?? '';
    setBusy(true); setErr('');
    try { const b = await api('request-onboarding', combined, { leadId: lead.id, note }); onUpdated(b.lead); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Failed.'); } finally { setBusy(false); }
  }
  return (
    <Modal title={lead.name} onClose={onClose} wide>
      <div className="flex flex-wrap items-center gap-2 mb-3"><span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${st.cls}`}>{st.label}</span>{lead.onboardingRequestedAt && <span className="text-xs text-emerald-700 inline-flex items-center gap-1"><Rocket size={12} /> Ready to onboard sent {fmtShort(lead.onboardingRequestedAt)}</span>}{lead.scheduledCallAt && <span className={`text-xs ${lead.scheduledCallAt < today ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>Follow up {fmtDate(lead.scheduledCallAt)}</span>}</div>
      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-sm text-slate-700 mb-3">
        <div>{lead.phone ? <a href={`tel:${lead.phone}`} className="inline-flex items-center gap-1.5"><Phone size={13} /> {lead.phone}</a> : <span className="text-slate-400">No phone</span>}</div>
        <div>{lead.email ? <a href={`mailto:${lead.email}`} className="inline-flex items-center gap-1.5"><Mail size={13} /> {lead.email}</a> : <span className="text-slate-400">No email</span>}</div>
        <div className="sm:col-span-2"><Home size={13} className="inline mr-1.5" />{lead.propertyAddress || 'No address yet'}{lead.propertyType ? ` · ${lead.propertyType}` : ''}{lead.bedrooms ? ` · ${lead.bedrooms} bd` : ''}</div>
      </div>
      {lead.notes && <p className="text-sm text-slate-600 whitespace-pre-wrap bg-slate-50 rounded-lg p-3 mb-3">{lead.notes}</p>}
      <div className="flex flex-wrap gap-2 mb-4">
        <button onClick={onLog} className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 hover:bg-slate-50">Log a call / meeting</button>
        <button onClick={onEdit} className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 hover:bg-slate-50">Edit</button>
        {lead.stage !== 'won' && <>
          {lead.stage !== 'contacted' && <button disabled={busy} onClick={() => move('contacted')} className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 text-amber-700 hover:bg-amber-50">Mark in conversation</button>}
          {lead.stage !== 'cold' && <button disabled={busy} onClick={() => move('cold')} className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50">Not now</button>}
          {lead.stage === 'cold' && <button disabled={busy} onClick={() => move('new')} className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-sky-300 text-sky-700 hover:bg-sky-50">Reopen</button>}
          {!lead.onboardingRequestedAt && <button disabled={busy} onClick={ready} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center gap-1"><Rocket size={13} /> Ready to onboard</button>}
        </>}
      </div>
      {err && <p className="text-sm text-red-700 mb-3">{err}</p>}
      <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-1">Activity</h4>
      {outreach.length === 0 ? <p className="text-sm text-slate-400">Nothing logged yet.</p> : <ul className="divide-y divide-slate-100">{outreach.map(o => <ActivityRow key={o.id} o={o} />)}</ul>}
    </Modal>
  );
}

function ActivityModal({ combined, target, onClose, onSaved }: { combined: string; target: { leadId?: string; ownerId?: string; name: string }; onClose: () => void; onSaved: (e: POutreach, followUp: string | null) => void }) {
  const [f, setF] = useState({ type: 'call', subject: '', notes: '', outcome: 'neutral', followUpDate: '' });
  const [saving, setSaving] = useState(false); const [err, setErr] = useState('');
  async function save() {
    setSaving(true); setErr('');
    try { const b = await api('outreach-add', combined, { entry: { leadId: target.leadId ?? null, ownerId: target.ownerId ?? null, ...f, followUpDate: f.followUpDate || null } }); onSaved(b.entry, f.followUpDate || null); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(false); }
  }
  return (
    <Modal title={`Log activity · ${target.name}`} onClose={onClose}>
      <div className="grid sm:grid-cols-2 gap-3">
        <L label="Type"><select className={inputCls} value={f.type} onChange={e => setF(p => ({ ...p, type: e.target.value }))}>{[['call', 'Call'], ['text', 'Text'], ['email', 'Email'], ['meeting', 'Meeting / walkthrough'], ['other', 'Other']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></L>
        <L label="Outcome"><select className={inputCls} value={f.outcome} onChange={e => setF(p => ({ ...p, outcome: e.target.value }))}>{[['positive', 'Positive'], ['neutral', 'Neutral'], ['negative', 'Negative'], ['no_response', 'No response']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></L>
        <L label="Subject"><input className={inputCls} value={f.subject} onChange={e => setF(p => ({ ...p, subject: e.target.value }))} placeholder="Intro call, walkthrough, follow-up…" /></L>
        <L label="Next follow-up"><input className={inputCls} type="date" value={f.followUpDate} onChange={e => setF(p => ({ ...p, followUpDate: e.target.value }))} /></L>
      </div>
      <L label="Notes"><textarea className={`${inputCls} min-h-[90px]`} value={f.notes} onChange={e => setF(p => ({ ...p, notes: e.target.value }))} /></L>
      {err && <p className="text-sm text-red-700 mt-2">{err}</p>}
      <div className="flex justify-end gap-2 mt-4"><button onClick={onClose} className="px-4 py-2 text-sm text-slate-600">Cancel</button><button onClick={save} disabled={saving} className="px-4 py-2 text-sm font-semibold bg-[#1e3a5a] text-white rounded-lg disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button></div>
    </Modal>
  );
}
function L({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block mt-2 sm:mt-0"><span className="block text-xs font-semibold text-slate-600 mb-1">{label}</span>{children}</label>; }
