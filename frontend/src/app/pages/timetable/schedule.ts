// The arithmetic behind the week grid. Days are 0 (Sunday) to 6, times are minutes after midnight.
import type { TimetableEntry } from '../../core/models';

export const DAY = 1440;
export const STEP = 15;
/** Monday first, in the server's numbering. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface Block {
  entry: TimetableEntry;
  /** Position in the entries array. */
  index: number;
  /** Which side-by-side column it sits in, and how many share the space. */
  lane: number;
  lanes: number;
}

export interface Span {
  start: number;
  end: number;
}

export function snap(minutes: number): number {
  return Math.round(minutes / STEP) * STEP;
}

/** The blocks of one day, with overlapping ones placed side by side. */
export function layoutDay(entries: TimetableEntry[], day: number): Block[] {
  const blocks = entries
    .map((entry, index) => ({ entry, index, lane: 0, lanes: 1 }))
    .filter((b) => b.entry.day_of_week === day)
    .sort((a, b) => a.entry.start_minute - b.entry.start_minute || a.entry.id - b.entry.id);
  let cluster: Block[] = [];
  let clusterEnd = 0;
  let laneEnds: number[] = [];
  const close = () => cluster.forEach((b) => (b.lanes = laneEnds.length));
  for (const block of blocks) {
    if (block.entry.start_minute >= clusterEnd) {
      close();
      cluster = [];
      laneEnds = [];
    }
    const free = laneEnds.findIndex((end) => end <= block.entry.start_minute);
    block.lane = free < 0 ? laneEnds.length : free;
    laneEnds[block.lane] = block.entry.end_minute;
    clusterEnd = Math.max(clusterEnd, block.entry.end_minute);
    cluster.push(block);
  }
  close();
  return blocks;
}

/** The times of a day that no block covers. */
export function gaps(blocks: Block[]): Span[] {
  const out: Span[] = [];
  let covered = 0;
  for (const { entry } of blocks) {
    if (entry.start_minute > covered) out.push({ start: covered, end: entry.start_minute });
    covered = Math.max(covered, entry.end_minute);
  }
  if (covered < DAY) out.push({ start: covered, end: DAY });
  return out;
}
