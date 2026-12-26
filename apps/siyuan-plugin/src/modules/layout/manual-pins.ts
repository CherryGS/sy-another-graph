/** Coordinates are fractions of the device-limited force extent. */
export type ManualPins = ReadonlyMap<string, readonly number[]>;
export interface PinStore {
  version: 1;
  pins: [string, readonly number[]][];
}

export function readPinStore(input: unknown): PinStore | null {
  if (
    !input ||
    typeof input !== "object" ||
    !("version" in input) ||
    input.version !== 1 ||
    !("pins" in input) ||
    !Array.isArray(input.pins)
  )
    return null;
  const pins = new Map<string, readonly number[]>();
  for (const item of input.pins) {
    if (!Array.isArray(item) || item.length !== 2) return null;
    const [id, point] = item;
    if (
      typeof id !== "string" ||
      !id.trim() ||
      id.length > 256 ||
      pins.has(id) ||
      !Array.isArray(point) ||
      (point.length !== 2 && point.length !== 3) ||
      !Array.from(point).every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
    )
      return null;
    pins.set(id, [...point]);
  }
  return { version: 1, pins: [...pins] };
}
