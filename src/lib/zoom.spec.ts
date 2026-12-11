import { describe, expect, it } from 'vitest';
import {
	clampFocus,
	clampZoom,
	contentBox,
	panBy,
	transformFor,
	zoomAt,
	type Size,
	type ZoomState
} from './zoom';

const pane: Size = { width: 160, height: 90 };
const wide: Size = { width: 1600, height: 900 };

describe('contentBox', () => {
	it('fills a pane with matching aspect ratio', () => {
		expect(contentBox(wide, pane)).toEqual({ x: 0, y: 0, width: 160, height: 90 });
	});

	it('pillarboxes narrower video', () => {
		const box = contentBox({ width: 400, height: 300 }, pane);
		expect(box).toEqual({ x: 20, y: 0, width: 120, height: 90 });
	});

	it('letterboxes wider video', () => {
		const box = contentBox({ width: 2100, height: 900 }, pane);
		expect(box.x).toBe(0);
		expect(box.width).toBe(160);
		expect(box.height).toBeCloseTo(68.5714, 4);
		expect(box.y).toBeCloseTo(10.7143, 4);
	});

	it('falls back to the pane before video metadata is known', () => {
		expect(contentBox({ width: 0, height: 0 }, pane)).toEqual({
			x: 0,
			y: 0,
			width: 160,
			height: 90
		});
	});
});

describe('clampZoom', () => {
	it('keeps zoom within bounds', () => {
		expect(clampZoom(0)).toBe(1);
		expect(clampZoom(2.5)).toBe(2.5);
		expect(clampZoom(64)).toBe(8);
		expect(clampZoom(Number.NaN)).toBe(1);
	});
});

describe('clampFocus', () => {
	it('centres the view at fit zoom', () => {
		const state = clampFocus({ scale: 1, focus: { x: 0.1, y: 0.9 } }, wide, pane);
		expect(state.focus).toEqual({ x: 0.5, y: 0.5 });
	});

	it('limits panning to the scaled content', () => {
		const low = clampFocus({ scale: 2, focus: { x: 0.1, y: 0.1 } }, wide, pane);
		const high = clampFocus({ scale: 2, focus: { x: 0.9, y: 0.9 } }, wide, pane);
		expect(low.focus).toEqual({ x: 0.25, y: 0.25 });
		expect(high.focus).toEqual({ x: 0.75, y: 0.75 });
	});

	it('allows no horizontal pan when the content is pillarboxed', () => {
		const state = clampFocus(
			{ scale: 1, focus: { x: 0.2, y: 0.5 } },
			{ width: 400, height: 300 },
			pane
		);
		expect(state.focus.x).toBe(0.5);
	});
});

describe('transformFor', () => {
	it('is the identity at fit zoom', () => {
		expect(transformFor({ scale: 1, focus: { x: 0.5, y: 0.5 } }, wide, pane)).toEqual({
			tx: 0,
			ty: 0,
			scale: 1
		});
	});

	it('scales around the centred focus point', () => {
		expect(transformFor({ scale: 2, focus: { x: 0.5, y: 0.5 } }, wide, pane)).toEqual({
			tx: -80,
			ty: -45,
			scale: 2
		});
	});
});

describe('zoomAt', () => {
	it('keeps the content under the pointer fixed', () => {
		const pointer = { x: 40, y: 30 };
		const state = zoomAt({ scale: 1, focus: { x: 0.5, y: 0.5 } }, wide, pane, pointer, 2);

		expect(state.scale).toBe(2);
		expect(state.focus.x).toBeCloseTo(0.375, 6);
		expect(state.focus.y).toBeCloseTo(0.416667, 6);

		const transform = transformFor(state, wide, pane);
		const contentPoint = { x: 0.25, y: 1 / 3 };
		const screenX = contentPoint.x * pane.width * state.scale + transform.tx;
		const screenY = contentPoint.y * pane.height * state.scale + transform.ty;
		expect(screenX).toBeCloseTo(pointer.x, 6);
		expect(screenY).toBeCloseTo(pointer.y, 6);
	});

	it('clamps the focus at the pane edge', () => {
		const state = zoomAt({ scale: 1, focus: { x: 0.5, y: 0.5 } }, wide, pane, { x: 0, y: 0 }, 2);
		expect(state.focus).toEqual({ x: 0.25, y: 0.25 });
	});
});

describe('panBy', () => {
	it('moves the shared focus in content coordinates', () => {
		const state = panBy({ scale: 2, focus: { x: 0.5, y: 0.5 } }, wide, pane, 16, 9);
		expect(state.focus.x).toBeCloseTo(0.45, 6);
		expect(state.focus.y).toBeCloseTo(0.45, 6);
	});

	it('stops at the content edges', () => {
		const state = panBy({ scale: 2, focus: { x: 0.5, y: 0.5 } }, wide, pane, 1000, 1000);
		const clamped: ZoomState = { scale: 2, focus: { x: 0.25, y: 0.25 } };
		expect(state).toEqual(clamped);
	});
});
