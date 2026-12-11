import {
	SYSTEM_THEME_QUERY,
	THEME_STORAGE_KEY,
	parseThemeMode,
	readStoredTheme,
	resolveTheme,
	systemPrefersDark,
	writeStoredTheme,
	type ResolvedTheme,
	type ThemeMode
} from './theme';

/**
 * Theme preference: `system` follows the OS and is the default; `light` and
 * `dark` are explicit overrides persisted in localStorage.
 *
 * The pre-paint script in app.html mirrors the stored preference so the first
 * paint already has the right `data-theme` on <html>.
 */
class ThemeStore {
	mode = $state<ThemeMode>('system');
	systemDark = $state(true);
	resolved = $derived(resolveTheme(this.mode, this.systemDark));

	constructor() {
		if (typeof window === 'undefined') return;
		this.systemDark = systemPrefersDark();
		this.mode = readStoredTheme();
		window.matchMedia(SYSTEM_THEME_QUERY).addEventListener('change', this.onSystemChange);
		window.addEventListener('storage', this.onStorage);
	}

	setMode(mode: ThemeMode): void {
		this.mode = mode;
		writeStoredTheme(mode);
	}

	private onSystemChange = (event: MediaQueryListEvent): void => {
		this.systemDark = event.matches;
	};

	private onStorage = (event: StorageEvent): void => {
		if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
		this.mode = parseThemeMode(event.newValue);
	};
}

export const theme = new ThemeStore();

export type { ResolvedTheme, ThemeMode };
