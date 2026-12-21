import type { PlaybackPlan, ReadAudioStream, ReadProbe, ReadVideoStream } from './types';

const NATIVE_CONTAINERS = new Set(['mov', 'mp4', 'm4a', '3gp', '3g2', 'mj2', 'matroska', 'webm', 'ogg', 'mp3', 'wav', 'flac', 'aac']);

const NATIVE_VIDEO_CODECS = new Set(['h264', 'hevc', 'vp8', 'vp9', 'av1']);
const NATIVE_AUDIO_CODECS = new Set(['aac', 'mp3', 'vorbis', 'opus', 'flac']);

const COMPAT_VIDEO_CODECS = new Set([
	'h264',
	'hevc',
	'mpeg1video',
	'mpeg2video',
	'mpeg4',
	'msmpeg4v1',
	'msmpeg4v2',
	'msmpeg4v3',
	'msmpeg4',
	'wmv1',
	'wmv2',
	'wmv3',
	'vc1',
	'prores',
	'flv',
	'flv1',
	'mjpeg',
	'h263',
	'h263p'
]);

const COMPAT_AUDIO_CODECS = new Set([
	'aac',
	'mp3',
	'mp2',
	'mp1',
	'vorbis',
	'opus',
	'flac',
	'alac',
	'wmav1',
	'wmav2',
	'wmapro',
	'wmalossless',
	'ape',
	'ac3',
	'eac3',
	'dca',
	'dts',
	'amrnb',
	'amr_nb',
	'amrwb',
	'amr_wb'
]);

const COMPAT_AUDIO_PREFIXES = ['pcm_', 'adpcm_'];

export function isNativeContainer(name: string): boolean {
	return name
		.toLowerCase()
		.split(',')
		.some((part) => NATIVE_CONTAINERS.has(part.trim()));
}

export function isNativeVideo(stream: ReadVideoStream): boolean {
	const codec = stream.codec.toLowerCase();
	if (!NATIVE_VIDEO_CODECS.has(codec)) return false;
	if (codec === 'h264') {
		// The browser H.264 decoder is 8-bit 4:2:0 only. High 10 / 4:2:2 /
		// 4:4:4 and other profiles use the compatibility decoder instead.
		const pixFmt = stream.pixFmt.toLowerCase();
		return (
			stream.bitDepth <= 8 &&
			(pixFmt === 'yuv420p' || pixFmt === 'yuvj420p' || pixFmt === 'nv12')
		);
	}
	return true;
}

export function isNativeAudio(stream: ReadAudioStream): boolean {
	const codec = stream.codec.toLowerCase();
	if (NATIVE_AUDIO_CODECS.has(codec)) return true;
	return codec.startsWith('pcm_') && !codec.startsWith('adpcm_');
}

export function isCompatVideo(stream: ReadVideoStream): boolean {
	return COMPAT_VIDEO_CODECS.has(stream.codec.toLowerCase());
}

export function isCompatAudio(stream: ReadAudioStream): boolean {
	const codec = stream.codec.toLowerCase();
	return (
		COMPAT_AUDIO_CODECS.has(codec) ||
		COMPAT_AUDIO_PREFIXES.some((prefix) => codec.startsWith(prefix))
	);
}

function streamLabel(stream: { codec: string; codecLongName: string }): string {
	return stream.codecLongName || stream.codec;
}

function firstTrack<T extends { default: boolean }>(tracks: T[]): T | null {
	return tracks.find((track) => track.default) ?? tracks[0] ?? null;
}

function isHdr(stream: ReadVideoStream): boolean {
	return (
		stream.bitDepth > 8 ||
		['bt2020', 'bt2020nc', 'bt2020c'].includes(stream.colorSpace.toLowerCase()) ||
		['pq', 'smpte2084', 'arib-std-b67', 'hlg'].includes(stream.colorTransfer.toLowerCase())
	);
}

