/** Player clock: M:SS, or H:MM:SS for long files. */
export function formatClock(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
	const total = Math.floor(seconds);
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
	return `${m}:${String(s).padStart(2, '0')}`;
}

/** Clamp a requested seek target to the known duration. */
export function clampTime(value: number, duration: number): number {
	if (!Number.isFinite(value) || value < 0) return 0;
	if (Number.isFinite(duration) && duration > 0) return Math.min(value, duration);
	return value;
}

/** A display aspect ratio for a stream, falling back to the coded ratio. */
export function displaySize(
	width: number,
	height: number,
	sampleAspectRatio: number,
	rotation: number
): { width: number; height: number } {
	const safeWidth = Math.max(0, width);
	const safeHeight = Math.max(0, height);
	const sar = Number.isFinite(sampleAspectRatio) && sampleAspectRatio > 0 ? sampleAspectRatio : 1;
	const displayWidth = safeWidth * sar;
	const displayHeight = safeHeight;
	const quarter = ((Math.round(rotation / 90) % 4) + 4) % 4;
	const swap = quarter % 2 === 1;
	return swap
		? { width: displayHeight, height: displayWidth }
		: { width: displayWidth, height: displayHeight };
}
