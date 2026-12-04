import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Send, X, Loader, UserCheck, UserX, FileText, Link2, Copy, Check, Settings2, RefreshCw, Wallet, Users, ChevronDown, ChevronUp, Trash2, Banknote } from 'lucide-react';
import type { Owner } from '../types';

interface Line { key: string; ownerId: string; ownerName: string; propertyId: string; address: string; reservations: number; gross: number; commission: number; invoicePaidAt: string | null; paidAt: string | null; paidReference: string | null; status: 'pending' | 'payable' | 'paid' | 'none'; dueAt: string | null }
interface Totals { gross: number; commission: number; paid: number; payable: number; pending: number }
interface Statement { id: string; period: string; periodLabel: string; rate: number; lines: Line[]; totals: Totals; generatedAt: string; sentAt: string | null }
interface Advisor {
  id: string; name: string; email: string; phone: string; address: string; market: string; status: 'invited' | 'active' | 'inactive'; rate: number;
  agreementSignedAt: string | null; agreementVersion: string | null; createdAt: string; endedAt: string | null; notes: string;
  hasInvite: boolean; inviteUrl: string | null; portalUrl: string | null; invitedAt: string | null;
  leadCount: number; wonCount: number; clientCount: number; totals: { commission: number; paid: number; payable: number; pending: number }; statements: Statement[];
}
interface ProgramSettings { companyLegalName: string; authorizedRep: string; authorizedTitle: string }

const money = (n: number) => '$' + Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (iso?: string | null) => iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
const inputCls = 'w-full bg-[#0f1923] border border-[#1e2d45] rounded-lg px-3 py-2 text-sm text-white placeholder:text-[#3a5070] focus:outline-none focus:border-[#4a90d9]';
const btn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50';
const btnPrimary = `${btn} bg-[#4a90d9] hover:bg-[#3a80c9] text-white`;
const btnGhost = `${btn} border border-[#1e2d45] text-[#b8d4f0] hover:bg-[#1e2d45]`;

async function post(action: string, payload: Record<string, unknown>) {
  const r = await fetch('/api/advisors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ flow: 'admin', action, ...payload }) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? `Request failed (${r.status})`);
  return b;
}
function lastMonth(): string { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); }

interface Props { owners: Owner[]; onAssignOwner: (ownerId: string, advisorId: string | null) => Promise<void> }

