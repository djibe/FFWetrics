import { describe, expect, it } from 'vitest';
import { isChromium, isSupportedBrowser } from '#lib/browser';

const CHROME_UA =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const EDGE_UA =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
const FIREFOX_UA =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:141.0) Gecko/20100101 Firefox/141.0';
const FIREFOX_IOS_UA =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/141.0 Mobile/15E148 Safari/605.1.15';
const SAFARI_UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

describe('isChromium', () => {
	it('recognises desktop Chromium browsers sharing the Chrome UA token', () => {
		expect(isChromium(CHROME_UA)).toBe(true);
		expect(isChromium(EDGE_UA)).toBe(true);
	});

	it('rejects Firefox and Safari', () => {
		expect(isChromium(FIREFOX_UA)).toBe(false);
		expect(isChromium(FIREFOX_IOS_UA)).toBe(false);
		expect(isChromium(SAFARI_UA)).toBe(false);
	});

	it('rejects an empty user agent', () => {
		expect(isChromium('')).toBe(false);
	});
});

describe('isSupportedBrowser', () => {
	it('treats Chromium browsers as supported', () => {
		expect(isSupportedBrowser(CHROME_UA)).toBe(true);
		expect(isSupportedBrowser(EDGE_UA)).toBe(true);
	});

	it('treats Firefox and Safari as unsupported', () => {
		expect(isSupportedBrowser(FIREFOX_UA)).toBe(false);
		expect(isSupportedBrowser(FIREFOX_IOS_UA)).toBe(false);
		expect(isSupportedBrowser(SAFARI_UA)).toBe(false);
	});

	it('fails open when the user agent is unknown', () => {
		expect(isSupportedBrowser('')).toBe(true);
	});
});
