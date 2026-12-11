export const MIN_ZOOM = 1;
export const MAX_ZOOM = 8;

export interface Size {
	width: number;
	height: number;
}

export interface Point {
	x: number;
	y: number;
}

export interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Shared zoom state: a scale plus a focus point in normalised content coordinates (0..1). */
export interface ZoomState {
	scale: number;
	focus: Point;
}

export interface Transform {
	tx: number;
	ty: number;
	scale: number;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

/**
 * Rect where the video content lands inside a pane using `object-fit: contain`.
 * Returns the whole pane when the video dimensions are not known yet.
 */
export function contentBox(video: Size, pane: Size): Box {
	if (video.width <= 0 || video.height <= 0 || pane.width <= 0 || pane.height <= 0) {
		return { x: 0, y: 0, width: Math.max(0, pane.width), height: Math.max(0, pane.height) };
	}

	const videoAspect = video.width / video.height;
	const paneAspect = pane.width / pane.height;
	let width: number;
	let height: number;

	if (videoAspect >= paneAspect) {
		width = pane.width;
		height = pane.width / videoAspect;
	} else {
		height = pane.height;
		width = pane.height * videoAspect;
	}

	return {
		x: (pane.width - width) / 2,
		y: (pane.height - height) / 2,
		width,
		height
	};
}

export function clampZoom(scale: number): number {
	if (!Number.isFinite(scale)) return MIN_ZOOM;
	return clamp(scale, MIN_ZOOM, MAX_ZOOM);
}

/**
 * Keep the focus point inside the content so panning never reveals empty space.
 * When the scaled content is narrower/shorter than the pane the axis is centred.
 */
export function clampFocus(state: ZoomState, video: Size, pane: Size): ZoomState {
	const scale = clampZoom(state.scale);
	const box = contentBox(video, pane);

	const halfX = box.width > 0 ? pane.width / (2 * box.width * scale) : 0.5;
	const halfY = box.height > 0 ? pane.height / (2 * box.height * scale) : 0.5;

	const focusX = halfX >= 0.5 ? 0.5 : clamp(state.focus.x, halfX, 1 - halfX);
	const focusY = halfY >= 0.5 ? 0.5 : clamp(state.focus.y, halfY, 1 - halfY);

	return { scale, focus: { x: focusX, y: focusY } };
}

/**
 * CSS transform (with `transform-origin: 0 0`) that centres the normalised focus
 * point inside the pane at the given scale.
 */
export function transformFor(state: ZoomState, video: Size, pane: Size): Transform {
	const scale = clampZoom(state.scale);
	const focus = clampFocus({ scale, focus: state.focus }, video, pane).focus;
	const box = contentBox(video, pane);

	const originX = box.x + focus.x * box.width;
	const originY = box.y + focus.y * box.height;

	return {
		tx: pane.width / 2 - originX * scale,
		ty: pane.height / 2 - originY * scale,
		scale
	};
}

/** Zoom to `nextScale` while keeping the content point under `pointer` fixed. */
export function zoomAt(
	state: ZoomState,
	video: Size,
	pane: Size,
	pointer: Point,
	nextScale: number
): ZoomState {
	const scale = clampZoom(nextScale);
	const box = contentBox(video, pane);
	const focusX = box.width > 0 ? (pointer.x - box.x) / box.width : 0.5;
	const focusY = box.height > 0 ? (pointer.y - box.y) / box.height : 0.5;

	const nextFocus = {
		x: focusX + (pane.width / 2 - pointer.x) / Math.max(box.width * scale, 1e-6),
		y: focusY + (pane.height / 2 - pointer.y) / Math.max(box.height * scale, 1e-6)
	};

	return clampFocus({ scale, focus: nextFocus }, video, pane);
}

/** Move the view by a drag delta in pane pixels (positive moves the image right/down). */
export function panBy(
	state: ZoomState,
	video: Size,
	pane: Size,
	dx: number,
	dy: number
): ZoomState {
	const scale = clampZoom(state.scale);
	const box = contentBox(video, pane);
	const focus = {
		x: state.focus.x - dx / Math.max(box.width * scale, 1e-6),
		y: state.focus.y - dy / Math.max(box.height * scale, 1e-6)
	};

	return clampFocus({ scale, focus }, video, pane);
}
