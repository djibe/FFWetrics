/**
 * Generates the static social/OG icons from `static/favicon.svg` and an inline
 * mockup of the app. Run with `node scripts/gen-seo-assets.mjs`.
 *
 * Outputs:
 *   static/favicon.ico        16/32/48 px
 *   static/apple-touch-icon.png  180 px, opaque
 *   static/og-image.png       1200 x 630
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = fileURLToPath(new URL('../', import.meta.url));
const staticDir = `${root}static`;
const faviconSvg = readFileSync(`${staticDir}/favicon.svg`, 'utf8');
const interFont = readFileSync(
	`${root}node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2`
).toString('base64');

const fontFace = `
	@font-face {
		font-family: 'Inter';
		src: url(data:font/woff2;base64,${interFont}) format('woff2');
		font-weight: 100 900;
		font-style: normal;
		font-display: block;
	}
`;

function iconPage(size, transparent, inset = 0) {
	const mark = inset
		? `<svg width="${size - inset * 2}" height="${size - inset * 2}" viewBox="0 0 64 64">${faviconSvg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')}</svg>`
		: `<svg width="${size}" height="${size}" viewBox="0 0 64 64">${faviconSvg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')}</svg>`;
	const background = transparent ? 'transparent' : '#06070b';
	return `<!doctype html><html><head><style>
		html, body { margin: 0; padding: 0; width: ${size}px; height: ${size}px; background: ${background}; }
		body { display: grid; place-items: center; }
		svg { display: block; }
	</style></head><body>${mark}</body></html>`;
}

/** Build a PNG-compressed .ico from rasterised sizes. */
function buildIco(images) {
	const header = Buffer.alloc(6);
	header.writeUInt16LE(0, 0);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(images.length, 4);

	let offset = 6 + 16 * images.length;
	const entries = images.map(({ size, buffer }) => {
		const entry = Buffer.alloc(16);
		entry.writeUInt8(size >= 256 ? 0 : size, 0);
		entry.writeUInt8(size >= 256 ? 0 : size, 1);
		entry.writeUInt8(0, 2);
		entry.writeUInt8(0, 3);
		entry.writeUInt16LE(1, 4);
		entry.writeUInt16LE(32, 6);
		entry.writeUInt32LE(buffer.length, 8);
		entry.writeUInt32LE(offset, 12);
		offset += buffer.length;
		return entry;
	});

	return Buffer.concat([header, ...entries, ...images.map((image) => image.buffer)]);
}

function lcg(seed) {
	let state = seed >>> 0;
	return () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 0x100000000;
	};
}

function chartPath(seed, base, noise, dipAt, dipDepth) {
	const random = lcg(seed);
	const points = [];
	const count = 170;
	for (let i = 0; i < count; i++) {
		const x = 44 + (i / (count - 1)) * 996;
		const dip = dipDepth * Math.exp(-Math.pow((i - dipAt) / 11, 2));
		const value = base + (random() - 0.5) * noise - dip;
		const y = 212 - ((value - 86) / 14) * 194;
		points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
	}
	return points.join(' ');
}

