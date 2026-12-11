import { describe, expect, it, vi } from 'vitest';
import {
	THEME_MODES,
	THEME_STORAGE_KEY,
	cssColor,
	parseThemeMode,
	readStoredTheme,
	resolveTheme,
	writeStoredTheme
} from './theme';

describe('parseThemeMode', () => {
	it('accepts the explicit modes', () => {
		expect(parseThemeMode('light')).toBe('light');
		expect(parseThemeMode('dark')).toBe('dark');
		expect(parseThemeMode('system')).toBe('system');
	});

	it('falls back to system for missing or unknown values', () => {
		expect(parseThemeMode(null)).toBe('system');
		expect(parseThemeMode(undefined)).toBe('system');
		expect(parseThemeMode('')).toBe('system');
		expect(parseThemeMode('solarized')).toBe('system');
	});
});

describe('resolveTheme', () => {
	it('follows the OS preference in system mode', () => {
		expect(resolveTheme('system', true)).toBe('dark');
		expect(resolveTheme('system', false)).toBe('light');
	});

	it('ignores the OS preference when pinned', () => {
		expect(resolveTheme('dark', false)).toBe('dark');
		expect(resolveTheme('light', true)).toBe('light');
	});
});

describe('THEME_MODES', () => {
	it('matches the order of the header toggle', () => {
		expect(THEME_MODES).toEqual(['system', 'light', 'dark']);
	});
});

describe('cssColor', () => {
	it('passes literal colors through', () => {
		expect(cssColor('#22d3ee', '#000000')).toBe('#22d3ee');
	});

	it('uses the fallback when the DOM is unavailable', () => {
		expect(cssColor('var(--metric-vmaf)', '#0891b2')).toBe('#0891b2');
	});
});

describe('stored preference', () => {
	it('persists explicit modes and clears the key for system', () => {
		const entries = new Map<string, string>();
		const storage = {
			getItem: (key: string) => entries.get(key) ?? null,
			setItem: (key: string, value: string) => {
				entries.set(key, value);
			},
			removeItem: (key: string) => {
				entries.delete(key);
			}
		} as unknown as Storage;

		vi.stubGlobal('localStorage', storage);
		try {
			writeStoredTheme('dark');
			expect(entries.get(THEME_STORAGE_KEY)).toBe('dark');
			expect(readStoredTheme()).toBe('dark');

			writeStoredTheme('system');
			expect(entries.has(THEME_STORAGE_KEY)).toBe(false);
			expect(readStoredTheme()).toBe('system');
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
