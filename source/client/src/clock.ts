import type { Color } from "../../server/src/chess";

/** Chess clock settings chosen before a game starts. */
export type TimeControl = {
  /** Starting time per player in ms, or null for no timer (unlimited). */
  initialMs: number | null;
  /** Extra ms added to a player's clock after each of their moves. */
  incrementMs: number;
};

export const NO_TIMER: TimeControl = { initialMs: null, incrementMs: 0 };

/**
 * Clock snapshot. `whiteMs`/`blackMs` are the remaining times as of
 * `updatedAt` (epoch ms); the `running` side keeps counting down from
 * there, so any viewer can render a live clock from one snapshot.
 * In multiplayer the host owns this state and sends it with every
 * room update — guests only display it (approximate sync is fine).
 */
export type ClockState = {
  whiteMs: number | null;
  blackMs: number | null;
  running: Color | null;
  updatedAt: number | null;
};

export function freshClock(tc: TimeControl, now = Date.now()): ClockState {
  return {
    whiteMs: tc.initialMs,
    blackMs: tc.initialMs,
    running: tc.initialMs === null ? null : "w",
    updatedAt: tc.initialMs === null ? null : now,
  };
}

export function stoppedClock(clock: ClockState): ClockState {
  return { ...clock, running: null, updatedAt: null };
}

/** Live remaining ms for one side, computed from a snapshot. */
export function remainingMs(
  clock: ClockState,
  color: Color,
  now = Date.now(),
): number | null {
  const base = color === "w" ? clock.whiteMs : clock.blackMs;
  if (base === null) return null;
  if (clock.running === color && clock.updatedAt !== null) {
    return Math.max(0, base - (now - clock.updatedAt));
  }
  return base;
}

/** "5:00", "0:07.3" under 20s so the final seconds are readable. */
export function formatClock(ms: number | null): string {
  if (ms === null) return "∞";
  const clamped = Math.max(0, ms);
  const totalSeconds = Math.floor(clamped / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (clamped < 20_000) {
    const tenths = Math.floor((clamped % 1000) / 100);
    return `${minutes}:${String(seconds).padStart(2, "0")}.${tenths}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function timeControlLabel(tc: TimeControl): string {
  if (tc.initialMs === null) return "No timer";
  const minutes = tc.initialMs / 60_000;
  const inc = tc.incrementMs > 0 ? ` +${tc.incrementMs / 1000}s` : "";
  return `${minutes} min${inc} per player`;
}

export const TIME_PRESETS: { value: string; label: string; minutes: number | null }[] = [
  { value: "none", label: "No timer", minutes: null },
  { value: "1", label: "1 min", minutes: 1 },
  { value: "3", label: "3 min", minutes: 3 },
  { value: "5", label: "5 min", minutes: 5 },
  { value: "10", label: "10 min", minutes: 10 },
  { value: "15", label: "15 min", minutes: 15 },
  { value: "30", label: "30 min", minutes: 30 },
];
