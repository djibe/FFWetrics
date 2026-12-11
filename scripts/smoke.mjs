import { chromium } from '@playwright/test';
import path from 'node:path';

const base = process.env.BASE_URL ?? 'http://localhost:4173';
const media = path.resolve('test-media');

const browser = await chromium.launch();
const context = await browser.newContext();
const page = await context.newPage();

const logs = [];
page.on('console', (msg) => logs.push(`[${msg.type()}] ${msg.text()}`));
page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));

function log(msg) {
	console.log(msg);
}

try {
	await page.goto(base, { waitUntil: 'domcontentloaded' });

	// Adding a file kicks off engine loading.
	await page.locator('input[type=file]').first().setInputFiles(path.join(media, 'source.mp4'));
	log('waiting for engine...');
	await page.waitForFunction(
		() => document.querySelector('.status')?.getAttribute('data-status') === 'ready',
		null,
		{ timeout: 120000 }
	);
	log('engine: ' + (await page.locator('.status .text').innerText()));

	// Wait for the source to be probed so the range is populated.
	await page.waitForFunction(
		() => {
			const input = document.querySelector('#trim-end');
			return input && Number(input.value) > 0;
		},
		null,
		{ timeout: 60000 }
	);
	await page.locator('input[type=file]').first().setInputFiles([
		path.join(media, 'encoded.mp4'),
		path.join(media, 'encoded-av1.mp4')
	]);

	const runButton = page.getByRole('button', { name: /run comparison/i });
	await runButton.waitFor({ state: 'visible' });
	if (!(await runButton.isEnabled())) {
		throw new Error('run button is disabled');
	}

	await runButton.click();
	log('waiting for chart...');
	await page.locator('.chart-wrap').waitFor({ state: 'visible', timeout: 180000 });

	// Encodes are analysed one at a time; wait for the second (AV1) to finish
	// so the table has both rows.
	await page.getByText('2 of 2 encoded videos scored').waitFor({ timeout: 240000 });

	const legend = await page.locator('.legend').innerText();
	log('legend: ' + legend.replace(/\n/g, ' | '));

	const table = await page.locator('table').innerText();
	log('table:\n' + table);

	const previewFrame = await page.locator('.scores').innerText();
	log('frame scores: ' + previewFrame.replace(/\n/g, ' | '));

	const values = await page.evaluate(() => {
		const cells = Array.from(document.querySelectorAll('td.metric.mean'));
		return cells.map((cell) => Number.parseFloat(cell.textContent ?? ''));
	});
	// Two encodes (H.264 + AV1) × three metrics.
	if (values.length !== 6 || values.some((value) => !Number.isFinite(value))) {
		throw new Error(`unexpected metric means: ${JSON.stringify(values)}`);
	}
	log('means (vmaf/psnr/ssim): ' + values.join(' / '));

	await page.screenshot({ path: 'test-media/smoke.png', fullPage: true });
	log('screenshot saved');
} catch (error) {
	console.error('SMOKE FAILED:', error.message);
	try {
		console.error('engine status:', await page.locator('.status').innerText());
		console.error('alerts:', await page.locator('.alert').allInnerTexts());
	} catch {
		// page may be gone
	}
	console.error(logs.join('\n'));
	process.exitCode = 1;
} finally {
	await browser.close();
}

if (logs.length) {
	console.log('--- console ---');
	console.log(logs.slice(-40).join('\n'));
}
