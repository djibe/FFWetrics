/**
 * Browser capability detection.
 *
 * The metrics core relies on WebAssembly threads, which the MVP only supports
 * in Chromium-based browsers. Detection is a plain user-agent check so it stays
 * deterministic; the optional `userAgent` argument keeps it testable outside a
 * browser.
 */

const CHROMIUM_UA = /(?:Chrome|Chromium|CriOS)\//i;

function currentUserAgent(): string | null {
	if (typeof navigator === 'undefined') return null;
	return navigator.userAgent ?? '';
}

/** True for Chrome, Edge, Brave, Opera, Vivaldi and other Chromium browsers. */
export function isChromium(userAgent: string = currentUserAgent() ?? ''): boolean {
	return CHROMIUM_UA.test(userAgent);
}

/**
 * Returns `true` when the current browser is supported. Unknown environments
 * (no `navigator`, e.g. prerendering) and empty user agents are treated as
 * supported so the notice never appears outside a real, identifiable browser.
 */
export function isSupportedBrowser(userAgent?: string): boolean {
	const value = userAgent ?? currentUserAgent();
	if (value === null || value === '') return true;
	return isChromium(value);
}
