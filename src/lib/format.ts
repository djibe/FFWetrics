export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '—';
	const units = ['B', 'KB', 'MB', 'GB'];
	let value = bytes;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}
	return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function formatDuration(seconds: number, withHours = false): string {
	if (!Number.isFinite(seconds) || seconds <= 0) return '—';
	const total = Math.round(seconds);
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	if (withHours || h > 0) {
		return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
	}
	return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatSeconds(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) return '0.00s';
	return `${seconds.toFixed(2)}s`;
}

export function formatFps(fps: number): string {
	if (!Number.isFinite(fps) || fps <= 0) return '—';
	return `${fps.toFixed(fps % 1 === 0 ? 0 : 3)} fps`;
}

export function formatBitrate(bps: number): string {
	if (!Number.isFinite(bps) || bps <= 0) return '—';
	if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
	return `${Math.round(bps / 1000)} kbps`;
}

export function formatResolution(width?: number, height?: number): string {
	if (!width || !height) return '—';
	return `${width} × ${height}`;
}

export function formatMetricValue(value: number | null | undefined, digits = 2): string {
	if (value === null || value === undefined || !Number.isFinite(value)) return '—';
	return value.toFixed(digits);
}

export function formatMilliseconds(ms: number): string {
	if (!Number.isFinite(ms) || ms < 0) return '—';
	if (ms < 1000) return `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`;
	if (ms < 60_000) {
		const seconds = ms / 1000;
		return `${seconds.toFixed(seconds < 10 ? 2 : 1)} s`;
	}
	return formatDuration(ms / 1000);
}

/** "every frame" / "every 3rd frame", used by the sampling control and results. */
export function formatFrameInterval(step: number): string {
	if (!Number.isFinite(step) || step <= 1) return 'every frame';
	const value = Math.round(step);
	const mod100 = value % 100;
	const mod10 = value % 10;
	const suffix =
		mod100 >= 11 && mod100 <= 13
			? 'th'
			: mod10 === 1
				? 'st'
				: mod10 === 2
					? 'nd'
					: mod10 === 3
						? 'rd'
						: 'th';
	return `every ${value}${suffix} frame`;
}

export function formatInt(value: number): string {
	if (!Number.isFinite(value)) return '—';
	return new Intl.NumberFormat('en-US').format(Math.round(value));
}

export function escapeCsv(value: string | number | null | undefined): string {
	if (value === null || value === undefined) return '';
	const text = String(value);
	if (/[",\n\r]/.test(text)) {
		return `"${text.replace(/"/g, '""')}"`;
	}
	return text;
}

export function downloadBlob(filename: string, blob: Blob): void {
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = filename;
	anchor.rel = 'noopener';
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadText(filename: string, text: string, type = 'text/plain'): void {
	downloadBlob(filename, new Blob([text], { type }));
}

export function truncateMiddle(value: string, max = 40): string {
	if (value.length <= max) return value;
	const head = Math.ceil((max - 1) / 2);
	const tail = Math.floor((max - 1) / 2);
	return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function pct(value: number, total: number): number {
	if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
	return Math.max(0, Math.min(100, (value / total) * 100));
}