const ogHtml = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
	${fontFace}
	* { box-sizing: border-box; margin: 0; }
	html, body { width: 1200px; height: 630px; }
	body {
		font-family: 'Inter', 'Segoe UI', sans-serif;
		background:
			radial-gradient(900px 520px at 10% -10%, rgba(34, 211, 238, 0.14), transparent 62%),
			radial-gradient(760px 480px at 96% 4%, rgba(167, 139, 250, 0.14), transparent 62%),
			#06070b;
		color: #e8ebf4;
	}
	.og { height: 630px; padding: 46px 56px 40px; display: flex; flex-direction: column; }
	header { display: flex; align-items: center; justify-content: space-between; }
	.brand { display: flex; align-items: center; gap: 14px; }
	.brand svg { width: 52px; height: 52px; }
	.name { font-size: 30px; font-weight: 720; letter-spacing: -0.02em; }
	.tagline { margin-top: 2px; font-size: 14px; color: #5f687d; }
	.pill {
		padding: 9px 16px; border-radius: 999px; font-size: 14px; font-weight: 560;
		color: #67e8f9; background: rgba(34, 211, 238, 0.12); border: 1px solid rgba(34, 211, 238, 0.3);
	}
	h1 { margin-top: 26px; font-size: 52px; line-height: 1.06; letter-spacing: -0.03em; font-weight: 700; }
	h1 span { color: #22d3ee; }
	.sub { margin-top: 13px; font-size: 20px; color: #8a93a8; }
	.sub b { color: #c9d0e0; font-weight: 620; }
	.chart {
		margin-top: 24px; padding: 16px 18px 10px; border-radius: 16px;
		background: #0c0e14; border: 1px solid #1d2130;
		box-shadow: 0 30px 60px -40px rgba(0, 0, 0, 0.9);
	}
	.chart-head { display: flex; align-items: center; justify-content: space-between; }
	.chart-title { font-size: 12px; font-weight: 640; letter-spacing: 0.12em; color: #5f687d; }
	.legend { display: flex; gap: 18px; font-size: 13px; color: #8a93a8; }
	.legend span { display: inline-flex; align-items: center; gap: 7px; }
	.dot { width: 9px; height: 9px; border-radius: 50%; }
	.legend b { color: #e8ebf4; font-weight: 620; font-variant-numeric: tabular-nums; }
	svg.chart-svg { display: block; margin-top: 4px; }
	.axis { fill: #5f687d; font-size: 11px; font-family: 'Inter', sans-serif; }
	footer {
		margin-top: auto; padding-top: 16px; display: flex; align-items: center; gap: 10px;
		font-size: 13px; color: #5f687d;
	}
	footer span.dot-sep { width: 3px; height: 3px; border-radius: 50%; background: #2a3042; }
	footer .url { margin-left: auto; color: #8a93a8; font-weight: 560; }
</style>
</head>
<body>
	<div class="og">
		<header>
			<div class="brand">
				${faviconSvg}
				<div>
					<div class="name">FFWetrics</div>
					<div class="tagline">Perceptual video quality, measured locally</div>
				</div>
			</div>
			<div class="pill">100% local · no uploads</div>
		</header>
		<h1>See exactly what each encode <span>lost.</span></h1>
		<p class="sub">Frame-by-frame <b>VMAF</b>, <b>SSIMULACRA2 (fast)</b>, <b>PSNR</b>, <b>SSIM</b>, <b>MS-SSIM</b> and <b>XPSNR</b> — computed entirely in your browser.</p>
		<section class="chart">
			<div class="chart-head">
				<span class="chart-title">PER-FRAME VMAF</span>
				<div class="legend">
					<span><i class="dot" style="background:#22d3ee"></i>x264 · 6 Mbps <b>93.8</b></span>
					<span><i class="dot" style="background:#a78bfa"></i>AV1 · 4 Mbps <b>95.4</b></span>
				</div>
			</div>
			<svg class="chart-svg" width="1012" height="226" viewBox="0 0 1072 226" fill="none">
				<defs>
					<linearGradient id="area" x1="0" y1="20" x2="0" y2="212" gradientUnits="userSpaceOnUse">
						<stop stop-color="#22d3ee" stop-opacity="0.20" />
						<stop offset="1" stop-color="#22d3ee" stop-opacity="0" />
					</linearGradient>
				</defs>
				<g stroke="#1d2130" stroke-width="1">
					<line x1="44" y1="18" x2="1040" y2="18" />
					<line x1="44" y1="115" x2="1040" y2="115" />
					<line x1="44" y1="212" x2="1040" y2="212" />
				</g>
				<g class="axis">
					<text x="40" y="22" text-anchor="end">100</text>
					<text x="40" y="119" text-anchor="end">93</text>
					<text x="40" y="216" text-anchor="end">86</text>
					<text x="62" y="220" text-anchor="start">frame 0</text>
					<text x="1040" y="220" text-anchor="end">frame 1439</text>
				</g>
				<polygon fill="url(#area)" points="${chartPath(7, 93.6, 2.1, 74, 4.4)} 1040,212 44,212" />
				<polyline stroke="#a78bfa" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${chartPath(19, 95.2, 1.5, 118, 2.6)}" />
				<polyline stroke="#22d3ee" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" points="${chartPath(7, 93.6, 2.1, 74, 4.4)}" />
			</svg>
		</section>
		<footer>
			<span>FFmpeg 9.0.3</span><span class="dot-sep"></span>
			<span>libvmaf 3.2.0</span><span class="dot-sep"></span>
			<span>AV1 · HEVC · H.264 · VP9</span>
			<span class="url">ffwetrics.netlify.app</span>
		</footer>
	</div>
</body>
</html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function screenshot(html, width, height, transparent = false) {
	await page.setViewportSize({ width, height });
	await page.setContent(html, { waitUntil: 'load' });
	await page.evaluate(() => document.fonts.ready);
	return page.screenshot({ omitBackground: transparent, type: 'png' });
}

// Raster favicons, embedded in a single multi-size .ico.
const icoImages = [];
for (const size of [16, 32, 48]) {
	const buffer = await screenshot(iconPage(size, true), size, size, true);
	icoImages.push({ size, buffer });
}
writeFileSync(`${staticDir}/favicon.ico`, buildIco(icoImages));

// Opaque 180 px apple-touch-icon.
const touch = await screenshot(iconPage(180, false, 24), 180, 180, false);
writeFileSync(`${staticDir}/apple-touch-icon.png`, touch);

// 1200 x 630 social card.
const og = await screenshot(ogHtml, 1200, 630, false);
writeFileSync(`${staticDir}/og-image.png`, og);

await browser.close();

console.log('Wrote favicon.ico, apple-touch-icon.png and og-image.png');
