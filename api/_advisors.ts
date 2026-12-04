// Pure commission math for the Property Advisor Partner Program. No I/O here so
// it can be unit-tested (scripts/advisors.test.mts) and mirrored in the UI.
//
// Advisors earn `commission_rate`% (default 5%) of Gross Accommodation Revenue
// from completed reservations on properties of the owners attributed to them.
// Gross accommodation = the accommodation total before taxes/fees; cleaning
// fees, taxes, deposits and other non-accommodation charges are excluded.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export interface AdvisorReservation {
  id: string;
  listing_id: string;
  guest_name?: string;
  check_in: string;
  check_out: string;
  total_price: number;
  accommodation_total?: number;
  cleaning_fee?: number;
  status: string;
  channel?: string;
  nights?: number;
}

export interface StatementLine {
  /** Stable key for marking a line paid: `${propertyId}` */
  key: string;
  ownerId: string;
  ownerName: string;
  propertyId: string;
  address: string;
  reservations: number;
  gross: number;
  commission: number;
  invoicePaidAt: string | null;
  paidAt: string | null;
  paidReference: string | null;
}

export const CANCELLED_STATUSES = new Set([
  'cancelled', 'canceled', 'declined', 'expired', 'rejected', 'request_denied', 'denied', 'no_show', 'inquiry', 'pending',
]);

/** Dollars, rounded to cents. */
export function round2(n: number): number { return Math.round((n + Number.EPSILON) * 100) / 100; }

/** Gross accommodation revenue of one reservation. */
export function grossAccommodation(r: AdvisorReservation): number {
  if (typeof r.accommodation_total === 'number' && Number.isFinite(r.accommodation_total)) return Math.max(0, r.accommodation_total);
  const total = Number(r.total_price ?? 0);
  const cleaning = Number(r.cleaning_fee ?? 0);
  return Math.max(0, total - (Number.isFinite(cleaning) ? cleaning : 0));
}

/** Completed = not cancelled and the guest has checked out on or before `asOf` (YYYY-MM-DD). */
export function isCompletedReservation(r: AdvisorReservation, asOf: string): boolean {
  if (!r.check_out || !r.check_in) return false;
  if (CANCELLED_STATUSES.has(String(r.status ?? '').toLowerCase())) return false;
  if (/owner/i.test(String(r.status ?? '')) || /owner/i.test(String(r.channel ?? ''))) return false; // owner stays earn nothing
  return r.check_out.slice(0, 10) <= asOf;
}

/** A reservation belongs to the month its stay ended in. */
export function periodOf(r: AdvisorReservation): string { return r.check_out.slice(0, 7); }

/** Listing ids a CRM property is tied to: the one embedded in `p_<ts>_<listingId>` plus linked ones. */
export function propertyListingIds(p: Row): string[] {
  const ids = new Set<string>();
  const parts = String(p.id ?? '').split('_');
  if (parts[0] === 'p' && parts.length >= 3) ids.add(parts.slice(2).join('_'));
  for (const id of (Array.isArray(p.linked_listing_ids) ? p.linked_listing_ids : Array.isArray(p.linkedListingIds) ? p.linkedListingIds : [])) {
    if (id) ids.add(String(id));
  }
  return [...ids];
}

export function previousPeriod(today = new Date()): string {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}

export function periodLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Build one statement's lines for an advisor and month.
 * `owners` are the owners attributed to the advisor; `properties` are all
 * properties of those owners (rows with owner_id, linked_listing_ids, address).
 * Properties flagged advisor_excluded, and reservations that were not
 * completed by `asOf`, do not count.
 */