export default function Advisors({ owners, onAssignOwner }: Props) {
  const [advisors, setAdvisors] = useState<Advisor[]>([]);
  const [settings, setSettings] = useState<ProgramSettings>({ companyLegalName: 'E&J Retreats', authorizedRep: '', authorizedTitle: '' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState<'add' | 'settings' | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [period, setPeriod] = useState(lastMonth());
  const [generating, setGenerating] = useState(false);
  const [flash, setFlash] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/advisors?flow=admin&action=list', { cache: 'no-store' });
      const b = await r.json();
      if (!r.ok) throw new Error(b.error ?? 'Failed to load advisors');
      setAdvisors(b.advisors); setSettings(b.settings); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed to load.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(''), 4000); return () => clearTimeout(t); }, [flash]);

  const totals = useMemo(() => advisors.reduce((s, a) => ({ payable: s.payable + a.totals.payable, pending: s.pending + a.totals.pending, paid: s.paid + a.totals.paid }), { payable: 0, pending: 0, paid: 0 }), [advisors]);
  const active = advisors.filter(a => a.status === 'active');

  async function generate() {
    setGenerating(true);
    try { const b = await post('generate-statements', { period }); setFlash(`Built ${b.statements.length} statement${b.statements.length === 1 ? '' : 's'} for ${b.periodLabel}.`); await load(); }
    catch (e) { alert(e instanceof Error ? e.message : 'Failed'); } finally { setGenerating(false); }
  }

  return (
    <div className="p-4 lg:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">Property Advisors</h1>
          <p className="text-sm text-[#3a5070]">Partner program: invite advisors, attribute clients, issue monthly commission statements.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setModal('settings')} className={btnGhost}><Settings2 size={14} /> Program settings</button>
          <button onClick={load} className={btnGhost}><RefreshCw size={14} /></button>
          <button onClick={() => setModal('add')} className={btnPrimary}><Plus size={14} /> Invite advisor</button>
        </div>
      </div>
      {flash && <div className="bg-[#0a2518] border border-[#1e4030] text-[#5ce0a0] text-sm rounded-lg px-4 py-2">{flash}</div>}
      {error && <div className="bg-[#2a0e0e] border border-[#5a1a1a] text-[#e05c5c] text-sm rounded-lg px-4 py-3">{error}{/relation|does not exist|migration/i.test(error) && <div className="text-xs mt-1 text-[#e08c8c]">Run supabase-advisor-program-migration.sql in the Supabase SQL Editor first.</div>}</div>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile icon={<Users size={14} />} label="Active advisors" value={String(active.length)} sub={`${advisors.filter(a => a.status === 'invited').length} invited, ${advisors.filter(a => a.status === 'inactive').length} inactive`} />
        <Tile icon={<Wallet size={14} />} label="Commission due now" value={money(totals.payable)} sub="client invoices paid; pay within 10 days" warn={totals.payable > 0} />
        <Tile icon={<Banknote size={14} />} label="Pending client payment" value={money(totals.pending)} sub="mark invoices paid to release" />
        <Tile icon={<Check size={14} />} label="Paid all time" value={money(totals.paid)} />
      </div>

      <section className="bg-[#1a2335] border border-[#1e2d45] rounded-xl p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div><h2 className="text-sm font-bold text-white">Monthly statements</h2><p className="text-xs text-[#3a5070]">Builds one statement per signed advisor from completed stays in the PMS sync. Re-running keeps paid flags. Then mark each client's invoice paid as it comes in.</p></div>
          <div className="ml-auto flex items-center gap-2">
            <input type="month" value={period} onChange={e => setPeriod(e.target.value)} max={lastMonth()} className={`${inputCls} !w-auto`} />
            <button onClick={generate} disabled={generating || !period} className={btnPrimary}>{generating ? <Loader size={14} className="animate-spin" /> : <FileText size={14} />} Build statements</button>
          </div>
        </div>
      </section>

      {loading ? <div className="text-sm text-[#3a5070] flex items-center gap-2"><Loader size={16} className="animate-spin" /> Loading…</div> : (
        <div className="space-y-3">
          {advisors.length === 0 && <div className="text-sm text-[#3a5070] bg-[#1a2335] border border-[#1e2d45] rounded-xl p-6 text-center">No advisors yet. Invite the first one: they get an email, sign the agreement online, and their portal unlocks.</div>}
          {advisors.map(a => (
            <AdvisorCard key={a.id} a={a} owners={owners} open={openId === a.id} onToggle={() => setOpenId(openId === a.id ? null : a.id)} onChanged={load} onFlash={setFlash} onAssignOwner={onAssignOwner} />
          ))}
        </div>
      )}

      {modal === 'add' && <AddAdvisorModal onClose={() => setModal(null)} onCreated={(msg) => { setModal(null); setFlash(msg); load(); }} />}
      {modal === 'settings' && <SettingsModal settings={settings} onClose={() => setModal(null)} onSaved={s => { setSettings(s); setModal(null); setFlash('Program settings saved.'); }} />}
    </div>
  );
}

