import { describe, expect, it } from 'vitest';
import {
	isCompatAudio,
	isCompatVideo,
	isNativeAudio,
	isNativeContainer,
	isNativeVideo,
	planPlayback,
	probeDuration
} from './plan';
import type { ReadAudioStream, ReadProbe, ReadVideoStream } from './types';

function video(overrides: Partial<ReadVideoStream> = {}): ReadVideoStream {
	return {
		index: 0,
		codec: 'h264',
		codecLongName: 'H.264 / AVC',
		profile: 'High',
		level: 40,
		width: 1920,
		height: 1080,
		pixFmt: 'yuv420p',
		bitDepth: 8,
		fps: 30,
		duration: 10,
		bitrate: 4_000_000,
		rotation: 0,
		sampleAspectRatio: 1,
		displayAspectRatio: 16 / 9,
		colorSpace: 'bt709',
		colorRange: 'tv',
		colorPrimaries: 'bt709',
		colorTransfer: 'bt709',
		attachedPic: false,
		default: true,
		language: '',
		title: '',
		...overrides
	};
}

function audio(overrides: Partial<ReadAudioStream> = {}): ReadAudioStream {
	return {
		index: 1,
		codec: 'aac',
		codecLongName: 'AAC',
		profile: 'LC',
		sampleRate: 48000,
		channels: 2,
		channelLayout: 'stereo',
		bitrate: 128_000,
		duration: 10,
		default: true,
		language: '',
		title: '',
		...overrides
	};
}

function probe(
	formatName: string,
	videoStreams: ReadVideoStream[] = [],
	audioStreams: ReadAudioStream[] = []
): ReadProbe {
	return {
		ok: true,
		format: {
			name: formatName,
			longName: formatName,
			duration: 10,
			startTime: 0,
			bitRate: 5_000_000
		},
		video: videoStreams,
		audio: audioStreams
	};
}

describe('codec capability tables', () => {
	it('knows native containers', () => {
		expect(isNativeContainer('mov,mp4,m4a,3gp,3g2,mj2')).toBe(true);
		expect(isNativeContainer('matroska,webm')).toBe(true);
		expect(isNativeContainer('avi')).toBe(false);
		expect(isNativeContainer('mpegps')).toBe(false);
		expect(isNativeContainer('asf')).toBe(false);
	});

	it('keeps H.264 compatibility limited to 8-bit 4:2:0 for native playback', () => {
		expect(isNativeVideo(video())).toBe(true);
		expect(isNativeVideo(video({ pixFmt: 'yuv420p10le', bitDepth: 10, profile: 'High 10' }))).toBe(
			false
		);
		expect(isNativeVideo(video({ pixFmt: 'yuv422p', profile: 'High 4:2:2' }))).toBe(false);
		expect(isNativeVideo(video({ pixFmt: 'yuv444p', profile: 'High 4:4:4 Predictive' }))).toBe(false);
		expect(isNativeVideo(video({ codec: 'mpeg4', pixFmt: 'yuv420p' }))).toBe(false);
	});

	it('recognises native and compatibility audio codecs', () => {
		expect(isNativeAudio(audio())).toBe(true);
		expect(isNativeAudio(audio({ codec: 'mp3' }))).toBe(true);
		expect(isNativeAudio(audio({ codec: 'pcm_s16le' }))).toBe(true);
		expect(isNativeAudio(audio({ codec: 'alac' }))).toBe(false);
		expect(isNativeAudio(audio({ codec: 'wmav2' }))).toBe(false);
		expect(isNativeAudio(audio({ codec: 'ape' }))).toBe(false);
		expect(isNativeAudio(audio({ codec: 'adpcm_ms' }))).toBe(false);

		for (const codec of ['alac', 'wmav2', 'wmapro', 'ape', 'ac3', 'pcm_s24le', 'adpcm_ima_wav']) {
			expect(isCompatAudio(audio({ codec })), codec).toBe(true);
		}
		expect(isCompatAudio(audio({ codec: 'wavpack' }))).toBe(false);
	});

	it('recognises compatibility video codecs', () => {
		for (const codec of ['mpeg2video', 'mpeg4', 'msmpeg4v3', 'wmv3', 'vc1', 'prores', 'h264', 'hevc']) {
			expect(isCompatVideo(video({ codec })), codec).toBe(true);
		}
		expect(isCompatVideo(video({ codec: 'vp9' }))).toBe(false);
		expect(isCompatVideo(video({ codec: 'av1' }))).toBe(false);
	});
});