export function buildStatementLines(opts: {
  owners: Row[];
  properties: Row[];
  reservations: AdvisorReservation[];
  period: string;
  rate: number;
  asOf: string;
  /** Prior version of the same statement, so paid/invoice flags survive a regenerate. */
  previous?: StatementLine[];
}): StatementLine[] {
  const { owners, properties, reservations, period, rate, asOf, previous = [] } = opts;
  const ownerById = new Map(owners.map(o => [String(o.id), o]));
  const prevByKey = new Map(previous.map(l => [l.key, l]));
  const lines: StatementLine[] = [];
  const seenListing = new Set<string>();

  const completed = reservations.filter(r => isCompletedReservation(r, asOf) && periodOf(r) === period);
  const byListing = new Map<string, AdvisorReservation[]>();
  for (const r of completed) {
    const list = byListing.get(String(r.listing_id)) ?? [];
    list.push(r);
    byListing.set(String(r.listing_id), list);
  }

  for (const p of properties) {
    const owner = ownerById.get(String(p.owner_id));
    if (!owner) continue;
    if (p.advisor_excluded) continue;
    const listingIds = propertyListingIds(p).filter(id => !seenListing.has(id));
    if (!listingIds.length) continue; // manual record with no bookings source; a listing-linked twin carries the revenue
    listingIds.forEach(id => seenListing.add(id));
    const res = listingIds.flatMap(id => byListing.get(id) ?? []);
    const gross = round2(res.reduce((s, r) => s + grossAccommodation(r), 0));
    const prev = prevByKey.get(String(p.id));
    lines.push({
      key: String(p.id),
      ownerId: String(owner.id),
      ownerName: String(owner.name ?? ''),
      propertyId: String(p.id),
      address: [p.address, p.city, p.state].filter(Boolean).join(', '),
      reservations: res.length,
      gross,
      commission: round2(gross * rate / 100),
      invoicePaidAt: prev?.invoicePaidAt ?? null,
      paidAt: prev?.paidAt ?? null,
      paidReference: prev?.paidReference ?? null,
    });
  }
  lines.sort((a, b) => a.ownerName.localeCompare(b.ownerName) || a.address.localeCompare(b.address));
  return lines;
}

export type LineStatus = 'pending' | 'payable' | 'paid' | 'none';

/** pending = waiting on the client's invoice; payable = invoice paid, commission due within 10 days; paid. */
export function lineStatus(l: Pick<StatementLine, 'commission' | 'invoicePaidAt' | 'paidAt'>): LineStatus {
  if (l.commission <= 0) return 'none';
  if (l.paidAt) return 'paid';
  if (l.invoicePaidAt) return 'payable';
  return 'pending';
}

/** Commission payment is due 10 calendar days after the client's invoice is paid in full (Section 6.5). */
export function commissionDueDate(invoicePaidAt: string): string {
  const d = new Date(invoicePaidAt);
  d.setUTCDate(d.getUTCDate() + 10);
  return d.toISOString();
}

export function statementTotals(lines: StatementLine[]) {
  const gross = round2(lines.reduce((s, l) => s + l.gross, 0));
  const commission = round2(lines.reduce((s, l) => s + l.commission, 0));
  const paid = round2(lines.filter(l => lineStatus(l) === 'paid').reduce((s, l) => s + l.commission, 0));
  const payable = round2(lines.filter(l => lineStatus(l) === 'payable').reduce((s, l) => s + l.commission, 0));
  const pending = round2(lines.filter(l => lineStatus(l) === 'pending').reduce((s, l) => s + l.commission, 0));
  return { gross, commission, paid, payable, pending };
}

/** Parse the portal link value `name-slug:advisorId:token` (or `advisorId:token`). */
export function parsePortalRef(combined: string): { advisorId: string; token: string } {
  const parts = String(combined ?? '').split(':');
  if (parts.length >= 3) return { advisorId: parts[1], token: parts[2] };
  if (parts.length === 2) return { advisorId: parts[0], token: parts[1] };
  return { advisorId: parts[0] ?? '', token: '' };
}

export function portalSlug(name: string): string {
  return String(name ?? '').trim().replace(/\s+/g, '-').replace(/[^a-zA-Z0-9-]/g, '') || 'advisor';
}
