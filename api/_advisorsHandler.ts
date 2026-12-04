// Property Advisor Partner Program API.
//
// Not its own Vercel function (the Hobby plan caps deployments at 12): the
// /api/advisors rewrite in vercel.json sends requests to /api/documents?svc=advisors,
// whose handler calls advisorsHandler() first thing. The URLs below are what the
// browser uses.
//
//   GET  /api/advisors?flow=onboard&token=…            invite page data (public, invite token)
//   POST /api/advisors { flow:'onboard', action:'sign', token, … }   sign the agreement → portal link
//   GET  /api/advisors?flow=portal&advisor=slug:id:token             everything the portal renders
//   POST /api/advisors { flow:'portal', action:…, advisor:'slug:id:token', … }
//        actions: lead-upsert | request-onboarding | outreach-add | profile-update
//   GET  /api/advisors?flow=agreement-pdf&advisor=…  (advisor)  |  &advisorId=… (admin)
//   GET  /api/advisors?flow=admin&action=list | statements | preview      (signed-in CRM user)
//   POST /api/advisors { flow:'admin', action:… }
//        actions: upsert | send-invite | set-status | delete | assign-client | exclude-property |
//                 generate-statements | update-line | send-statement | settings
//
// Public flows prove identity with the link token (same model as the cleaner
// portal); admin flows require the Clerk session token (api/_auth.ts).

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { requireAdmin, APP_URL, ADMIN_EMAIL, escapeHtml } from './_auth.js';
import {
  buildStatementLines, statementTotals, lineStatus, commissionDueDate, parsePortalRef, portalSlug,
  periodLabel, previousPeriod, propertyListingIds, isCompletedReservation, grossAccommodation, round2,
  type AdvisorReservation, type StatementLine, type Row,
} from './_advisors.js';
import {
  AGREEMENT_VERSION, AGREEMENT_PREAMBLE, AGREEMENT_SECTIONS, INITIAL_ITEMS, DEFAULT_COMMISSION_RATE,
  fillAgreementText, type AgreementFill,
} from './_advisorAgreement.js';