function compatPlan(
	probe: ReadProbe,
	video: ReadVideoStream | null,
	audio: ReadAudioStream | null,
	force: boolean
): PlaybackPlan {
	const warnings: string[] = [];
	const container = probe.format.longName || probe.format.name;
	const containerNative = isNativeContainer(probe.format.name);
	const videoCompat = video ? isCompatVideo(video) : true;
	const audioCompat = audio ? isCompatAudio(audio) : true;

	if (!video && !audio) {
		return {
			engine: 'unplayable',
			video,
			audio,
			videoIndex: null,
			audioIndex: null,
			warnings,
			reason: 'This file has no audio or video stream that can be played.'
		};
	}

	if (!videoCompat) {
		// A file can still use native video without sound when only its audio
		// is unsupported, but native video cannot rescue a container/decoder
		// the browser does not support.
		if (!force && containerNative && video && isNativeVideo(video)) {
			if (audio) {
				warnings.push(
					`Audio track (${streamLabel(audio)}) is not supported by the browser or the compatibility engine. Playing video without sound.`
				);
			}
			return {
				engine: 'native',
				video,
				audio,
				videoIndex: video.index,
				audioIndex: null,
				warnings,
				reason: ''
			};
		}
		const label = video ? streamLabel(video) : 'this video';
		const reason = video
			? `Video codec ${label} in ${container || 'this container'} cannot be decoded by the browser or the compatibility engine.`
			: 'No playable video stream was found.';
		if (video) warnings.push(reason);
		return {
			engine: 'unplayable',
			video,
			audio,
			videoIndex: null,
			audioIndex: null,
			warnings,
			reason
		};
	}

	if (!audio && !video) {
		return {
			engine: 'unplayable',
			video,
			audio,
			videoIndex: null,
			audioIndex: null,
			warnings,
			reason: 'No playable stream was found.'
		};
	}

	let playAudio = audio !== null;
	if (audio && !audioCompat) {
		playAudio = false;
		if (video) {
			warnings.push(
				`Audio track (${streamLabel(audio)}) is not supported by the browser or the compatibility engine. Playing without sound.`
			);
		}
	}

	if (!video && audio && !audioCompat) {
		const reason = `Audio codec ${streamLabel(audio)} cannot be decoded by the browser or the compatibility engine.`;
		return {
			engine: 'unplayable',
			video,
			audio,
			videoIndex: null,
			audioIndex: null,
			warnings: [...warnings, reason],
			reason
		};
	}

	if (video && isHdr(video)) {
		warnings.push('HDR or high-bit-depth video is converted to 8-bit SDR during compatibility playback.');
	}
	if (playAudio && audio && audio.channels > 2) {
		warnings.push('Surround audio is downmixed to stereo during compatibility playback.');
	}

	return {
		engine: 'compat',
		video,
		audio,
		videoIndex: video?.index ?? null,
		audioIndex: playAudio && audio ? audio.index : null,
		warnings,
		reason: ''
	};
}

/**
 * Decide between native playback, the WASM compatibility pipeline, or a
 * clear failure. `forceCompat` is used when native playback fails at runtime
 * despite passing the capability checks.
 */
export function planPlayback(probe: ReadProbe, options: { forceCompat?: boolean } = {}): PlaybackPlan {
	const video = firstTrack(probe.video.filter((stream) => !stream.attachedPic));
	const audio = firstTrack(probe.audio);
	const warnings: string[] = [];

	if (!video && !audio) {
		return {
			engine: 'unplayable',
			video,
			audio,
			videoIndex: null,
			audioIndex: null,
			warnings,
			reason: 'This file has no audio or video stream that can be played.'
		};
	}

	if (!options.forceCompat) {
		const containerNative = isNativeContainer(probe.format.name);
		const nativeVideo = !video || (containerNative && isNativeVideo(video));
		const nativeAudio = !audio || (containerNative && isNativeAudio(audio));

		if (nativeVideo && nativeAudio) {
			return {
				engine: 'native',
				video,
				audio,
				videoIndex: video?.index ?? null,
				audioIndex: audio?.index ?? null,
				warnings,
				reason: ''
			};
		}
	}

	return compatPlan(probe, video, audio, !!options.forceCompat);
}

export function probeDuration(probe: ReadProbe, video: ReadVideoStream | null, audio: ReadAudioStream | null): number {
	if (Number.isFinite(probe.format.duration) && probe.format.duration > 0) return probe.format.duration;
	const candidates = [video?.duration ?? 0, audio?.duration ?? 0].filter((value) => value > 0);
	return candidates.length > 0 ? Math.max(...candidates) : 0;
}
