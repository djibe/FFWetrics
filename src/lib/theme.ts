export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'ffwetrics-theme';

/** Order of the options in the header toggle. */
export const THEME_MODES: readonly ThemeMode[] = ['system', 'light', 'dark'];

/** Page background per resolved theme; mirrors `--bg` in layout.css. */
export const THEME_BACKGROUNDS: Record<ResolvedTheme, string> = {
	light: '#f6f7fb',
	dark: '#06070b'
};

export const SYSTEM_THEME_QUERY = '(prefers-color-scheme: dark)';

export function parseThemeMode(value: string | null | undefined): ThemeMode {
	return value === 'light' || value === 'dark' ? value : 'system';
}

export function resolveTheme(mode: ThemeMode, systemDark: boolean): ResolvedTheme {
	if (mode === 'light') return 'light';
	if (mode === 'dark') return 'dark';
	return systemDark ? 'dark' : 'light';
}

export function systemPrefersDark(): boolean {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
	return window.matchMedia(SYSTEM_THEME_QUERY).matches;
}

export function readStoredTheme(): ThemeMode {
	if (typeof localStorage === 'undefined') return 'system';
	try {
		return parseThemeMode(localStorage.getItem(THEME_STORAGE_KEY));
	} catch {
		return 'system';
	}
}

export function writeStoredTheme(mode: ThemeMode): void {
	if (typeof localStorage === 'undefined') return;
	try {
		if (mode === 'system') {
			localStorage.removeItem(THEME_STORAGE_KEY);
		} else {
			localStorage.setItem(THEME_STORAGE_KEY, mode);
		}
	} catch {
		// Storage can be unavailable (private mode); the theme still applies for this visit.
	}
}

/**
 * Canvas-based charts (uPlot) cannot understand `var(--token)` colors, so series
 * colors are stored as CSS variables and resolved here at draw time.
 */
export function cssColor(value: string, fallback: string): string {
	if (!value.startsWith('var(')) return value || fallback;
	if (typeof document === 'undefined') return fallback;
	const token = value.slice(4, -1).trim();
	const resolved = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
	return resolved || fallback;
}