const FROM = 'E&J Retreats <signatures@ejretreats.com>';
const SETTINGS_KEY = 'advisor_program_settings';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _db: any = null;
function db() {
  if (_db) return _db;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY!;
  _db = createClient(process.env.VITE_SUPABASE_URL!, key, { auth: { autoRefreshToken: false, persistSession: false } });
  return _db;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _resend: any = null;
async function resend() {
  if (!_resend) { const { Resend } = await import('resend'); _resend = new Resend(process.env.RESEND_API_KEY); }
  return _resend;
}
const nowIso = () => new Date().toISOString();
const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const money = (n: number) => '$' + Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

interface ProgramSettings { companyLegalName: string; authorizedRep: string; authorizedTitle: string }
async function getSettings(): Promise<ProgramSettings> {
  const { data } = await db().from('app_cache').select('value').eq('key', SETTINGS_KEY).maybeSingle();
  const v = (data?.value ?? {}) as Partial<ProgramSettings>;
  return { companyLegalName: v.companyLegalName ?? 'E&J Retreats', authorizedRep: v.authorizedRep ?? 'Ethan', authorizedTitle: v.authorizedTitle ?? 'Owner' };
}

export function onboardUrl(token: string) { return `${APP_URL}/?advisor-onboard=${token}`; }
export function portalUrl(advisor: Row) { return `${APP_URL}/?advisor=${portalSlug(advisor.name)}:${advisor.id}:${advisor.portal_token}`; }

function publicAdvisor(a: Row) {
  return {
    id: a.id, name: a.name, email: a.email, phone: a.phone ?? '', address: a.address ?? '', market: a.market ?? '',
    status: a.status, rate: Number(a.commission_rate ?? DEFAULT_COMMISSION_RATE),
    agreementSignedAt: a.agreement_signed_at ?? null, agreementVersion: a.agreement?.version ?? null,
    createdAt: a.created_at, endedAt: a.ended_at ?? null,
  };
}

/** Load the advisor for a portal link; null (and a 403 written) when the token does not match. */
async function advisorFromPortalRef(combined: string, res: VercelResponse): Promise<Row | null> {
  const { advisorId, token } = parsePortalRef(combined);
  if (!advisorId || !token) { res.status(403).json({ error: 'This portal link is not valid.' }); return null; }
  const { data } = await db().from('advisors').select('*').eq('id', advisorId).maybeSingle();
  if (!data || !data.portal_token || data.portal_token !== token) {
    res.status(403).json({ error: 'This portal link is no longer valid. Please ask E&J Retreats for a new link.' });
    return null;
  }
  if (data.status === 'inactive') { res.status(403).json({ error: 'This advisor account is no longer active. Contact E&J Retreats if you think this is a mistake.' }); return null; }
  return data;
}

// ── Reservations (the CRM's PMS sync caches them in app_cache) ───────────────
async function loadReservations(): Promise<AdvisorReservation[]> {
  const { data } = await db().from('app_cache').select('key, value').in('key', ['ej_uplisting_reservations', 'ej_hostaway_reservations']);
  const out: AdvisorReservation[] = [];
  for (const row of data ?? []) if (Array.isArray(row.value)) out.push(...(row.value as AdvisorReservation[]));
  return out;
}

async function loadAdvisorBook(advisorId: string) {
  const { data: owners } = await db().from('owners').select('id, name, email, phone, created_at, archived, advisor_id, advisor_attributed_at').eq('advisor_id', advisorId);
  const ownerIds = (owners ?? []).map((o: Row) => o.id);
  const { data: properties } = ownerIds.length
    ? await db().from('properties').select('id, owner_id, address, city, state, status, joined_at, linked_listing_ids, advisor_excluded, monthly_revenue').in('owner_id', ownerIds)
    : { data: [] };
  return { owners: (owners ?? []) as Row[], properties: (properties ?? []) as Row[] };
}

function mapLead(r: Row) {
  return {
    id: r.id, name: r.name, email: r.email ?? '', phone: r.phone ?? '', propertyAddress: r.property_address ?? '',
    propertyType: r.property_type ?? '', bedrooms: r.bedrooms ?? 0, estimatedRevenue: Number(r.estimated_revenue ?? 0),
    stage: r.stage, notes: r.notes ?? '', source: r.source, scheduledCallAt: r.scheduled_call_at ?? null,
    onboardingRequestedAt: r.onboarding_requested_at ?? null, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
function mapOutreach(r: Row) {
  return { id: r.id, leadId: r.lead_id ?? null, ownerId: r.owner_id ?? null, contactName: r.contact_name ?? '', contactType: r.contact_type ?? 'lead', type: r.type ?? 'other', subject: r.subject ?? '', notes: r.notes ?? '', date: r.date, outcome: r.outcome ?? 'neutral', followUpDate: r.follow_up_date ?? null };
}
function mapStatement(s: Row) {
  const lines = (s.lines ?? []) as StatementLine[];
  return { id: s.id, period: s.period, periodLabel: periodLabel(s.period), rate: Number(s.commission_rate), lines: lines.map(l => ({ ...l, status: lineStatus(l), dueAt: l.invoicePaidAt && !l.paidAt ? commissionDueDate(l.invoicePaidAt) : null })), totals: statementTotals(lines), generatedAt: s.generated_at, sentAt: s.sent_at ?? null, note: s.note ?? null };
}

// ── Onboarding (invite link → sign → portal) ─────────────────────────────────

async function onboardGet(token: string, res: VercelResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  const { data: a } = await db().from('advisors').select('*').eq('onboard_token', token).maybeSingle();
  if (!a) {
    // Already signed? The invite token is cleared on signing, so say so instead of "invalid".
    return res.status(404).json({ error: 'This invite link is not valid or has already been used. If you already signed, use the portal link from your welcome email.' });
  }
  const settings = await getSettings();
  return res.status(200).json({ advisor: publicAdvisor(a), settings: { companyLegalName: settings.companyLegalName }, agreementVersion: AGREEMENT_VERSION });
}

const SignSchema = z.object({
  token: z.string().min(8),
  legalName: z.string().trim().min(2).max(120),
  address: z.string().trim().min(4).max(240),
  phone: z.string().trim().min(7).max(40),
  email: z.string().trim().email().max(160),
  initials: z.string().trim().min(1).max(6),
  initialedItems: z.array(z.string()).min(INITIAL_ITEMS.length),
  signatureDataUrl: z.string().startsWith('data:image/png;base64,').max(400_000),
  agreed: z.literal(true),
});

async function onboardSign(body: Row, req: VercelRequest, res: VercelResponse) {
  const parsed = SignSchema.safeParse(body);
  if (!parsed.success) return res.status(400).json({ error: 'Please complete every field, initial each provision and sign.', issues: parsed.error.issues.map(i => i.path.join('.')) });
  const d = parsed.data;
  const missing = INITIAL_ITEMS.filter(i => !d.initialedItems.includes(i.id));
  if (missing.length) return res.status(400).json({ error: `Please initial: ${missing.map(m => m.label).join(', ')}` });

  const { data: a } = await db().from('advisors').select('*').eq('onboard_token', d.token).maybeSingle();
  if (!a) return res.status(404).json({ error: 'This invite link is not valid or has already been used.' });

  const settings = await getSettings();
  const signedAt = nowIso();
  const ipHeader = req.headers['x-forwarded-for'];
  const ip = (Array.isArray(ipHeader) ? ipHeader[0] : ipHeader ?? '').split(',')[0].trim();
  const agreement = {
    version: AGREEMENT_VERSION, signedAt, legalName: d.legalName, address: d.address, phone: d.phone, email: d.email,
    initials: d.initials.toUpperCase(), initialedItems: INITIAL_ITEMS.map(i => i.id), signatureDataUrl: d.signatureDataUrl,
    rate: Number(a.commission_rate ?? DEFAULT_COMMISSION_RATE), companyLegalName: settings.companyLegalName,
    ip: ip || null, userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
  };
  const portalToken = randomUUID();
  // Atomic on the invite token: a double submit cannot sign twice or mint two portal tokens.
  const { data: updated } = await db().from('advisors').update({
    name: d.legalName, email: d.email, phone: d.phone, address: d.address,
    agreement, agreement_signed_at: signedAt, status: 'active', portal_token: portalToken, onboard_token: null, updated_at: signedAt,
  }).eq('id', a.id).eq('onboard_token', d.token).select('*');
  const advisor = updated?.[0];
  if (!advisor) return res.status(409).json({ error: 'This agreement was just signed. Check your email for the portal link.' });

  const url = portalUrl(advisor);
  const r = await resend();
  await r.emails.send({
    from: FROM, to: advisor.email, subject: `Welcome to the E&J Retreats Advisor Program, ${escapeHtml(advisor.name.split(' ')[0])}`,
    html: welcomeEmailHtml(advisor, url),
  }).catch((e: unknown) => console.error('[advisors] welcome email failed', e));
  await r.emails.send({
    from: FROM, to: ADMIN_EMAIL, subject: `✍️ Advisor agreement signed: ${escapeHtml(advisor.name)}`,
    html: `<div style="font-family:sans-serif;max-width:560px;padding:20px">
      <h2 style="color:#1e3a5a;margin:0 0 8px">${escapeHtml(advisor.name)} signed the Advisor Agreement</h2>
      <p style="color:#334155">${escapeHtml(advisor.email)} · ${escapeHtml(advisor.phone ?? '')}<br>${escapeHtml(advisor.address ?? '')}</p>
      <p style="color:#334155">Commission rate: ${agreement.rate}% · Agreement v${AGREEMENT_VERSION} · Initials ${escapeHtml(agreement.initials)}</p>
      <p><img src="${d.signatureDataUrl}" alt="Signature" style="max-width:240px;border:1px solid #e2e8f0;border-radius:8px;background:white;padding:8px"></p>
      <p style="color:#64748b;font-size:13px">Their portal is live. Open the CRM → Advisors to assign clients and leads.</p>
    </div>`,
  }).catch(() => {});

  return res.status(200).json({ ok: true, portalUrl: url, advisor: publicAdvisor(advisor) });
}

function welcomeEmailHtml(advisor: Row, url: string): string {
  const first = escapeHtml(String(advisor.name).split(' ')[0]);
  return `<div style="font-family:sans-serif;max-width:640px;margin:0 auto;padding:24px;background:#f8fafc">
    <div style="background:white;border-radius:12px;padding:28px;border:1px solid #e2e8f0">
      <h2 style="color:#1e3a5a;margin:0 0 4px;font-size:22px">Welcome aboard, ${first}!</h2>
      <p style="color:#64748b;font-size:13px;margin:0 0 20px">Agreement signed ✅ · Advisor Portal unlocked ✅</p>
      <p style="color:#334155;margin:0 0 16px">Your Advisor Portal is where you register leads, track your pipeline, see the clients you brought in and follow your commission statements month by month.</p>
      <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:20px;margin:0 0 24px;text-align:center">
        <p style="margin:0 0 6px;font-size:13px;color:#1e40af;font-weight:700;letter-spacing:0.05em">YOUR ADVISOR PORTAL</p>
        <a href="${url}" style="display:inline-block;background:#1e3a5a;color:white;padding:14px 32px;border-radius:10px;text-decoration:none;font-weight:700;font-size:16px;margin:8px 0">Open my portal</a>
        <p style="margin:10px 0 0;font-size:11px;color:#64748b;word-break:break-all">${url}</p>
      </div>
      <p style="color:#334155;font-size:14px;margin:0 0 8px"><strong>This link is your login.</strong> Keep it private and save it to your phone's home screen (Share → Add to Home Screen on iPhone, ⋮ → Add to Home screen on Android).</p>
      <p style="color:#334155;font-size:14px;margin:0 0 8px"><strong>First steps</strong></p>
      <ol style="color:#334155;font-size:14px;line-height:1.8;margin:0 0 16px;padding-left:20px">
        <li>Register every owner you talk to under <strong>Pipeline → Add lead</strong>. That is what ties the client to you (Section 7 of your agreement).</li>
        <li>Log calls and meetings so we can support you.</li>
        <li>When an owner is ready, hit <strong>Ready to onboard</strong> and we take it from there.</li>
      </ol>
      <p style="color:#64748b;font-size:13px;margin:0">Questions? Reply to this email. — Ethan &amp; Jess, E&amp;J Retreats</p>
    </div>
  </div>`;
}

// ── Advisor portal ───────────────────────────────────────────────────────────

async function portalGet(combined: string, res: VercelResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  const advisor = await advisorFromPortalRef(combined, res);
  if (!advisor) return;
  const today = todayStr();
  const period = today.slice(0, 7);
  const lastPeriod = previousPeriod(new Date(`${today}T12:00:00Z`));

  const [{ data: leadRows }, { data: outreachRows }, { data: stmtRows }, book, reservations, settings] = await Promise.all([
    db().from('leads').select('*').eq('advisor_id', advisor.id).order('updated_at', { ascending: false }),
    db().from('outreach_entries').select('*').eq('advisor_id', advisor.id).order('date', { ascending: false }).limit(300),
    db().from('advisor_commission_statements').select('*').eq('advisor_id', advisor.id).order('period', { ascending: false }),
    loadAdvisorBook(advisor.id),
    loadReservations(),
    getSettings(),
  ]);
  const rate = Number(advisor.commission_rate ?? DEFAULT_COMMISSION_RATE);
  const statements: ReturnType<typeof mapStatement>[] = (stmtRows ?? []).map(mapStatement);
  const statementPeriods = new Set(statements.map(s => s.period));

  // Live estimates: this month so far, and last month if its statement is not out yet.
  const live = [period, ...(statementPeriods.has(lastPeriod) ? [] : [lastPeriod])].map(p => {
    const lines = buildStatementLines({ owners: book.owners, properties: book.properties, reservations, period: p, rate, asOf: today });
    return { period: p, periodLabel: periodLabel(p), lines, totals: statementTotals(lines), estimate: true };
  });

  // Per-property revenue snapshot for the Clients tab (completed stays only).
  const ytdStart = `${today.slice(0, 4)}-01-01`;
  const d30 = new Date(`${today}T12:00:00Z`); d30.setUTCDate(d30.getUTCDate() - 30);
  const last30 = d30.toISOString().slice(0, 10);
  const seen = new Set<string>();
  const clients = book.owners.filter(o => !o.archived).map(o => ({
    id: o.id, name: o.name, email: o.email ?? '', phone: o.phone ?? '', attributedAt: o.advisor_attributed_at ?? o.created_at,
    properties: book.properties.filter(p => p.owner_id === o.id).map(p => {
      const ids = propertyListingIds(p).filter(id => !seen.has(id)); ids.forEach(id => seen.add(id));
      const res = reservations.filter(r => ids.includes(String(r.listing_id)) && isCompletedReservation(r, today));
      const sum = (from: string) => round2(res.filter(r => r.check_out.slice(0, 10) >= from).reduce((s, r) => s + grossAccommodation(r), 0));
      const upcoming = reservations.filter(r => ids.includes(String(r.listing_id)) && !isCompletedReservation(r, today) && r.check_in.slice(0, 10) >= today && !/cancel/i.test(r.status)).sort((a, b) => a.check_in.localeCompare(b.check_in));
      return {
        id: p.id, address: [p.address, p.city, p.state].filter(Boolean).join(', '), status: p.status ?? 'active', joinedAt: p.joined_at ?? null,
        excluded: !!p.advisor_excluded, hasListing: ids.length > 0,
        ytdGross: sum(ytdStart), last30Gross: sum(last30), completedStays: res.length, nextCheckIn: upcoming[0]?.check_in?.slice(0, 10) ?? null,
      };
    }),
  }));

  const paidTotal = round2(statements.reduce((s, st) => s + st.totals.paid, 0));
  const payableTotal = round2(statements.reduce((s, st) => s + st.totals.payable, 0));
  const pendingTotal = round2(statements.reduce((s, st) => s + st.totals.pending, 0));
  const ytdCommission = round2(statements.filter(s => s.period.startsWith(today.slice(0, 4))).reduce((s, st) => s + st.totals.commission, 0));

  return res.status(200).json({
    advisor: publicAdvisor(advisor), settings: { companyLegalName: settings.companyLegalName },
    leads: (leadRows ?? []).map(mapLead), outreach: (outreachRows ?? []).map(mapOutreach), clients,
    statements, live, earnings: { ytdCommission, paidTotal, payableTotal, pendingTotal, rate },
    serverTime: nowIso(), today,
  });
}

const LeadSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(160).or(z.literal('')),
  phone: z.string().trim().max(40),
  propertyAddress: z.string().trim().max(240),
  propertyType: z.string().trim().max(60),
  bedrooms: z.coerce.number().int().min(0).max(50),
  estimatedRevenue: z.coerce.number().min(0).max(10_000_000),
  stage: z.enum(['new', 'contacted', 'cold']),
  notes: z.string().trim().max(5000),
  scheduledCallAt: z.string().nullable().optional(),
});

async function portalLeadUpsert(body: Row, res: VercelResponse) {
  const advisor = await advisorFromPortalRef(body.advisor, res); if (!advisor) return;
  const parsed = LeadSchema.safeParse(body.lead ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Please check the lead details.', issues: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`) });
  const l = parsed.data;
  const now = nowIso();
  if (l.id) {
    const { data: existing } = await db().from('leads').select('id, advisor_id, stage').eq('id', l.id).maybeSingle();
    if (!existing || existing.advisor_id !== advisor.id) return res.status(404).json({ error: 'Lead not found.' });
    // Won is the company's call (attribution); the advisor cannot move a won lead back.
    const stage = existing.stage === 'won' ? 'won' : l.stage;
    const { data } = await db().from('leads').update({
      name: l.name, email: l.email, phone: l.phone, property_address: l.propertyAddress, property_type: l.propertyType,
      bedrooms: l.bedrooms, estimated_revenue: l.estimatedRevenue, stage, notes: l.notes, scheduled_call_at: l.scheduledCallAt ?? null, updated_at: now,
    }).eq('id', l.id).eq('advisor_id', advisor.id).select('*');
    return res.status(200).json({ ok: true, lead: mapLead(data[0]) });
  }
  // Duplicate guard: the same email or phone already registered (by anyone) is not a new attribution.
  const dupFilters: string[] = [];
  if (l.email) dupFilters.push(`email.ilike.${l.email}`);
  const digits = l.phone.replace(/\D/g, '');
  if (digits.length >= 10) dupFilters.push(`phone.ilike.%${digits.slice(-10)}%`);
  if (dupFilters.length) {
    const { data: dups } = await db().from('leads').select('id, advisor_id, name').or(dupFilters.join(',')).limit(5);
    const other = (dups ?? []).find((d: Row) => d.advisor_id !== advisor.id);
    if (other) return res.status(409).json({ error: 'This owner is already registered with E&J Retreats, so they cannot be attributed to you. Contact us if you think that is wrong.' });
    const mine = (dups ?? []).find((d: Row) => d.advisor_id === advisor.id);
    if (mine) return res.status(409).json({ error: `You already registered ${mine.name}. Open that lead instead.` });
  }
  const id = `lead_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const { error } = await db().from('leads').insert({
    id, name: l.name, email: l.email, phone: l.phone, property_address: l.propertyAddress, property_type: l.propertyType,
    bedrooms: l.bedrooms, estimated_revenue: l.estimatedRevenue, stage: l.stage, notes: l.notes, source: 'advisor',
    scheduled_call_at: l.scheduledCallAt ?? null, advisor_id: advisor.id, created_at: now, updated_at: now,
  });
  if (error) return res.status(500).json({ error: 'Could not save the lead. Please try again.' });
  const { data } = await db().from('leads').select('*').eq('id', id).maybeSingle();
  (await resend()).emails.send({
    from: FROM, to: ADMIN_EMAIL, subject: `🧭 Advisor lead registered: ${escapeHtml(l.name)} (${escapeHtml(advisor.name)})`,
    html: `<div style="font-family:sans-serif;max-width:560px;padding:20px"><h2 style="color:#1e3a5a;margin:0 0 8px">${escapeHtml(advisor.name)} registered a new lead</h2>
      <p style="color:#334155;line-height:1.7"><strong>${escapeHtml(l.name)}</strong><br>${escapeHtml(l.email || '—')} · ${escapeHtml(l.phone || '—')}<br>${escapeHtml(l.propertyAddress || 'No address yet')}${l.propertyType ? ` · ${escapeHtml(l.propertyType)}` : ''}${l.bedrooms ? ` · ${l.bedrooms} bd` : ''}</p>
      ${l.notes ? `<p style="color:#475569;white-space:pre-wrap">${escapeHtml(l.notes)}</p>` : ''}
      <p style="color:#64748b;font-size:13px">It is in the Pipeline tagged with the advisor. Section 7: registration establishes attribution.</p></div>`,
  }).catch(() => {});
  return res.status(200).json({ ok: true, lead: mapLead(data) });
}

async function portalRequestOnboarding(body: Row, res: VercelResponse) {
  const advisor = await advisorFromPortalRef(body.advisor, res); if (!advisor) return;
  const leadId = String(body.leadId ?? '');
  const { data: lead } = await db().from('leads').select('*').eq('id', leadId).eq('advisor_id', advisor.id).maybeSingle();
  if (!lead) return res.status(404).json({ error: 'Lead not found.' });
  const now = nowIso();
  await db().from('leads').update({ onboarding_requested_at: now, updated_at: now }).eq('id', leadId);
  const note = String(body.note ?? '').trim().slice(0, 2000);
  await (await resend()).emails.send({
    from: FROM, to: ADMIN_EMAIL, subject: `🚀 Ready to onboard: ${escapeHtml(lead.name)} (via ${escapeHtml(advisor.name)})`,
    html: `<div style="font-family:sans-serif;max-width:560px;padding:20px"><h2 style="color:#1e3a5a;margin:0 0 8px">${escapeHtml(advisor.name)} says ${escapeHtml(lead.name)} is ready to sign</h2>
      <p style="color:#334155;line-height:1.7">${escapeHtml(lead.email || '—')} · ${escapeHtml(lead.phone || '—')}<br>${escapeHtml(lead.property_address || 'No address')}${lead.property_type ? ` · ${escapeHtml(lead.property_type)}` : ''}</p>
      ${note ? `<p style="color:#475569;white-space:pre-wrap"><strong>Advisor note:</strong> ${escapeHtml(note)}</p>` : ''}
      <p style="color:#64748b;font-size:13px">Next: send the management agreement, then mark the lead Won so the client is attributed to ${escapeHtml(advisor.name)}.</p></div>`,
  }).catch(() => {});
  if (note) {
    await db().from('outreach_entries').insert({ id: `out_${Date.now()}_${randomUUID().slice(0, 6)}`, lead_id: leadId, contact_name: lead.name, contact_type: 'lead', type: 'other', subject: 'Ready to onboard', notes: note, date: now, outcome: 'positive', advisor_id: advisor.id });
  }
  const { data: updated } = await db().from('leads').select('*').eq('id', leadId).maybeSingle();
  return res.status(200).json({ ok: true, lead: mapLead(updated) });
}

const OutreachSchema = z.object({
  leadId: z.string().optional().nullable(),
  ownerId: z.string().optional().nullable(),
  type: z.enum(['call', 'email', 'text', 'meeting', 'other']),
  subject: z.string().trim().max(160),
  notes: z.string().trim().max(4000),
  outcome: z.enum(['positive', 'neutral', 'negative', 'no_response']),
  date: z.string().optional(),
  followUpDate: z.string().nullable().optional(),
});

async function portalOutreachAdd(body: Row, res: VercelResponse) {
  const advisor = await advisorFromPortalRef(body.advisor, res); if (!advisor) return;
  const parsed = OutreachSchema.safeParse(body.entry ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Please check the activity details.' });
  const e = parsed.data;
  let contactName = '';
  if (e.leadId) {
    const { data: lead } = await db().from('leads').select('id, name').eq('id', e.leadId).eq('advisor_id', advisor.id).maybeSingle();
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });
    contactName = lead.name;
  } else if (e.ownerId) {
    const { data: owner } = await db().from('owners').select('id, name').eq('id', e.ownerId).eq('advisor_id', advisor.id).maybeSingle();
    if (!owner) return res.status(404).json({ error: 'Client not found.' });
    contactName = owner.name;
  } else return res.status(400).json({ error: 'Pick a lead or client.' });
  const row = {
    id: `out_${Date.now()}_${randomUUID().slice(0, 6)}`, lead_id: e.leadId ?? null, owner_id: e.ownerId ?? null, contact_name: contactName,
    contact_type: e.leadId ? 'lead' : 'owner', type: e.type, subject: e.subject, notes: e.notes, date: e.date ?? nowIso(), outcome: e.outcome,
    follow_up_date: e.followUpDate ?? null, advisor_id: advisor.id,
  };
  const { error } = await db().from('outreach_entries').insert(row);
  if (error) return res.status(500).json({ error: 'Could not save the activity.' });
  if (e.leadId) await db().from('leads').update({ updated_at: nowIso(), ...(e.followUpDate ? { scheduled_call_at: e.followUpDate } : {}) }).eq('id', e.leadId);
  return res.status(200).json({ ok: true, entry: mapOutreach(row) });
}

async function portalProfileUpdate(body: Row, res: VercelResponse) {
  const advisor = await advisorFromPortalRef(body.advisor, res); if (!advisor) return;
  const schema = z.object({ phone: z.string().trim().max(40).optional(), address: z.string().trim().max(240).optional(), market: z.string().trim().max(120).optional() });
  const parsed = schema.safeParse(body.profile ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid profile.' });
  const patch: Row = { updated_at: nowIso() };
  if (parsed.data.phone !== undefined) patch.phone = parsed.data.phone;
  if (parsed.data.address !== undefined) patch.address = parsed.data.address;
  if (parsed.data.market !== undefined) patch.market = parsed.data.market;
  const { data } = await db().from('advisors').update(patch).eq('id', advisor.id).select('*');
  return res.status(200).json({ ok: true, advisor: publicAdvisor(data[0]) });
}

// ── Agreement PDF ────────────────────────────────────────────────────────────

async function agreementPdf(advisor: Row, res: VercelResponse) {
  const ag = advisor.agreement as Row | null;
  if (!ag) return res.status(404).json({ error: 'No signed agreement on file.' });
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 612, H = 792, L = 56, R = 56, TOP = 56, BOT = 60;
  let page = pdf.addPage([W, H]);
  let y = H - TOP;
  const navy = rgb(0.12, 0.23, 0.35), ink = rgb(0.12, 0.12, 0.14), grey = rgb(0.42, 0.45, 0.5);
  const newPage = () => { page = pdf.addPage([W, H]); y = H - TOP; };
  const ensure = (need: number) => { if (y - need < BOT) newPage(); };
  const wrap = (text: string, size: number, f = font, width = W - L - R) => {
    const words = text.split(/\s+/); const lines: string[] = []; let cur = '';
    for (const w of words) { const t = cur ? `${cur} ${w}` : w; if (f.widthOfTextAtSize(t, size) > width && cur) { lines.push(cur); cur = w; } else cur = t; }
    if (cur) lines.push(cur); return lines;
  };
  const para = (text: string, opts: { size?: number; f?: typeof font; color?: typeof ink; indent?: number; gap?: number } = {}) => {
    const size = opts.size ?? 9.5, f = opts.f ?? font, indent = opts.indent ?? 0, lh = size * 1.42;
    const lines = wrap(text, size, f, W - L - R - indent);
    for (const ln of lines) { ensure(lh); page.drawText(ln, { x: L + indent, y, size, font: f, color: opts.color ?? ink }); y -= lh; }
    y -= opts.gap ?? 5;
  };
  const fill: AgreementFill = { companyLegalName: ag.companyLegalName ?? 'E&J Retreats', advisorName: ag.legalName, advisorAddress: ag.address, advisorEmail: ag.email, advisorPhone: ag.phone, effectiveDate: fmtDate(ag.signedAt), rate: ag.rate ?? DEFAULT_COMMISSION_RATE };

  page.drawText('E&J RETREATS', { x: L, y, size: 18, font: bold, color: navy }); y -= 20;
  page.drawText('INDEPENDENT VACATION RENTAL PROPERTY ADVISOR AGREEMENT', { x: L, y, size: 10.5, font: bold, color: ink }); y -= 14;
  page.drawText('Including Compensation, Confidentiality, Non-Disclosure, Non-Competition, Non-Solicitation and Non-Circumvention Provisions', { x: L, y, size: 8, font, color: grey }); y -= 8;
  page.drawLine({ start: { x: L, y }, end: { x: W - R, y }, thickness: 1, color: navy }); y -= 18;
  for (const p of AGREEMENT_PREAMBLE) para(fillAgreementText(p, fill));
  y -= 6;
  for (const s of AGREEMENT_SECTIONS) {
    ensure(40);
    para(s.title.toUpperCase(), { f: bold, size: 10, color: navy, gap: 4 });
    for (const b of s.body) {
      const text = fillAgreementText(b, fill);
      if (/^\d+\.\d+ /.test(text)) para(text, { f: bold, size: 9.5, gap: 3 });
      else if (text.startsWith('- ')) para(text.slice(2), { indent: 16, gap: 2 });
      else para(text);
    }
    y -= 6;
  }
  // Initials
  ensure(60);
  para('ADVISOR INITIALS — MATERIAL PROVISIONS', { f: bold, size: 10, color: navy });
  for (const item of INITIAL_ITEMS) para(`${item.label}:  ${ag.initials}`, { indent: 8, gap: 2 });
  y -= 10;
  // Signatures
  ensure(200);
  para('SIGNATURES', { f: bold, size: 10, color: navy });
  para(`E&J RETREATS — Legal Entity Name: ${fill.companyLegalName}`, { f: bold, gap: 2 });
  para(`Authorized Representative: ${ag.authorizedRep ?? ''}    Title: ${ag.authorizedTitle ?? ''}`, { gap: 2 });
  para(`Date: ${fmtDate(ag.signedAt)}`, { gap: 10 });
  para('INDEPENDENT VACATION RENTAL PROPERTY ADVISOR', { f: bold, gap: 2 });
  para(`Full Legal Name: ${ag.legalName}`, { gap: 2 });
  if (typeof ag.signatureDataUrl === 'string' && ag.signatureDataUrl.startsWith('data:image/png;base64,')) {
    try {
      const img = await pdf.embedPng(Buffer.from(ag.signatureDataUrl.split(',')[1], 'base64'));
      const scale = Math.min(200 / img.width, 70 / img.height);
      ensure(img.height * scale + 20);
      page.drawText('Signature:', { x: L, y, size: 9.5, font, color: ink });
      page.drawImage(img, { x: L + 60, y: y - img.height * scale + 8, width: img.width * scale, height: img.height * scale });
      y -= img.height * scale + 12;
    } catch { para('Signature: (image on file)'); }
  }
  para(`Date: ${new Date(ag.signedAt).toLocaleString('en-US', { timeZone: 'America/New_York' })} ET`, { gap: 2 });
  para(`Signed electronically · Agreement version ${ag.version}${ag.ip ? ` · IP ${ag.ip}` : ''}`, { size: 8, color: grey });

  const bytes = await pdf.save();
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="advisor-agreement-${portalSlug(ag.legalName)}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  return res.status(200).send(Buffer.from(bytes));
}

// ── Admin ────────────────────────────────────────────────────────────────────

async function adminList(res: VercelResponse) {
  const [{ data: advisors }, { data: leadRows }, { data: ownerRows }, { data: stmts }, settings] = await Promise.all([
    db().from('advisors').select('*').order('created_at', { ascending: false }),
    db().from('leads').select('id, advisor_id, stage').not('advisor_id', 'is', null),
    db().from('owners').select('id, advisor_id, archived').not('advisor_id', 'is', null),
    db().from('advisor_commission_statements').select('*').order('period', { ascending: false }),
    getSettings(),
  ]);
  const list = (advisors ?? []).map((a: Row) => {
    const leads = (leadRows ?? []).filter((l: Row) => l.advisor_id === a.id);
    const clients = (ownerRows ?? []).filter((o: Row) => o.advisor_id === a.id && !o.archived);
    const mine: ReturnType<typeof mapStatement>[] = (stmts ?? []).filter((s: Row) => s.advisor_id === a.id).map(mapStatement);
    const sum = (k: 'commission' | 'paid' | 'payable' | 'pending') => round2(mine.reduce((s, st) => s + st.totals[k], 0));
    return {
      ...publicAdvisor(a), notes: a.notes ?? '', hasInvite: !!a.onboard_token, inviteUrl: a.onboard_token ? onboardUrl(a.onboard_token) : null,
      portalUrl: a.portal_token ? portalUrl(a) : null, invitedAt: a.invited_at ?? null,
      leadCount: leads.length, wonCount: leads.filter((l: Row) => l.stage === 'won').length, clientCount: clients.length,
      totals: { commission: sum('commission'), paid: sum('paid'), payable: sum('payable'), pending: sum('pending') },
      statements: mine,
    };
  });
  return res.status(200).json({ advisors: list, settings, agreementVersion: AGREEMENT_VERSION });
}

const UpsertSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().max(40).optional().default(''),
  market: z.string().trim().max(120).optional().default(''),
  address: z.string().trim().max(240).optional().default(''),
  notes: z.string().trim().max(4000).optional().default(''),
  rate: z.coerce.number().min(0).max(50).optional(),
  sendInvite: z.boolean().optional(),
});

async function adminUpsert(body: Row, res: VercelResponse) {
  const parsed = UpsertSchema.safeParse(body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ') });
  const d = parsed.data;
  const now = nowIso();
  if (d.id) {
    const { data: existing } = await db().from('advisors').select('*').eq('id', d.id).maybeSingle();
    if (!existing) return res.status(404).json({ error: 'Advisor not found.' });
    const patch: Row = { name: d.name, email: d.email, phone: d.phone, market: d.market, address: d.address, notes: d.notes, updated_at: now };
    // The rate on a signed agreement is contractual (Section 23): only change it before signing.
    if (d.rate !== undefined && !existing.agreement_signed_at) patch.commission_rate = d.rate;
    const { data } = await db().from('advisors').update(patch).eq('id', d.id).select('*');
    return res.status(200).json({ ok: true, advisor: publicAdvisor(data[0]) });
  }
  const { data: dup } = await db().from('advisors').select('id').ilike('email', d.email).maybeSingle();
  if (dup) return res.status(409).json({ error: 'An advisor with that email already exists.' });
  const id = `adv_${Date.now()}_${randomUUID().slice(0, 6)}`;
  const token = randomUUID();
  const { error } = await db().from('advisors').insert({
    id, name: d.name, email: d.email, phone: d.phone, market: d.market, address: d.address, notes: d.notes,
    status: 'invited', commission_rate: d.rate ?? DEFAULT_COMMISSION_RATE, onboard_token: token, created_at: now, updated_at: now,
  });
  if (error) return res.status(500).json({ error: `Could not create advisor: ${error.message}. Has supabase-advisor-program-migration.sql been run?` });
  let invited = false;
  if (d.sendInvite !== false) { await sendInviteEmail({ id, name: d.name, email: d.email, commission_rate: d.rate ?? DEFAULT_COMMISSION_RATE, onboard_token: token }); invited = true; }
  return res.status(200).json({ ok: true, id, inviteUrl: onboardUrl(token), invited });
}

async function sendInviteEmail(a: Row) {
  const url = onboardUrl(a.onboard_token);
  const first = escapeHtml(String(a.name).split(' ')[0]);
  const rate = Number(a.commission_rate ?? DEFAULT_COMMISSION_RATE);
  await (await resend()).emails.send({
    from: FROM, to: a.email, subject: `${first}, your E&J Retreats Property Advisor invitation`,
    html: `<div style="font-family:sans-serif;max-width:640px;margin:0 auto;padding:24px;background:#f8fafc">
      <div style="background:white;border-radius:12px;padding:28px;border:1px solid #e2e8f0">
        <p style="color:#1e40af;font-size:12px;font-weight:700;letter-spacing:0.08em;margin:0 0 6px">PROPERTY ADVISOR PARTNER PROGRAM</p>
        <h2 style="color:#1e3a5a;margin:0 0 12px;font-size:22px">Welcome, ${first}. Let's get you set up.</h2>
        <p style="color:#334155;margin:0 0 14px">You've been invited to join E&amp;J Retreats as a Property Advisor. As an advisor you connect vacation rental owners with our management team, stay their point of contact, and earn <strong>${rate}% of gross accommodation revenue</strong> on every property you bring in, every month, for as long as you are active and the client stays with us.</p>
        <p style="color:#334155;margin:0 0 20px">Step one is the Independent Advisor Agreement. Review it, initial the key provisions and sign online. It takes about ten minutes. Your Advisor Portal (pipeline, clients, commission statements) unlocks the moment you sign.</p>
        <div style="text-align:center;margin:0 0 20px">
          <a href="${url}" style="display:inline-block;background:#1e3a5a;color:white;padding:14px 32px;border-radius:10px;text-decoration:none;font-weight:700;font-size:16px">Review &amp; sign the agreement</a>
          <p style="margin:10px 0 0;font-size:11px;color:#64748b;word-break:break-all">${url}</p>
        </div>
        <p style="color:#64748b;font-size:13px;margin:0">This link is personal to you. Questions before signing? Just reply to this email. — Ethan &amp; Jess</p>
      </div>
    </div>`,
  });
  await db().from('advisors').update({ invited_at: nowIso() }).eq('id', a.id);
}

async function adminSendInvite(body: Row, res: VercelResponse) {
  const { data: a } = await db().from('advisors').select('*').eq('id', String(body.advisorId ?? '')).maybeSingle();
  if (!a) return res.status(404).json({ error: 'Advisor not found.' });
  if (a.agreement_signed_at && a.portal_token && !body.resetPortal) {
    // Already signed: resend the portal link instead.
    await (await resend()).emails.send({ from: FROM, to: a.email, subject: 'Your E&J Retreats Advisor Portal link', html: welcomeEmailHtml(a, portalUrl(a)) });
    return res.status(200).json({ ok: true, sent: 'portal', portalUrl: portalUrl(a) });
  }
  if (a.agreement_signed_at && body.resetPortal) {
    // Rotate the portal token (lost / leaked link) and email the new one.
    const token = randomUUID();
    const { data } = await db().from('advisors').update({ portal_token: token, updated_at: nowIso() }).eq('id', a.id).select('*');
    await (await resend()).emails.send({ from: FROM, to: a.email, subject: 'Your new E&J Retreats Advisor Portal link', html: welcomeEmailHtml(data[0], portalUrl(data[0])) });
    return res.status(200).json({ ok: true, sent: 'portal', portalUrl: portalUrl(data[0]) });
  }
  const token = a.onboard_token ?? randomUUID();
  if (!a.onboard_token) await db().from('advisors').update({ onboard_token: token }).eq('id', a.id);
  await sendInviteEmail({ ...a, onboard_token: token });
  return res.status(200).json({ ok: true, sent: 'invite', inviteUrl: onboardUrl(token) });
}

async function adminSetStatus(body: Row, res: VercelResponse) {
  const status = String(body.status ?? '');
  if (!['active', 'inactive'].includes(status)) return res.status(400).json({ error: 'status must be active or inactive' });
  const { data: a } = await db().from('advisors').select('*').eq('id', String(body.advisorId ?? '')).maybeSingle();
  if (!a) return res.status(404).json({ error: 'Advisor not found.' });
  if (status === 'active' && !a.agreement_signed_at) return res.status(400).json({ error: 'The advisor has not signed the agreement yet. Send the invite instead.' });
  const patch: Row = { status, updated_at: nowIso(), ended_at: status === 'inactive' ? nowIso() : null };
  const { data } = await db().from('advisors').update(patch).eq('id', a.id).select('*');
  return res.status(200).json({ ok: true, advisor: publicAdvisor(data[0]) });
}

async function adminDelete(body: Row, res: VercelResponse) {
  const id = String(body.advisorId ?? '');
  const { data: a } = await db().from('advisors').select('id, agreement_signed_at').eq('id', id).maybeSingle();
  if (!a) return res.status(404).json({ error: 'Advisor not found.' });
  if (a.agreement_signed_at) return res.status(400).json({ error: 'This advisor signed an agreement. Mark them inactive instead so the record and statements are kept.' });
  await db().from('leads').update({ advisor_id: null }).eq('advisor_id', id);
  await db().from('owners').update({ advisor_id: null, advisor_attributed_at: null }).eq('advisor_id', id);
  await db().from('advisors').delete().eq('id', id);
  return res.status(200).json({ ok: true });
}

async function adminAssignClient(body: Row, res: VercelResponse) {
  const ownerId = String(body.ownerId ?? '');
  const advisorId = body.advisorId ? String(body.advisorId) : null;
  if (!ownerId) return res.status(400).json({ error: 'ownerId required' });
  if (advisorId) {
    const { data: a } = await db().from('advisors').select('id').eq('id', advisorId).maybeSingle();
    if (!a) return res.status(404).json({ error: 'Advisor not found.' });
  }
  const { error } = await db().from('owners').update({ advisor_id: advisorId, advisor_attributed_at: advisorId ? (body.attributedAt ?? nowIso()) : null }).eq('id', ownerId);
  if (error) return res.status(500).json({ error: error.message });
  return res.status(200).json({ ok: true });
}

async function adminExcludeProperty(body: Row, res: VercelResponse) {
  const { error } = await db().from('properties').update({ advisor_excluded: !!body.excluded }).eq('id', String(body.propertyId ?? ''));
  if (error) return res.status(500).json({ error: error.message });
  return res.status(200).json({ ok: true });
}

async function previewLines(advisor: Row, period: string, reservations?: AdvisorReservation[]) {
  const book = await loadAdvisorBook(advisor.id);
  const res = reservations ?? await loadReservations();
  const { data: prev } = await db().from('advisor_commission_statements').select('lines').eq('advisor_id', advisor.id).eq('period', period).maybeSingle();
  return buildStatementLines({ owners: book.owners, properties: book.properties, reservations: res, period, rate: Number(advisor.commission_rate ?? DEFAULT_COMMISSION_RATE), asOf: todayStr(), previous: (prev?.lines ?? []) as StatementLine[] });
}

async function adminPreview(req: VercelRequest, res: VercelResponse) {
  const { data: a } = await db().from('advisors').select('*').eq('id', String(req.query.advisorId ?? '')).maybeSingle();
  if (!a) return res.status(404).json({ error: 'Advisor not found.' });
  const period = String(req.query.period ?? previousPeriod());
  if (!/^\d{4}-\d{2}$/.test(period)) return res.status(400).json({ error: 'period must be YYYY-MM' });
  const lines = await previewLines(a, period);
  return res.status(200).json({ period, periodLabel: periodLabel(period), lines: lines.map(l => ({ ...l, status: lineStatus(l) })), totals: statementTotals(lines) });
}

/** Build or rebuild statements for a month. Paid / invoice flags on existing lines are preserved. */
async function adminGenerateStatements(body: Row, res: VercelResponse) {
  const period = String(body.period ?? previousPeriod());
  if (!/^\d{4}-\d{2}$/.test(period)) return res.status(400).json({ error: 'period must be YYYY-MM' });
  if (period >= todayStr().slice(0, 7) && !body.allowCurrent) return res.status(400).json({ error: 'That month is not over yet. Statements cover completed months; use the live estimate for this month.' });
  let q = db().from('advisors').select('*');
  q = body.advisorId ? q.eq('id', String(body.advisorId)) : q.not('agreement_signed_at', 'is', null);
  const { data: advisors } = await q;
  const reservations = await loadReservations();
  const out: Row[] = [];
  for (const a of advisors ?? []) {
    // Only months the advisor was in the program: from the signing month until ended_at's month.
    const signedMonth = a.agreement_signed_at ? String(a.agreement_signed_at).slice(0, 7) : null;
    if (!signedMonth || period < signedMonth) continue;
    if (a.ended_at && period > String(a.ended_at).slice(0, 7)) continue;
    const lines = await previewLines(a, period, reservations);
    const totals = statementTotals(lines);
    const { data: existing } = await db().from('advisor_commission_statements').select('id, sent_at').eq('advisor_id', a.id).eq('period', period).maybeSingle();
    const id = existing?.id ?? `stmt_${a.id}_${period}`;
    const row = { id, advisor_id: a.id, period, commission_rate: Number(a.commission_rate ?? DEFAULT_COMMISSION_RATE), lines, gross_total: totals.gross, commission_total: totals.commission, paid_total: totals.paid, generated_at: nowIso() };
    const { error } = await db().from('advisor_commission_statements').upsert(row, { onConflict: 'advisor_id,period' });
    if (error) return res.status(500).json({ error: `Could not save statement for ${a.name}: ${error.message}` });
    out.push({ advisorId: a.id, advisorName: a.name, id, period, totals, lines: lines.length });
  }
  return res.status(200).json({ ok: true, period, periodLabel: periodLabel(period), statements: out });
}

/** Mark a line's client invoice paid (starts the 10-day clock) or the commission paid. */
async function adminUpdateLine(body: Row, res: VercelResponse) {
  const { data: s } = await db().from('advisor_commission_statements').select('*').eq('id', String(body.statementId ?? '')).maybeSingle();
  if (!s) return res.status(404).json({ error: 'Statement not found.' });
  const lines = (s.lines ?? []) as StatementLine[];
  const keys: string[] = Array.isArray(body.keys) ? body.keys.map(String) : body.key ? [String(body.key)] : [];
  if (!keys.length) return res.status(400).json({ error: 'key required' });
  const now = nowIso();
  let touched = 0;
  for (const l of lines) {
    if (!keys.includes(l.key)) continue;
    touched++;
    if (body.invoicePaid === true) l.invoicePaidAt = body.invoicePaidAt ?? l.invoicePaidAt ?? now;
    if (body.invoicePaid === false) { l.invoicePaidAt = null; l.paidAt = null; l.paidReference = null; }
    if (body.paid === true) { l.invoicePaidAt = l.invoicePaidAt ?? now; l.paidAt = body.paidAt ?? now; l.paidReference = body.reference ? String(body.reference).slice(0, 120) : l.paidReference; }
    if (body.paid === false) { l.paidAt = null; l.paidReference = null; }
  }
  if (!touched) return res.status(404).json({ error: 'Line not found.' });
  const totals = statementTotals(lines);
  await db().from('advisor_commission_statements').update({ lines, paid_total: totals.paid, commission_total: totals.commission, gross_total: totals.gross }).eq('id', s.id);
  if (body.paid === true && body.notify !== false) {
    const { data: a } = await db().from('advisors').select('*').eq('id', s.advisor_id).maybeSingle();
    const paidNow = lines.filter(l => keys.includes(l.key) && l.paidAt);
    const amount = round2(paidNow.reduce((x, l) => x + l.commission, 0));
    if (a && amount > 0) {
      (await resend()).emails.send({
        from: FROM, to: a.email, subject: `💸 Commission paid: ${money(amount)} for ${periodLabel(s.period)}`,
        html: `<div style="font-family:sans-serif;max-width:560px;padding:20px"><h2 style="color:#1e3a5a;margin:0 0 8px">Commission paid</h2>
          <p style="color:#334155">Hi ${escapeHtml(String(a.name).split(' ')[0])}, we sent <strong>${money(amount)}</strong> for ${periodLabel(s.period)}${body.reference ? ` (ref ${escapeHtml(String(body.reference))})` : ''}.</p>
          <ul style="color:#334155">${paidNow.map(l => `<li>${escapeHtml(l.ownerName)} · ${escapeHtml(l.address)} · ${money(l.commission)}</li>`).join('')}</ul>
          <p><a href="${portalUrl(a)}" style="color:#1e40af">See your statements in the portal</a></p></div>`,
      }).catch(() => {});
    }
  }
  const updated = { ...s, lines };
  return res.status(200).json({ ok: true, statement: mapStatement(updated) });
}

async function adminSendStatement(body: Row, res: VercelResponse) {
  const { data: s } = await db().from('advisor_commission_statements').select('*').eq('id', String(body.statementId ?? '')).maybeSingle();
  if (!s) return res.status(404).json({ error: 'Statement not found.' });
  const { data: a } = await db().from('advisors').select('*').eq('id', s.advisor_id).maybeSingle();
  if (!a) return res.status(404).json({ error: 'Advisor not found.' });
  const st = mapStatement(s);
  const rows = st.lines.map(l => `<tr><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0">${escapeHtml(l.ownerName)}<br><span style="color:#64748b;font-size:12px">${escapeHtml(l.address)}</span></td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:right">${l.reservations}</td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:right">${money(l.gross)}</td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:right"><strong>${money(l.commission)}</strong></td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0">${l.status === 'paid' ? 'Paid' : l.status === 'payable' ? 'Due' : l.status === 'none' ? '—' : 'Pending client payment'}</td></tr>`).join('');
  const r = await resend();
  const result = await r.emails.send({
    from: FROM, to: a.email, subject: `Your ${st.periodLabel} commission statement · E&J Retreats`,
    html: `<div style="font-family:sans-serif;max-width:680px;margin:0 auto;padding:24px;background:#f8fafc"><div style="background:white;border-radius:12px;padding:28px;border:1px solid #e2e8f0">
      <p style="color:#1e40af;font-size:12px;font-weight:700;letter-spacing:0.08em;margin:0 0 6px">COMMISSION STATEMENT</p>
      <h2 style="color:#1e3a5a;margin:0 0 4px">${st.periodLabel}</h2>
      <p style="color:#64748b;font-size:13px;margin:0 0 18px">${escapeHtml(a.name)} · ${st.rate}% of gross accommodation revenue on completed stays</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px"><thead><tr style="color:#64748b;font-size:11px;text-transform:uppercase"><th style="text-align:left;padding:6px 8px">Client / property</th><th style="text-align:right;padding:6px 8px">Stays</th><th style="text-align:right;padding:6px 8px">Gross accom.</th><th style="text-align:right;padding:6px 8px">Commission</th><th style="text-align:left;padding:6px 8px">Status</th></tr></thead><tbody>${rows || '<tr><td colspan="5" style="padding:12px;color:#64748b">No completed stays on your properties this month.</td></tr>'}</tbody></table>
      <div style="margin:18px 0 0;padding:14px;background:#f1f5f9;border-radius:10px;font-size:14px;color:#0f172a">
        <div>Gross accommodation revenue: <strong>${money(st.totals.gross)}</strong></div>
        <div>Commission earned: <strong>${money(st.totals.commission)}</strong></div>
        <div style="color:#475569;font-size:13px;margin-top:6px">Paid ${money(st.totals.paid)} · Due ${money(st.totals.payable)} · Pending client payment ${money(st.totals.pending)}</div>
      </div>
      <p style="color:#64748b;font-size:12px;margin:16px 0 0">Commissions are paid within 10 calendar days after the client's management invoice for this month is paid in full (Agreement §6.5). Report any discrepancy in writing within 30 days.</p>
      <p style="margin:16px 0 0"><a href="${portalUrl(a)}" style="display:inline-block;background:#1e3a5a;color:white;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px">Open my portal</a></p>
    </div></div>`,
  });
  if (result?.error) return res.status(500).json({ error: result.error.message ?? 'Email failed' });
  await db().from('advisor_commission_statements').update({ sent_at: nowIso() }).eq('id', s.id);
  return res.status(200).json({ ok: true });
}

async function adminSettings(body: Row, res: VercelResponse) {
  const schema = z.object({ companyLegalName: z.string().trim().min(2).max(160), authorizedRep: z.string().trim().max(120).optional().default(''), authorizedTitle: z.string().trim().max(80).optional().default('') });
  const parsed = schema.safeParse(body.settings ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid settings.' });
  await db().from('app_cache').upsert({ key: SETTINGS_KEY, value: parsed.data, updated_at: nowIso() });
  return res.status(200).json({ ok: true, settings: parsed.data });
}

// ── Router ───────────────────────────────────────────────────────────────────

export async function advisorsHandler(req: VercelRequest, res: VercelResponse) {
  try {
    const flow = String(req.query.flow ?? req.body?.flow ?? '');
    if (req.method === 'GET') {
      if (flow === 'onboard') return await onboardGet(String(req.query.token ?? ''), res);
      if (flow === 'portal') return await portalGet(String(req.query.advisor ?? ''), res);
      if (flow === 'agreement-pdf') {
        if (req.query.advisor) { const a = await advisorFromPortalRef(String(req.query.advisor), res); return a ? await agreementPdf(a, res) : undefined; }
        if (!(await requireAdmin(req, res))) return;
        const { data: a } = await db().from('advisors').select('*').eq('id', String(req.query.advisorId ?? '')).maybeSingle();
        if (!a) return res.status(404).json({ error: 'Advisor not found.' });
        return await agreementPdf(a, res);
      }
      if (flow === 'admin') {
        if (!(await requireAdmin(req, res))) return;
        const action = String(req.query.action ?? 'list');
        if (action === 'list') return await adminList(res);
        if (action === 'preview') return await adminPreview(req, res);
      }
      return res.status(404).json({ error: 'Unknown request.' });
    }
    if (req.method !== 'POST') return res.status(405).end();
    const body = (req.body ?? {}) as Row;
    const action = String(body.action ?? req.query.action ?? '');
    if (flow === 'onboard') {
      if (action === 'sign') return await onboardSign(body, req, res);
    } else if (flow === 'portal') {
      if (action === 'lead-upsert')        return await portalLeadUpsert(body, res);
      if (action === 'request-onboarding') return await portalRequestOnboarding(body, res);
      if (action === 'outreach-add')       return await portalOutreachAdd(body, res);
      if (action === 'profile-update')     return await portalProfileUpdate(body, res);
    } else if (flow === 'admin') {
      if (!(await requireAdmin(req, res))) return;
      if (action === 'upsert')              return await adminUpsert(body, res);
      if (action === 'send-invite')         return await adminSendInvite(body, res);
      if (action === 'set-status')          return await adminSetStatus(body, res);
      if (action === 'delete')              return await adminDelete(body, res);
      if (action === 'assign-client')       return await adminAssignClient(body, res);
      if (action === 'exclude-property')    return await adminExcludeProperty(body, res);
      if (action === 'generate-statements') return await adminGenerateStatements(body, res);
      if (action === 'update-line')         return await adminUpdateLine(body, res);
      if (action === 'send-statement')      return await adminSendStatement(body, res);
      if (action === 'settings')            return await adminSettings(body, res);
    }
    return res.status(400).json({ error: 'Unknown action.' });
  } catch (err) {
    console.error('advisors handler error:', err);
    if (!res.headersSent) res.status(500).json({ error: 'An unexpected server error occurred.' });
  }
}
