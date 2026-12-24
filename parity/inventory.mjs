import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const reference = JSON.parse(read('./package.json')).dependencies;
const worker = JSON.parse(read('../bridge/package.json')).dependencies;
const report = read('../docs/parity.md');
const inventory = read('../docs/ai-sdk-' + reference.ai + '.csv').trim().split(/\r?\n/);

// This inventory uses simple, comma-free fields. A reference upgrade must
// review added and removed symbols, including repeated names across entry points.
assert.equal(inventory.shift(), 'entrypoint,symbol,track,status,blood_surface');
const entries = [];
const totals = {verified:0,partial:0,delegated:0,unmapped:0};
for (const line of inventory) {
  const [entry, symbol, track, status, surface, ...extra] = line.split(',');
  assert.ok(track && surface !== undefined && !extra.length, line);
  assert.ok(['partial','delegated','unmapped','verified'].includes(status), line);
  assert.equal(surface.length === 0, status === 'unmapped', line);
  totals[status]++;
  entries.push(entry + ':' + symbol);
}
const summary = 'The '+entries.length+' entries currently include '+totals.verified+' verified, '+
  totals.partial+' partial, '+totals.delegated+' delegated and '+totals.unmapped+' unmapped entries.';
assert.ok(report.includes(summary), 'Update docs/parity.md to match inventory counts');
const expected = [];
for (const entry of ['ai','ai/ui','ai/test']) {
  for (const symbol of Object.keys(await import(entry))) expected.push(entry + ':' + symbol);
}
assert.deepEqual(entries.sort(), expected.sort(), 'Review the runtime API inventory');
for (const name of new Set([...Object.keys(reference), ...Object.keys(worker)])) {
  const row = `| \`${name}\` | ${reference[name] ?? '—'} | ${worker[name] ?? '—'} |`;
  assert.ok(report.includes(row), 'Update docs/parity.md for ' + name);
}
console.log('Runtime inventory and package versions matched');
