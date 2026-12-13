// Pure helpers for the cleaner portal's Pay tab: date-range presets and the
// spreadsheet (CSV) export. Shared by api/documents.ts and the React page, so
// keep it free of Node/browser-only imports.

export type PayPreset = '30d' | '60d' | '90d' | 'ytd' | 'last-year' | 'all' | 'custom';

export const PAY_PRESETS: { id: PayPreset; label: string }[] = [
  { id: '30d', label: 'Last 30 days' },
  { id: '60d', label: 'Last 60 days' },
  { id: '90d', label: 'Last 90 days' },
  { id: 'ytd', label: 'This year' },
  { id: 'last-year', label: 'Last year' },
  { id: 'all', label: 'All time' },
  { id: 'custom', label: 'Custom dates' },
];

export interface PayRange { from: string; to: string; label: string }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (s: unknown): s is string => typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));

/** YYYY-MM-DD shifted by `days` (UTC arithmetic on a date-only value). */
export function shiftDate(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function fmtRangeDay(iso: string): string {
  return new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** Resolve a preset (or custom from/to) into an inclusive YYYY-MM-DD range. */
export function resolvePayRange(preset: PayPreset, custom: { from?: string; to?: string }, today: string): PayRange {
  const year = today.slice(0, 4);
  switch (preset) {
    case '30d': return { from: shiftDate(today, -30), to: today, label: 'last 30 days' };
    case '60d': return { from: shiftDate(today, -60), to: today, label: 'last 60 days' };
    case '90d': return { from: shiftDate(today, -90), to: today, label: 'last 90 days' };
    case 'ytd': return { from: `${year}-01-01`, to: today, label: `${year} so far` };
    case 'last-year': { const y = String(Number(year) - 1); return { from: `${y}-01-01`, to: `${y}-12-31`, label: y }; }
    case 'all': return { from: '2000-01-01', to: today, label: 'all time' };
    case 'custom': {
      let from = isIsoDate(custom.from) ? custom.from : shiftDate(today, -60);
      let to = isIsoDate(custom.to) ? custom.to : today;
      if (from > to) [from, to] = [to, from];
      return { from, to, label: `${fmtRangeDay(from)} – ${fmtRangeDay(to)}` };
    }
  }
}

/** True when an ISO timestamp (or date) falls inside the inclusive range, by its calendar day. */
export function inPayRange(when: string | null | undefined, range: PayRange): boolean {
  if (!when) return false;
  const day = when.slice(0, 10);
  return day >= range.from && day <= range.to;
}

export interface PayRow {
  id: string;
  propertyName: string;
  checkoutDate: string;
  payout: number;
  paidOut: boolean;
  paidAt?: string | null;
  payoutMethod?: string | null;
  payoutStatus?: string | null;
  payoutDueAt?: string | null;
  guestName?: string | null;
}

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v);
  // Neutralise spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const dateOnly = (iso?: string | null) => (iso ? iso.slice(0, 10) : '');

/** Spreadsheet (CSV, Excel-friendly) of payouts: paid rows first, then scheduled. */
export function payHistoryCsv(rows: PayRow[]): string {
  const header = ['Status', 'Property', 'Clean date', 'Guest', 'Payout ($)', 'Paid on', 'Method', 'Scheduled for', 'Job ID'];
  const lines = rows.map(r => [
    r.paidOut ? 'Paid' : r.payoutStatus === 'failed' ? 'Retrying' : 'Scheduled',
    r.propertyName,
    r.checkoutDate,
    r.guestName ?? '',
    Number(r.payout || 0).toFixed(2),
    dateOnly(r.paidAt),
    r.paidOut ? (r.payoutMethod || 'Stripe') : '',
    r.paidOut ? '' : dateOnly(r.payoutDueAt),
    r.id,
  ].map(csvCell).join(','));
  const total = rows.reduce((s, r) => s + (Number(r.payout) || 0), 0);
  const paid = rows.filter(r => r.paidOut).reduce((s, r) => s + (Number(r.payout) || 0), 0);
  lines.push('', ['Total paid', '', '', '', paid.toFixed(2)].map(csvCell).join(','), ['Total incl. scheduled', '', '', '', total.toFixed(2)].map(csvCell).join(','));
  return '﻿' + [header.map(csvCell).join(','), ...lines].join('\r\n') + '\r\n';
}

export function payHistoryFilename(range: PayRange): string {
  return `ej-payouts-${range.from}-to-${range.to}.csv`;
}