describe('planPlayback', () => {
	it('chooses native playback for a supported WebM', () => {
		const result = planPlayback(
			probe('matroska,webm', [video({ codec: 'vp9', codecLongName: 'Google VP9' })], [audio({ codec: 'opus' })])
		);
		expect(result.engine).toBe('native');
		expect(result.videoIndex).toBe(0);
		expect(result.audioIndex).toBe(1);
		expect(result.warnings).toEqual([]);
	});

	it('routes 10-bit H.264 to compatibility playback with an SDR notice', () => {
		const result = planPlayback(
			probe(
				'mov,mp4,m4a,3gp,3g2,mj2',
				[video({ pixFmt: 'yuv420p10le', bitDepth: 10, profile: 'High 10' })],
				[audio()]
			)
		);
		expect(result.engine).toBe('compat');
		expect(result.audioIndex).toBe(1);
		expect(result.warnings.join(' ')).toContain('8-bit SDR');
	});

	it('routes legacy containers to compatibility playback', () => {
		const result = planPlayback(
			probe('avi', [video({ codec: 'mpeg4', codecLongName: 'MPEG-4 part 2' })], [
				audio({ codec: 'mp3', codecLongName: 'MP3' })
			])
		);
		expect(result.engine).toBe('compat');
		expect(result.videoIndex).toBe(0);
		expect(result.audioIndex).toBe(1);
		expect(result.warnings).toEqual([]);
	});

	it('plays ALAC, WMA, PCM and Monkey’s Audio through compatibility playback', () => {
		for (const codec of ['alac', 'wmav2', 'pcm_s24le', 'ape']) {
			const result = planPlayback(probe('asf', [], [audio({ codec })]));
			expect(result.engine, codec).toBe('compat');
			expect(result.video).toBeNull();
			expect(result.audioIndex, codec).toBe(1);
		}
	});

	it('keeps Ogg Vorbis, WAV and FLAC native', () => {
		expect(planPlayback(probe('ogg', [], [audio({ codec: 'vorbis' })])).engine).toBe('native');
		expect(planPlayback(probe('wav', [], [audio({ codec: 'pcm_s16le' })])).engine).toBe('native');
		expect(planPlayback(probe('flac', [], [audio({ codec: 'flac' })])).engine).toBe('native');
	});

	it('keeps a compatible video but drops unsupported audio with a warning', () => {
		const result = planPlayback(
			probe('matroska,webm', [video({ codec: 'mpeg4' })], [audio({ codec: 'wavpack' })])
		);
		expect(result.engine).toBe('compat');
		expect(result.videoIndex).toBe(0);
		expect(result.audioIndex).toBeNull();
		expect(result.warnings.join(' ')).toContain('Audio track');
		expect(result.warnings.join(' ')).toContain('without sound');
	});

	it('reports an audio-only unsupported codec once and makes the file unplayable', () => {
		const result = planPlayback(
			probe('wv', [], [audio({ codec: 'wavpack', codecLongName: 'WavPack', channels: 1 })])
		);
		expect(result.engine).toBe('unplayable');
		expect(result.reason).toContain('WavPack');
		expect(result.warnings).toHaveLength(1);
		expect(result.warnings[0]).not.toContain('Playing without sound');
	});

	it('falls back to the compatibility engine when forced after a native failure', () => {
		const result = planPlayback(
			probe('mov,mp4,m4a,3gp,3g2,mj2', [video({ codec: 'hevc', codecLongName: 'HEVC' })], [audio()]),
			{ forceCompat: true }
		);
		expect(result.engine).toBe('compat');
		expect(result.videoIndex).toBe(0);
	});

	it('cannot force compatibility playback for native-only VP9', () => {
		const result = planPlayback(
			probe('matroska,webm', [video({ codec: 'vp9', codecLongName: 'Google VP9' })], [
				audio({ codec: 'opus' })
			]),
			{ forceCompat: true }
		);
		expect(result.engine).toBe('unplayable');
		expect(result.reason).toContain('Google');
	});

	it('ignores cover art when selecting video', () => {
		const result = planPlayback(
			probe(
				'flac',
				[video({ index: 0, codec: 'mjpeg', attachedPic: true, width: 500, height: 500 })],
				[audio({ index: 1, codec: 'flac' })]
			)
		);
		expect(result.video).toBeNull();
		expect(result.engine).toBe('native');
		expect(result.audioIndex).toBe(1);
	});

	it('downmixes surround audio with a notice in compatibility mode', () => {
		const result = planPlayback(probe('asf', [], [audio({ codec: 'ac3', channels: 6 })]));
		expect(result.engine).toBe('compat');
		expect(result.warnings.join(' ')).toContain('Surround audio');
	});

	it('reports files without playable streams', () => {
		const result = planPlayback(probe('data', [], []));
		expect(result.engine).toBe('unplayable');
		expect(result.reason).toContain('no audio or video');
	});
});

describe('probe helpers', () => {
	it('falls back to stream durations when the container duration is missing', () => {
		const value = probe('avi', [video({ duration: 12 })], [audio({ duration: 11 })]);
		value.format.duration = 0;
		expect(probeDuration(value, value.video[0] ?? null, value.audio[0] ?? null)).toBe(12);
	});
});
