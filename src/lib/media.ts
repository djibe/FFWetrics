import { formatSeconds } from './format';
import type { MediaItem, ProbeInfo } from './types';

const VIDEO_EXTENSIONS =
	/\.(mp4|m4v|mov|mkv|webm|avi|ts|m2ts|mts|flv|ogv|ogg|wmv|mpg|mpeg|3gp|mxf)$/i;

/** Container durations can round by a frame; anything larger is a real mismatch. */
const MIN_LENGTH_TOLERANCE_SECONDS = 0.1;

export function isVideoFile(file: File): boolean {
	if (file.type.startsWith('video/')) return true;
	return VIDEO_EXTENSIONS.test(file.name);
}

export function createMediaItem(file: File): MediaItem {
	return {
		id:
			typeof crypto !== 'undefined' && 'randomUUID' in crypto
				? crypto.randomUUID()
				: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
		file,
		name: file.name,
		size: file.size,
		url: URL.createObjectURL(file),
		probeState: 'pending'
	};
}

export function fileSignature(file: File): string {
	return `${file.name}:${file.size}:${file.lastModified}`;
}

export function lengthTolerance(fps: number): number {
	if (!Number.isFinite(fps) || fps <= 0) return MIN_LENGTH_TOLERANCE_SECONDS;
	return Math.max(MIN_LENGTH_TOLERANCE_SECONDS, 1 / fps);
}

export function lengthWarning(source: ProbeInfo, encoded: ProbeInfo): string | null {
	if (!isUsableDuration(source.duration) || !isUsableDuration(encoded.duration)) {
		return null;
	}
	const delta = Math.abs(source.duration - encoded.duration);
	if (delta <= lengthTolerance(source.fps)) return null;

	const direction = encoded.duration < source.duration ? 'shorter' : 'longer';
	return `Encoded is ${formatSeconds(delta)} ${direction} than the source (${formatSeconds(source.duration)} vs ${formatSeconds(encoded.duration)}). Both must have the same length.`;
}

function isUsableDuration(seconds: number): boolean {
	return Number.isFinite(seconds) && seconds > 0;
}
