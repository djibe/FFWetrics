/**
 * Runs the Lighthouse performance audit against the preview server and writes
 * the JSON report to `.lighthouse/` (mobile by default, `--desktop` for the
 * desktop preset).
 *
 * Uses CHROME_PATH when set, otherwise Playwright's bundled Chromium: a system
 * Chrome newer than Lighthouse supports can fail tracing with NO_NAVSTART.
 *
 * Usage: pnpm build && pnpm preview, then `node scripts/perf.mjs [--desktop]`.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from '@playwright/test';

const require = createRequire(import.meta.url);
const cli = require.resolve('lighthouse/cli/index.js');

const desktop = process.argv.includes('--desktop');
const url = process.env.BASE_URL ?? 'http://localhost:4173';
const outDir = '.lighthouse';
const outFile = `${outDir}/${desktop ? 'desktop' : 'mobile'}.json`;

mkdirSync(outDir, { recursive: true });

const env = { ...process.env };
if (!env.CHROME_PATH) {
	try {
		env.CHROME_PATH = chromium.executablePath();
	} catch {
		// Fall back to Lighthouse's own Chrome discovery.
	}
}

const args = [
	cli,
	url,
	'--only-categories=performance',
	'--chrome-flags=--headless=new',
	'--output=json',
	`--output-path=${outFile}`,
	'--quiet'
];
if (desktop) args.push('--preset=desktop');

const result = spawnSync(process.execPath, args, { stdio: 'inherit', env });
if (result.status !== 0) process.exit(result.status ?? 1);

const report = JSON.parse(readFileSync(outFile, 'utf8'));
const score = Math.round((report.categories?.performance?.score ?? 0) * 100);
const audit = (id) => report.audits?.[id]?.displayValue ?? 'n/a';
console.log(
	`${desktop ? 'Desktop' : 'Mobile'} performance: ${score} (FCP ${audit('first-contentful-paint')}, LCP ${audit('largest-contentful-paint')}, TBT ${audit('total-blocking-time')}, CLS ${audit('cumulative-layout-shift')}) → ${outFile}`
);
