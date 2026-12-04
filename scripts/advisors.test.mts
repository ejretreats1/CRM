// Tests for api/_advisors.ts (advisor commission math; the HTTP handler is api/_advisorsHandler.ts).
// Run: node --experimental-strip-types scripts/advisors.test.mts
import { execSync } from 'node:child_process';
import { unlinkSync } from 'node:fs';
const bundle = process.cwd() + '/_advisors.test-bundle.mjs';
execSync(`npx esbuild api/_advisors.ts --bundle --platform=node --format=esm --packages=external --log-level=error --outfile=${bundle}`, { stdio: 'inherit' });
const { buildStatementLines, statementTotals, lineStatus, commissionDueDate, grossAccommodation, isCompletedReservation, parsePortalRef, propertyListingIds, previousPeriod } = await import(bundle);
try { unlinkSync(bundle); } catch { /* ignore */ }

const results: Record<string, boolean> = {};
const owners = [{ id: 'o1', name: 'Dana Owner' }, { id: 'o2', name: 'Sam Other' }];
const properties = [
  { id: 'p_1_L1', owner_id: 'o1', address: '1 Beach Rd', city: 'Clearwater', state: 'FL', linked_listing_ids: null, advisor_excluded: false },
  { id: 'p_2_L2', owner_id: 'o1', address: '2 Lake Dr', city: 'Tampa', state: 'FL', linked_listing_ids: ['L2b'], advisor_excluded: false },
  { id: 'manual_1', owner_id: 'o1', address: '1 Beach Rd', city: 'Clearwater', state: 'FL', linked_listing_ids: null, advisor_excluded: false },
  { id: 'p_3_L3', owner_id: 'o1', address: '3 Excluded Ln', city: 'Tampa', state: 'FL', linked_listing_ids: null, advisor_excluded: true },
  { id: 'p_9_L9', owner_id: 'o2', address: '9 Not Mine', city: 'Tampa', state: 'FL', linked_listing_ids: null, advisor_excluded: false },
];
const r = (o: Record<string, unknown>) => ({ id: String(Math.random()), guest_name: 'G', status: 'confirmed', total_price: 0, ...o });
const reservations = [
  r({ listing_id: 'L1', check_in: '2026-10-28', check_out: '2026-11-02', accommodation_total: 1000, cleaning_fee: 150, total_price: 1150 }), // Nov (checkout month)
  r({ listing_id: 'L1', check_in: '2026-11-10', check_out: '2026-11-13', total_price: 800, cleaning_fee: 100 }),                           // no accommodation_total → 700
  r({ listing_id: 'L1', check_in: '2026-11-20', check_out: '2026-11-25', accommodation_total: 2000, status: 'cancelled' }),                // cancelled
  r({ listing_id: 'L1', check_in: '2026-11-28', check_out: '2026-12-02', accommodation_total: 900 }),                                      // Dec
  r({ listing_id: 'L2b', check_in: '2026-11-05', check_out: '2026-11-08', accommodation_total: 600 }),                                     // linked listing
  r({ listing_id: 'L2', check_in: '2026-11-15', check_out: '2026-11-18', accommodation_total: 400 }),                                      // embedded listing
  r({ listing_id: 'L3', check_in: '2026-11-15', check_out: '2026-11-18', accommodation_total: 5000 }),                                     // excluded property
  r({ listing_id: 'L9', check_in: '2026-11-15', check_out: '2026-11-18', accommodation_total: 5000 }),                                     // other owner's
  r({ listing_id: 'L1', check_in: '2026-11-26', check_out: '2026-11-30', accommodation_total: 1200, status: 'ownerStay' }),                 // owner stay
];