function Tile({ icon, label, value, sub, warn }: { icon: React.ReactNode; label: string; value: string; sub?: string; warn?: boolean }) {
  return <div className={`rounded-xl border p-3.5 ${warn ? 'bg-[#1a1800] border-[#3a3200]' : 'bg-[#1a2335] border-[#1e2d45]'}`}><div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#3a5070]">{icon}{label}</div><div className={`text-xl font-bold mt-1 ${warn ? 'text-[#d0954a]' : 'text-white'}`}>{value}</div>{sub && <div className="text-[11px] text-[#3a5070] mt-0.5">{sub}</div>}</div>;
}
function StatusBadge({ s }: { s: Advisor['status'] }) {
  const m = { invited: ['Invited · not signed', 'bg-[#1a1800] border-[#3a3200] text-[#d0954a]'], active: ['Active', 'bg-[#0a2518] border-[#1e4030] text-[#5ce0a0]'], inactive: ['Inactive', 'bg-[#1a0e0e] border-[#3a1a1a] text-[#e05c5c]'] }[s];
  return <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${m[1]}`}>{m[0]}</span>;
}
function CopyBtn({ text, label }: { text: string; label: string }) {
  const [ok, setOk] = useState(false);
  return <button onClick={() => { navigator.clipboard?.writeText(text).then(() => { setOk(true); setTimeout(() => setOk(false), 1500); }); }} className={btnGhost} title={text}>{ok ? <Check size={13} /> : <Copy size={13} />} {label}</button>;
}

function AdvisorCard({ a, owners, open, onToggle, onChanged, onFlash, onAssignOwner }: { a: Advisor; owners: Owner[]; open: boolean; onToggle: () => void; onChanged: () => Promise<void>; onFlash: (m: string) => void; onAssignOwner: Props['onAssignOwner'] }) {
  const [busy, setBusy] = useState('');
  const [assignId, setAssignId] = useState('');
  const myClients = owners.filter(o => o.advisorId === a.id && !o.archived);
  const unassigned = owners.filter(o => !o.advisorId && !o.archived);

  async function run(key: string, fn: () => Promise<unknown>, msg?: string) {
    setBusy(key);
    try { await fn(); if (msg) onFlash(msg); await onChanged(); }
    catch (e) { alert(e instanceof Error ? e.message : 'Failed'); } finally { setBusy(''); }
  }

  return (
    <div className="bg-[#1a2335] border border-[#1e2d45] rounded-xl">
      <button onClick={onToggle} className="w-full text-left p-4 flex items-center gap-3">
        <div className="w-10 h-10 rounded-full bg-[#162035] border border-[#1e3a5a] flex items-center justify-center text-[#4a90d9] font-bold text-sm flex-shrink-0">{a.name.split(' ').map(s => s[0]).join('').slice(0, 2).toUpperCase()}</div>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-white">{a.name}</span><StatusBadge s={a.status} /><span className="text-[11px] text-[#3a5070]">{a.rate}%</span></div>
          <div className="text-xs text-[#3a5070] truncate">{a.email}{a.phone ? ` · ${a.phone}` : ''}{a.market ? ` · ${a.market}` : ''}</div>
        </div>
        <div className="hidden sm:grid grid-cols-4 gap-4 text-center text-xs">
          <div><div className="text-white font-bold">{a.leadCount}</div><div className="text-[#3a5070]">leads</div></div>
          <div><div className="text-white font-bold">{myClients.length}</div><div className="text-[#3a5070]">clients</div></div>
          <div><div className={`font-bold ${a.totals.payable > 0 ? 'text-[#d0954a]' : 'text-white'}`}>{money(a.totals.payable)}</div><div className="text-[#3a5070]">due</div></div>
          <div><div className="text-white font-bold">{money(a.totals.paid)}</div><div className="text-[#3a5070]">paid</div></div>
        </div>
        {open ? <ChevronUp size={16} className="text-[#3a5070]" /> : <ChevronDown size={16} className="text-[#3a5070]" />}
      </button>

      {open && (
        <div className="border-t border-[#1e2d45] p-4 space-y-5">
          {/* Onboarding / access */}
          <div className="flex flex-wrap gap-2 items-center">
            {a.status === 'invited' && <>
              <button disabled={!!busy} onClick={() => run('invite', () => post('send-invite', { advisorId: a.id }), `Invite emailed to ${a.email}.`)} className={btnPrimary}>{busy === 'invite' ? <Loader size={13} className="animate-spin" /> : <Send size={13} />} {a.invitedAt ? 'Resend invite' : 'Send invite'}</button>
              {a.inviteUrl && <CopyBtn text={a.inviteUrl} label="Copy invite link" />}
              <span className="text-xs text-[#3a5070]">{a.invitedAt ? `Invited ${fmtDate(a.invitedAt)} · waiting for signature` : 'Not invited yet'}</span>
              <button disabled={!!busy} onClick={() => { if (confirm(`Delete ${a.name}? They have not signed anything.`)) run('del', () => post('delete', { advisorId: a.id }), 'Advisor deleted.'); }} className={`${btnGhost} ml-auto text-[#e05c5c]`}><Trash2 size={13} /> Delete</button>
            </>}
            {a.status !== 'invited' && <>
              <span className="text-xs text-[#b8d4f0]">Agreement signed {fmtDate(a.agreementSignedAt)} (v{a.agreementVersion})</span>
              <a href={`/api/advisors?flow=agreement-pdf&advisorId=${encodeURIComponent(a.id)}`} target="_blank" rel="noreferrer" className={btnGhost}><FileText size={13} /> Signed PDF</a>
              {a.portalUrl && <CopyBtn text={a.portalUrl} label="Copy portal link" />}
              <button disabled={!!busy} onClick={() => run('link', () => post('send-invite', { advisorId: a.id }), 'Portal link emailed.')} className={btnGhost}><Link2 size={13} /> Email portal link</button>
              <button disabled={!!busy} onClick={() => { if (confirm('Rotate the portal link? The old link stops working and the new one is emailed.')) run('rotate', () => post('send-invite', { advisorId: a.id, resetPortal: true }), 'New portal link emailed.'); }} className={btnGhost}>Rotate link</button>
              {a.status === 'active'
                ? <button disabled={!!busy} onClick={() => { if (confirm(`Mark ${a.name} inactive? Their portal link stops working and no new commissions accrue (earned ones still pay out).`)) run('status', () => post('set-status', { advisorId: a.id, status: 'inactive' }), 'Advisor marked inactive.'); }} className={`${btnGhost} ml-auto text-[#e05c5c]`}><UserX size={13} /> Deactivate</button>
                : <button disabled={!!busy} onClick={() => run('status', () => post('set-status', { advisorId: a.id, status: 'active' }), 'Advisor reactivated.')} className={`${btnGhost} ml-auto text-[#5ce0a0]`}><UserCheck size={13} /> Reactivate</button>}
            </>}
          </div>
          {a.notes && <p className="text-xs text-[#b8d4f0] bg-[#0f1923] rounded-lg p-3 whitespace-pre-wrap">{a.notes}</p>}

          {/* Clients */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#3a5070] mb-2">Attributed clients ({myClients.length})</h3>
            <p className="text-[11px] text-[#3a5070] mb-2">Every property of an attributed client is commissionable (§6.8). Leads this advisor registers become attributed automatically when marked Won in the Pipeline.</p>
            <div className="space-y-1.5">
              {myClients.map(o => (
                <div key={o.id} className="flex items-center gap-3 bg-[#0f1923] rounded-lg px-3 py-2 text-sm">
                  <span className="text-white font-medium">{o.name}</span><span className="text-xs text-[#3a5070]">{o.properties.length} propert{o.properties.length === 1 ? 'y' : 'ies'} · since {fmtDate(o.advisorAttributedAt ?? o.createdAt)}</span>
                  <button disabled={!!busy} onClick={() => { if (confirm(`Remove ${o.name} from ${a.name}? Future months stop earning for them.`)) run('unassign', () => onAssignOwner(o.id, null)); }} className="ml-auto text-xs text-[#e05c5c] hover:underline">Remove</button>
                </div>
              ))}
              <div className="flex gap-2 items-center">
                <select value={assignId} onChange={e => setAssignId(e.target.value)} className={`${inputCls} !w-auto flex-1`}><option value="">Attribute an existing client…</option>{unassigned.map(o => <option key={o.id} value={o.id}>{o.name}{o.email ? ` (${o.email})` : ''}</option>)}</select>
                <button disabled={!assignId || !!busy} onClick={() => run('assign', async () => { await onAssignOwner(assignId, a.id); setAssignId(''); }, 'Client attributed.')} className={btnPrimary}>Attribute</button>
              </div>
            </div>
          </div>

          {/* Statements */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#3a5070] mb-2">Commission statements</h3>
            {a.statements.length === 0 ? <p className="text-xs text-[#3a5070]">None yet. Use "Build statements" above after the month ends.</p> : (
              <div className="space-y-3">{a.statements.map(s => <StatementCard key={s.id} s={s} busy={busy} run={run} />)}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function StatementCard({ s, busy, run }: { s: Statement; busy: string; run: (k: string, fn: () => Promise<unknown>, msg?: string) => Promise<void> }) {
  const [open, setOpen] = useState(s.totals.payable > 0 || s.totals.pending > 0);
  const payableKeys = s.lines.filter(l => l.status === 'payable').map(l => l.key);
  return (
    <div className="bg-[#0f1923] border border-[#1e2d45] rounded-lg">
      <button onClick={() => setOpen(!open)} className="w-full flex flex-wrap items-center gap-3 px-3 py-2.5 text-left">
        <span className="text-sm font-semibold text-white">{s.periodLabel}</span>
        <span className="text-xs text-[#3a5070]">gross {money(s.totals.gross)} · commission <span className="text-[#b8d4f0]">{money(s.totals.commission)}</span></span>
        <span className="ml-auto flex gap-2 text-[10px] font-bold">
          {s.totals.pending > 0 && <span className="px-2 py-0.5 rounded-full bg-[#1a1800] text-[#d0954a] border border-[#3a3200]">pending {money(s.totals.pending)}</span>}
          {s.totals.payable > 0 && <span className="px-2 py-0.5 rounded-full bg-[#0d1e35] text-[#4a90d9] border border-[#1e3a5a]">due {money(s.totals.payable)}</span>}
          {s.totals.paid > 0 && <span className="px-2 py-0.5 rounded-full bg-[#0a2518] text-[#5ce0a0] border border-[#1e4030]">paid {money(s.totals.paid)}</span>}
        </span>
        {open ? <ChevronUp size={14} className="text-[#3a5070]" /> : <ChevronDown size={14} className="text-[#3a5070]" />}
      </button>
      {open && (
        <div className="border-t border-[#1e2d45] p-3">
          <table className="w-full text-xs">
            <thead><tr className="text-[#3a5070] uppercase text-[10px]"><th className="text-left py-1 font-semibold">Client / property</th><th className="text-right py-1 px-2 font-semibold">Stays</th><th className="text-right py-1 px-2 font-semibold">Gross</th><th className="text-right py-1 px-2 font-semibold">Commission</th><th className="text-left py-1 pl-2 font-semibold">Client invoice</th><th className="text-left py-1 pl-2 font-semibold">Commission</th></tr></thead>
            <tbody>
              {s.lines.map(l => (
                <tr key={l.key} className="border-t border-[#1e2d45]">
                  <td className="py-2 pr-2"><div className="text-white font-medium">{l.ownerName}</div><div className="text-[#3a5070]">{l.address}</div></td>
                  <td className="text-right px-2 text-[#b8d4f0]">{l.reservations}</td>
                  <td className="text-right px-2 text-[#b8d4f0]">{money(l.gross)}</td>
                  <td className="text-right px-2 text-white font-semibold">{money(l.commission)}</td>
                  <td className="pl-2">
                    {l.commission <= 0 ? <span className="text-[#3a5070]">—</span> : l.invoicePaidAt
                      ? <span className="text-[#5ce0a0] inline-flex items-center gap-1">Paid {fmtDate(l.invoicePaidAt)} <button disabled={!!busy} title="Undo" onClick={() => run('inv', () => post('update-line', { statementId: s.id, key: l.key, invoicePaid: false }))} className="text-[#3a5070] hover:text-[#e05c5c]"><X size={11} /></button></span>
                      : <button disabled={!!busy} onClick={() => run('inv', () => post('update-line', { statementId: s.id, key: l.key, invoicePaid: true }), 'Invoice marked paid. Commission is now due within 10 days.')} className={btnGhost}>Mark invoice paid</button>}
                  </td>
                  <td className="pl-2">
                    {l.commission <= 0 ? <span className="text-[#3a5070]">—</span> : l.paidAt
                      ? <span className="text-[#5ce0a0]">Paid {fmtDate(l.paidAt)}{l.paidReference ? ` · ${l.paidReference}` : ''}</span>
                      : l.invoicePaidAt
                        ? <button disabled={!!busy} onClick={() => { const ref = prompt(`Pay ${money(l.commission)} to the advisor. Reference (Zelle / check #, optional):`); if (ref === null) return; run('pay', () => post('update-line', { statementId: s.id, key: l.key, paid: true, reference: ref }), 'Marked paid; advisor emailed.'); }} className={btnPrimary}>Mark paid{l.dueAt ? ` · by ${new Date(l.dueAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}</button>
                        : <span className="text-[#3a5070]">waiting on invoice</span>}
                  </td>
                </tr>
              ))}
              {s.lines.length === 0 && <tr><td colSpan={6} className="py-3 text-[#3a5070]">No completed stays that month.</td></tr>}
            </tbody>
          </table>
          <div className="flex flex-wrap gap-2 mt-3 items-center">
            {payableKeys.length > 1 && <button disabled={!!busy} onClick={() => { const ref = prompt(`Pay all ${payableKeys.length} due lines (${money(s.totals.payable)}). Reference (optional):`); if (ref === null) return; run('payall', () => post('update-line', { statementId: s.id, keys: payableKeys, paid: true, reference: ref }), 'All due lines marked paid; advisor emailed.'); }} className={btnPrimary}>Pay all due ({money(s.totals.payable)})</button>}
            <button disabled={!!busy} onClick={() => run('send', () => post('send-statement', { statementId: s.id }), 'Statement emailed to the advisor.')} className={btnGhost}><Send size={13} /> {s.sentAt ? `Resend statement (sent ${fmtDate(s.sentAt)})` : 'Email statement to advisor'}</button>
            <span className="text-[10px] text-[#3a5070] ml-auto">built {fmtDate(s.generatedAt)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function ModalShell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-[#1a2335] border border-[#1e2d45] rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#1e2d45]"><h3 className="font-bold text-white">{title}</h3><button onClick={onClose} className="text-[#3a5070] hover:text-white"><X size={18} /></button></div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
function F({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block"><span className="block text-xs font-semibold text-[#b8d4f0] mb-1">{label}</span>{children}</label>; }

function AddAdvisorModal({ onClose, onCreated }: { onClose: () => void; onCreated: (msg: string) => void }) {
  const [f, setF] = useState({ name: '', email: '', phone: '', market: '', address: '', notes: '', rate: 5, sendInvite: true });
  const [saving, setSaving] = useState(false); const [err, setErr] = useState('');
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(p => ({ ...p, [k]: v }));
  async function save() {
    setSaving(true); setErr('');
    try { const b = await post('upsert', f); onCreated(b.invited ? `Invite emailed to ${f.email}. They sign the agreement online and their portal unlocks.` : 'Advisor created. Send the invite when ready.'); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); } finally { setSaving(false); }
  }
  return (
    <ModalShell title="Invite a Property Advisor" onClose={onClose}>
      <div className="grid sm:grid-cols-2 gap-3">
        <F label="Full name *"><input className={inputCls} value={f.name} onChange={e => set('name', e.target.value)} /></F>
        <F label="Email *"><input className={inputCls} type="email" value={f.email} onChange={e => set('email', e.target.value)} /></F>
        <F label="Phone"><input className={inputCls} value={f.phone} onChange={e => set('phone', e.target.value)} /></F>
        <F label="Market / area"><input className={inputCls} value={f.market} onChange={e => set('market', e.target.value)} placeholder="Tampa Bay, Orlando…" /></F>
        <F label="Commission rate %"><input className={inputCls} type="number" min={0} max={50} step={0.5} value={f.rate} onChange={e => set('rate', Number(e.target.value))} /></F>
        <F label="Mailing address"><input className={inputCls} value={f.address} onChange={e => set('address', e.target.value)} /></F>
      </div>
      <div className="mt-3"><F label="Internal notes"><textarea className={`${inputCls} min-h-[70px]`} value={f.notes} onChange={e => set('notes', e.target.value)} /></F></div>
      <label className="flex items-center gap-2 mt-3 text-sm text-[#b8d4f0]"><input type="checkbox" checked={f.sendInvite} onChange={e => set('sendInvite', e.target.checked)} /> Email the invitation now (agreement link; portal unlocks when they sign)</label>
      {err && <p className="text-sm text-[#e05c5c] mt-3">{err}</p>}
      <div className="flex justify-end gap-2 mt-5"><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={save} disabled={saving || !f.name || !f.email} className={btnPrimary}>{saving ? <Loader size={13} className="animate-spin" /> : <Send size={13} />} {f.sendInvite ? 'Create & send invite' : 'Create'}</button></div>
    </ModalShell>
  );
}

function SettingsModal({ settings, onClose, onSaved }: { settings: ProgramSettings; onClose: () => void; onSaved: (s: ProgramSettings) => void }) {
  const [f, setF] = useState(settings); const [saving, setSaving] = useState(false); const [err, setErr] = useState('');
  async function save() { setSaving(true); setErr(''); try { const b = await post('settings', { settings: f }); onSaved(b.settings); } catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); } finally { setSaving(false); } }
  return (
    <ModalShell title="Advisor program settings" onClose={onClose}>
      <p className="text-xs text-[#3a5070] mb-3">Printed on every advisor agreement as the Company party.</p>
      <div className="space-y-3">
        <F label="Company legal entity name"><input className={inputCls} value={f.companyLegalName} onChange={e => setF({ ...f, companyLegalName: e.target.value })} placeholder="E&J Retreats LLC" /></F>
        <F label="Authorized representative"><input className={inputCls} value={f.authorizedRep} onChange={e => setF({ ...f, authorizedRep: e.target.value })} /></F>
        <F label="Title"><input className={inputCls} value={f.authorizedTitle} onChange={e => setF({ ...f, authorizedTitle: e.target.value })} placeholder="Owner / Managing Member" /></F>
      </div>
      {err && <p className="text-sm text-[#e05c5c] mt-3">{err}</p>}
      <div className="flex justify-end gap-2 mt-5"><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={save} disabled={saving} className={btnPrimary}>Save</button></div>
    </ModalShell>
  );
}
