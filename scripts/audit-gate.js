#!/usr/bin/env node
'use strict';
// Production dependency gate, run in CI as `npm run audit`.
//
// It is `npm audit --omit=dev` plus a short list of accepted advisories. A
// production advisory that is not on the list fails the gate. So does a list
// entry that npm no longer reports: once a dependency is bumped past an
// advisory, its entry has to be deleted here.
//
// Accepted 2026-12-24: the cheerio 1.2.0 tree. cheerio's newest release still
// requires domutils 3, css-what 6 and parse5 7, and forcing the patched majors
// breaks its selector engine (33 of 169 unit tests fail with
// `adapter.isTag is not a function`). These are denial-of-service issues in
// code that only sees the user's own Markdown through constant selectors, so
// the worst case is a slow or failed export. Revisit when cheerio releases a
// version on the patched majors.

const { execFileSync } = require('child_process');

const ACCEPTED = [
  // css-what 6.2.2, reached through cheerio-select and css-select
  'css-what:GHSA-4x64-245j-54h4',
  'css-what:GHSA-2xp8-p559-r942',
  'css-what:GHSA-9j36-46c5-8qff',
  // domutils 3.2.2, reached through cheerio, cheerio-select, css-select and htmlparser2
  'domutils:GHSA-42h4-gpjh-8xhf',
  'domutils:GHSA-qx47-vpjg-465w',
  'domutils:GHSA-f3vc-4w2g-4762',
  'domutils:GHSA-5pwf-qwq7-cwxj',
  'domutils:GHSA-pvqx-4ghw-x6gp',
  'domutils:GHSA-67qx-9g9r-35qr',
  // parse5 7.3.0, cheerio's separate copy
  'parse5:GHSA-wp8c-jm64-5g84',
];

/** Splits the advisories in an `npm audit --json` report into unaccepted and stale. */
function evaluate(report) {
  const reported = new Map();
  for (const [name, vulnerability] of Object.entries(report.vulnerabilities || {})) {
    for (const via of vulnerability.via || []) {
      if (typeof via === 'object') reported.set(`${name}:${via.url.split('/').pop()}`, via);
    }
  }
  const unaccepted = [...reported]
    .filter(([key]) => !ACCEPTED.includes(key))
    .map(([, advisory]) => advisory);
  const stale = ACCEPTED.filter((key) => !reported.has(key));
  return { unaccepted, stale };
}

function fail(summary) {
  console.error(`Production audit failed: ${summary}`);
  process.exit(1);
}

function main() {
  let output;
  try {
    output = execFileSync('npm', ['audit', '--omit=dev', '--json'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
      shell: process.platform === 'win32',
    });
  } catch (error) {
    if (error.status !== 1) fail(`npm audit could not run (exit ${error.status ?? error.code}).`);
    output = error.stdout; // Exit status 1 with a report on stdout means findings.
  }

  let report;
  try {
    report = JSON.parse(output);
  } catch {
    report = undefined;
  }
  if (!report || report.error || !report.metadata || !report.metadata.vulnerabilities) {
    fail('npm audit did not return a report.');
  }

  const { unaccepted, stale } = evaluate(report);
  for (const { name, severity, title, url } of unaccepted) {
    console.error(`  ${name} (${severity}) ${title} ${url}`);
  }
  for (const key of stale) {
    console.error(`  ${key} is on the accepted list but no longer reported; delete it from scripts/audit-gate.js`);
  }
  if (unaccepted.length > 0 || stale.length > 0) {
    fail(`${unaccepted.length} unaccepted, ${stale.length} stale accepted-list entries.`);
  }
  console.log(`Production audit passed: 0 unaccepted findings, ${ACCEPTED.length} accepted.`);
}

main();
