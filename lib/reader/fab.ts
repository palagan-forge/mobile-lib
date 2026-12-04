export type FabArea = { width: number; height: number };
export type FabPoint = { x: number; y: number };

/**
 * Keeps the floating button fully inside the reading area, `edge` away from
 * every side. A drag that would leave the page is stopped at the border
 * instead of being allowed to hang half outside it, and an area smaller than
 * the button still leaves the top-left corner as the only valid spot.
 */
export function clampFabPoint(
  point: FabPoint,
  area: FabArea,
  size: number,
  edge: number
): FabPoint {
  const maxX = Math.max(edge, area.width - size - edge);
  const maxY = Math.max(edge, area.height - size - edge);

  return {
    x: Math.min(Math.max(point.x, edge), maxX),
    y: Math.min(Math.max(point.y, edge), maxY),
  };
}

/** Where the button starts before it is dragged: bottom-right of the area. */
export function restingFabPoint(area: FabArea, size: number, edge: number): FabPoint {
  return clampFabPoint(
    { x: area.width - size - edge, y: area.height - size - edge },
    area,
    size,
    edge
  );
}

/**
 * The button is magnetic: it only ever rests against the left or the right
 * edge of the page. A drag is free while the finger is down, then settles on
 * whichever side it was let go closer to, keeping the height it was dropped at.
 */
export function snapFabPoint(point: FabPoint, area: FabArea, size: number, edge: number): FabPoint {
  const clamped = clampFabPoint(point, area, size, edge);
  const left = edge;
  const right = Math.max(edge, area.width - size - edge);
  const center = clamped.x + size / 2;

  return { x: center < area.width / 2 ? left : right, y: clamped.y };
}
