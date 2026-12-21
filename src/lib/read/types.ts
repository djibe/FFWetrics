export interface ReadFormatInfo {
	name: string;
	longName: string;
	duration: number;
	startTime: number;
	bitRate: number;
}

export interface ReadVideoStream {
	index: number;
	codec: string;
	codecLongName: string;
	profile: string;
	level: number;
	width: number;
	height: number;
	pixFmt: string;
	bitDepth: number;
	fps: number;
	duration: number;
	bitrate: number;
	rotation: number;
	sampleAspectRatio: number;
	displayAspectRatio: number;
	colorSpace: string;
	colorRange: string;
	colorPrimaries: string;
	colorTransfer: string;
	attachedPic: boolean;
	default: boolean;
	language: string;
	title: string;
}

export interface ReadAudioStream {
	index: number;
	codec: string;
	codecLongName: string;
	profile: string;
	sampleRate: number;
	channels: number;
	channelLayout: string;
	bitrate: number;
	duration: number;
	default: boolean;
	language: string;
	title: string;
}

export interface ReadProbe {
	ok: true;
	format: ReadFormatInfo;
	video: ReadVideoStream[];
	audio: ReadAudioStream[];
}

export interface ReadProbeFailure {
	ok: false;
	error: string;
}

export type PlaybackEngine = 'native' | 'compat' | 'unplayable';

export interface PlaybackPlan {
	engine: PlaybackEngine;
	video: ReadVideoStream | null;
	audio: ReadAudioStream | null;
	/** Index of the audio stream to decode, or null when playing silently. */
	audioIndex: number | null;
	videoIndex: number | null;
	warnings: string[];
	/** Why no playback engine can handle the file. */
	reason: string;
}

export interface NativePlaybackError {
	code: number;
	message: string;
}
