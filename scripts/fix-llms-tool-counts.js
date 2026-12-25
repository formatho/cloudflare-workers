#!/usr/bin/env node
// fix-llms-tool-counts.js — fleet-wide llms.txt tool-count drift fix (maintenance).
//
// Every tool worker serves /llms.txt containing a link line like:
//   - [All 38 Formatho edge tools]: https://formatho-tools.filesformatho.workers.dev/
// The number went stale fleet-wide as tools were added (38 -> ... -> 71).
// This script derives the live tool count from tools-index's TOOLS array (the
// advertised source of truth) and rewrites every mismatched number.
//
// Usage:
//   node scripts/fix-llms-tool-counts.js            # apply fixes (idempotent)
//   node scripts/fix-llms-tool-counts.js --check    # report only; exit 1 on drift
//
// Exit codes: 0 = clean / applied cleanly; 1 = drift remains; 2 = derivation error.
'use strict';
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const phrase = () => /All (\d+) Formatho edge tools/g;

function liveToolCount() {
  const src = fs.readFileSync(path.join(REPO, 'tools-index/src/index.js'), 'utf8');
  const rows = src.split('\n').filter((l) => /^ {2}\['/.test(l) && l.includes('.filesformatho.workers.dev'));
  if (rows.length === 0) throw new Error('TOOLS array rows not found in tools-index/src/index.js');
  const hosts = new Set(
    rows
      .map((l) => (l.match(/https:\/\/([a-z0-9-]+)\.filesformatho\.workers\.dev\//) || [])[1])
      .filter(Boolean)
  );
  if (hosts.size === 0) throw new Error('no tool hosts parsed from TOOLS array');
  return hosts.size;
}

function main() {
  const checkOnly = process.argv.includes('--check');
  let live;
  try { live = liveToolCount(); } catch (e) { console.error('DERIVATION-ERROR: ' + e.message); process.exit(2); }
  console.log('live tool count (tools-index TOOLS array): ' + live);

  const dirs = fs.readdirSync(REPO).filter((d) =>
    fs.existsSync(path.join(REPO, d, 'src/index.js')) && fs.existsSync(path.join(REPO, d, 'wrangler.toml')));
  let withPhrase = 0, correct = 0, fixed = 0, drift = 0, noPhrase = 0;
  const changed = [];
  for (const d of dirs) {
    const f = path.join(REPO, d, 'src/index.js');
    const src = fs.readFileSync(f, 'utf8');
    const nums = [...src.matchAll(phrase())].map((m) => m[1]);
    if (nums.length === 0) { noPhrase++; continue; }
    withPhrase++;
    const distinct = [...new Set(nums)];
    if (distinct.length === 1 && distinct[0] === String(live)) { correct++; continue; }
    if (checkOnly) { drift++; console.log('DRIFT ' + d + ': ' + distinct.join(',') + ' -> should be ' + live); continue; }
    const out = src.replace(phrase(), 'All ' + live + ' Formatho edge tools');
    const after = [...out.matchAll(phrase())].map((m) => m[1]);
    fs.writeFileSync(f, out);
    if (after.some((n) => n !== String(live))) { drift++; console.log('STILL-STALE ' + d); continue; }
    fixed++; changed.push(d);
    console.log('FIXED ' + d + ': ' + distinct.join(',') + ' -> ' + live);
  }
  console.log('--- summary: scanned ' + dirs.length + ' worker dirs; phrase present ' + withPhrase +
    '; already-correct ' + correct + '; ' + (checkOnly ? 'drift ' + drift : 'fixed ' + fixed + ', still-stale ' + drift) +
    '; no-phrase ' + noPhrase);
  if (!checkOnly && changed.length) console.log('CHANGED ' + changed.join(' '));
  process.exit(drift > 0 ? 1 : 0);
}
main();
