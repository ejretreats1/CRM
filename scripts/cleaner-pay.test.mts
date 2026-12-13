// Tests for api/_cleanerPay.ts (cleaner portal Pay tab date ranges + CSV export).
// Run: node --experimental-strip-types scripts/cleaner-pay.test.mts
import { execSync } from 'node:child_process';
import { unlinkSync } from 'node:fs';
const bundle = process.cwd() + '/_cleaner-pay.test-bundle.mjs';
execSync(`npx esbuild api/_cleanerPay.ts --bundle --platform=node --format=esm --packages=external --log-level=error --outfile=${bundle}`, { stdio: 'inherit' });
const { resolvePayRange, inPayRange, payHistoryCsv, payHistoryFilename, shiftDate, isIsoDate } = await import(bundle);
try { unlinkSync(bundle); } catch { /* ignore */ }

const results: Record<string, boolean> = {};
const today = '2026-12-13';

results['shiftDate crosses month/year'] = shiftDate('2026-01-01', -1) === '2025-12-31' && shiftDate('2026-12-31', 1) === '2027-01-01';
results['isIsoDate'] = isIsoDate('2026-02-28') && !isIsoDate('2026-2-8') && !isIsoDate('2026-13-40') && !isIsoDate(undefined);

const r60 = resolvePayRange('60d', {}, today);
results['60d preset'] = r60.from === '2026-10-14' && r60.to === today && r60.label === 'last 60 days';
results['30d/90d presets'] = resolvePayRange('30d', {}, today).from === '2026-11-13' && resolvePayRange('90d', {}, today).from === '2026-09-14';
results['ytd preset'] = resolvePayRange('ytd', {}, today).from === '2026-01-01';
const ly = resolvePayRange('last-year', {}, today);
results['last-year preset'] = ly.from === '2025-01-01' && ly.to === '2025-12-31' && ly.label === '2025';
results['all preset'] = resolvePayRange('all', {}, today).from === '2000-01-01';
const c = resolvePayRange('custom', { from: '2026-03-01', to: '2026-03-31' }, today);
results['custom range + label'] = c.from === '2026-03-01' && c.to === '2026-03-31' && c.label === 'Mar 1, 2026 – Mar 31, 2026';
const swapped = resolvePayRange('custom', { from: '2026-03-31', to: '2026-03-01' }, today);
results['custom range swaps reversed dates'] = swapped.from === '2026-03-01' && swapped.to === '2026-03-31';
const partial = resolvePayRange('custom', { from: 'garbage', to: '' }, today);
results['custom range falls back to 60d/today on bad input'] = partial.from === '2026-10-14' && partial.to === today;

results['inPayRange by calendar day'] = inPayRange('2026-10-14T23:59:00.000Z', r60) && !inPayRange('2026-10-13T23:59:00.000Z', r60) && !inPayRange(null, r60) && inPayRange('2026-12-13T00:00:00Z', r60);

const rows = [
  { id: 'j1', propertyName: 'Beach "Haus", Unit 2', checkoutDate: '2026-11-02', payout: 120, paidOut: true, paidAt: '2026-11-04T15:00:00.000Z', payoutMethod: null, payoutStatus: 'sent', payoutDueAt: null, guestName: 'G1' },
  { id: 'j2', propertyName: '=SUM(A1)', checkoutDate: '2026-11-05', payout: 95.5, paidOut: true, paidAt: '2026-11-07T15:00:00.000Z', payoutMethod: 'Zelle', payoutStatus: 'sent_manual', payoutDueAt: null, guestName: null },
  { id: 'j3', propertyName: 'Lake Dr', checkoutDate: '2026-12-10', payout: 100, paidOut: false, paidAt: null, payoutMethod: null, payoutStatus: 'scheduled', payoutDueAt: '2026-12-14T15:00:00.000Z', guestName: 'G3' },
];
const csv: string = payHistoryCsv(rows);
const lines = csv.replace(/^﻿/, '').split('\r\n');
results['csv has BOM + header'] = csv.startsWith('﻿') && lines[0] === 'Status,Property,Clean date,Guest,Payout ($),Paid on,Method,Scheduled for,Job ID';
results['csv quotes + escapes'] = lines[1] === 'Paid,"Beach ""Haus"", Unit 2",2026-11-02,G1,120.00,2026-11-04,Stripe,,j1';
results['csv neutralises formulas + manual method'] = lines[2] === "Paid,'=SUM(A1),2026-11-05,,95.50,2026-11-07,Zelle,,j2";
results['csv scheduled row'] = lines[3] === 'Scheduled,Lake Dr,2026-12-10,G3,100.00,,,2026-12-14,j3';
results['csv totals'] = lines.includes('Total paid,,,,215.50') && lines.includes('Total incl. scheduled,,,,315.50');
results['filename'] = payHistoryFilename(r60) === 'ej-payouts-2026-10-14-to-2026-12-13.csv';

let pass = 0, fail = 0;
for (const [name, ok] of Object.entries(results)) { console.log(`${ok ? '✓' : '✗'} ${name}`); ok ? pass++ : fail++; }
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
