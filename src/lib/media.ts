import { formatInt, formatSeconds } from './format';
import type { MediaItem, ProbeInfo } from './types';

const VIDEO_EXTENSIONS =
	/\.(mp4|m4v|mov|mkv|webm|avi|ts|m2ts|mts|flv|ogv|ogg|wmv|mpg|mpeg|3gp|mxf)$/i;

/** Muxers can add or trim a single frame; anything larger is a real mismatch. */
const FRAME_COUNT_TOLERANCE = 1;

/** Container durations include audio padding; this is only a fallback. */
const DURATION_TOLERANCE_SECONDS = 0.5;

const FPS_EPSILON = 0.01;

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

export function lengthWarning(source: ProbeInfo, encoded: ProbeInfo): string | null {
	// Frame counts are the true video length and ignore audio/container padding.
	// Only use them when both probes report them and the frame rates agree.
	if (
		source.frames > 0 &&
		encoded.frames > 0 &&
		source.fps > 0 &&
		encoded.fps > 0 &&
		Math.abs(source.fps - encoded.fps) <= FPS_EPSILON
	) {
		const frameDelta = source.frames - encoded.frames;
		if (Math.abs(frameDelta) <= FRAME_COUNT_TOLERANCE) return null;

		const direction = frameDelta > 0 ? 'fewer' : 'more';
		return `Encoded has ${formatInt(Math.abs(frameDelta))} ${direction} frames than the source (${formatInt(encoded.frames)} vs ${formatInt(source.frames)}). Both must have the same length.`;
	}

	if (!isUsableDuration(source.duration) || !isUsableDuration(encoded.duration)) {
		return null;
	}
	const delta = Math.abs(source.duration - encoded.duration);
	if (delta <= DURATION_TOLERANCE_SECONDS) return null;

	const direction = encoded.duration < source.duration ? 'shorter' : 'longer';
	return `Encoded is ${formatSeconds(delta)} ${direction} than the source (${formatSeconds(source.duration)} vs ${formatSeconds(encoded.duration)}). Both must have the same length.`;
}

function isUsableDuration(seconds: number): boolean {
	return Number.isFinite(seconds) && seconds > 0;
}
