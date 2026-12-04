import { describe, expect, test } from 'bun:test';
import { clampFabPoint, restingFabPoint, snapFabPoint } from '@/lib/reader/fab';

const SIZE = 56;
const EDGE = 14;

describe('reader fab position', () => {
  test('starts at the bottom-right corner, with the edge clearance', () => {
    expect(restingFabPoint({ width: 390, height: 700 }, SIZE, EDGE)).toEqual({
      x: 390 - SIZE - EDGE,
      y: 700 - SIZE - EDGE,
    });
  });

  test('a drag past an edge stops at the edge', () => {
    expect(clampFabPoint({ x: -120, y: -40 }, { width: 390, height: 700 }, SIZE, EDGE)).toEqual({
      x: EDGE,
      y: EDGE,
    });

    expect(clampFabPoint({ x: 999, y: 999 }, { width: 390, height: 700 }, SIZE, EDGE)).toEqual({
      x: 390 - SIZE - EDGE,
      y: 700 - SIZE - EDGE,
    });
  });

  test('a spot inside the area is kept as is', () => {
    expect(clampFabPoint({ x: 180, y: 300 }, { width: 390, height: 700 }, SIZE, EDGE)).toEqual({
      x: 180,
      y: 300,
    });
  });

  test('an area smaller than the button still gives one valid spot', () => {
    expect(restingFabPoint({ width: 40, height: 30 }, SIZE, EDGE)).toEqual({ x: EDGE, y: EDGE });
  });

  test('a released drag settles on the nearer side and keeps its height', () => {
    const area = { width: 390, height: 700 };

    expect(snapFabPoint({ x: 60, y: 320 }, area, SIZE, EDGE)).toEqual({ x: EDGE, y: 320 });
    expect(snapFabPoint({ x: 240, y: 320 }, area, SIZE, EDGE)).toEqual({
      x: 390 - SIZE - EDGE,
      y: 320,
    });
  });

  test('a snap also clamps the height inside the page', () => {
    expect(snapFabPoint({ x: 40, y: -80 }, { width: 390, height: 700 }, SIZE, EDGE)).toEqual({
      x: EDGE,
      y: EDGE,
    });
  });
});