{ const lines = buildStatementLines({ owners: [owners[0]], properties, reservations, period: '2026-11', rate: 5, asOf: '2026-12-04' });
  const l1 = lines.find((l: any) => l.key === 'p_1_L1'); const l2 = lines.find((l: any) => l.key === 'p_2_L2');
  results.novemberGrossExcludesCleaningCancelledOwnerStay = l1.gross === 1700 && l1.reservations === 2;
  results.fivePercent = l1.commission === 85;
  results.linkedAndEmbeddedListingsBothCount = l2.gross === 1000 && l2.reservations === 2 && l2.commission === 50;
  results.manualTwinSkipped = !lines.some((l: any) => l.key === 'manual_1');
  results.excludedPropertySkipped = !lines.some((l: any) => l.key === 'p_3_L3');
  results.otherOwnerSkipped = !lines.some((l: any) => l.key === 'p_9_L9');
  const t = statementTotals(lines);
  results.totals = t.gross === 2700 && t.commission === 135 && t.pending === 135 && t.paid === 0 && t.payable === 0;
  results.sortedByOwnerThenAddress = lines[0].key === 'p_1_L1' && lines[1].key === 'p_2_L2';
}
{ // Reservations only count once their stay has ended as of the run date.
  const lines = buildStatementLines({ owners: [owners[0]], properties, reservations, period: '2026-12', rate: 5, asOf: '2026-12-01' });
  results.notYetCompletedExcluded = lines.find((l: any) => l.key === 'p_1_L1').gross === 0;
  const later = buildStatementLines({ owners: [owners[0]], properties, reservations, period: '2026-12', rate: 5, asOf: '2026-12-05' });
  results.completedLaterIncluded = later.find((l: any) => l.key === 'p_1_L1').gross === 900;
}
{ // Regenerating keeps invoice/paid flags from the previous version of the statement.
  const prev = [{ key: 'p_1_L1', invoicePaidAt: '2026-12-10T00:00:00Z', paidAt: '2026-12-12T00:00:00Z', paidReference: 'Z1' }];
  const lines = buildStatementLines({ owners: [owners[0]], properties, reservations, period: '2026-11', rate: 5, asOf: '2026-12-20', previous: prev });
  const l1 = lines.find((l: any) => l.key === 'p_1_L1'); const l2 = lines.find((l: any) => l.key === 'p_2_L2');
  results.flagsSurviveRegenerate = l1.invoicePaidAt === prev[0].invoicePaidAt && l1.paidAt === prev[0].paidAt && l1.paidReference === 'Z1' && l2.paidAt === null;
  const t = statementTotals(lines);
  results.totalsSplitByStatus = t.paid === 85 && t.pending === 50 && t.payable === 0;
  results.lineStatuses = lineStatus(l1) === 'paid' && lineStatus(l2) === 'pending' && lineStatus({ commission: 10, invoicePaidAt: 'x', paidAt: null }) === 'payable' && lineStatus({ commission: 0, invoicePaidAt: null, paidAt: null }) === 'none';
}
{ // Rate is per advisor and rounding is to cents.
  const lines = buildStatementLines({ owners: [owners[0]], properties, reservations: [r({ listing_id: 'L1', check_in: '2026-11-01', check_out: '2026-11-03', accommodation_total: 333.33 })], period: '2026-11', rate: 7.5, asOf: '2026-12-01' });
  results.customRateRounded = lines[0].commission === 25 && lines[0].gross === 333.33;
}
results.due10DaysAfterInvoice = commissionDueDate('2026-12-01T12:00:00Z') === '2026-12-11T12:00:00.000Z';
results.grossFallsBackToTotalMinusCleaning = grossAccommodation({ total_price: 500, cleaning_fee: 120 } as any) === 380 && grossAccommodation({ total_price: 100, cleaning_fee: 150 } as any) === 0;
results.completedRules = isCompletedReservation(r({ listing_id: 'x', check_in: '2026-11-01', check_out: '2026-11-03' }) as any, '2026-11-03') && !isCompletedReservation(r({ listing_id: 'x', check_in: '2026-11-01', check_out: '2026-11-03' }) as any, '2026-11-02') && !isCompletedReservation(r({ listing_id: 'x', check_in: '2026-11-01', check_out: '2026-11-03', status: 'Cancelled' }) as any, '2026-12-01');
results.portalRefParsing = JSON.stringify(parsePortalRef('Jane-Doe:adv_1:tok')) === JSON.stringify({ advisorId: 'adv_1', token: 'tok' }) && JSON.stringify(parsePortalRef('adv_1:tok')) === JSON.stringify({ advisorId: 'adv_1', token: 'tok' }) && parsePortalRef('adv_1').token === '';
results.listingIds = JSON.stringify(propertyListingIds({ id: 'p_123_abc_def', linked_listing_ids: ['x', 'abc_def'] })) === JSON.stringify(['abc_def', 'x']) && propertyListingIds({ id: 'manual' }).length === 0;
results.previousPeriod = previousPeriod(new Date('2026-01-15T00:00:00Z')) === '2025-12' && previousPeriod(new Date('2026-12-04T00:00:00Z')) === '2026-11';

const failed = Object.entries(results).filter(([, ok]) => !ok);
for (const [name, ok] of Object.entries(results)) console.log(`${ok ? '✓' : '✗'} ${name}`);
console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} passed`);
if (failed.length) process.exit(1);
