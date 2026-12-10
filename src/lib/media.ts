import type { MediaItem } from './types';

const VIDEO_EXTENSIONS =
	/\.(mp4|m4v|mov|mkv|webm|avi|ts|m2ts|mts|flv|ogv|ogg|wmv|mpg|mpeg|3gp|mxf)$/i;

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
