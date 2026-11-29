/**
 * Undo history of the editor. It mixes two kinds of steps in the order they happened:
 * - a state (position and options, as a string) with what it was before and after, and
 * - an outside step that someone else can undo and redo by itself, here a stroke kept by the brush.
 */

type Entry = { outside: true } | { before: string; after: string };

/** What the caller has to do for a step: restore this state, or let the outside party step. */
export type HistoryStep = { state: string } | { outside: true };

const MAX_STEPS = 60;

export class TokenHistory {
  private past: Entry[] = [];
  private future: Entry[] = [];
  /** The state as last filed. */
  private filed = '';

  public get canUndo(): boolean {
    return this.past.length > 0;
  }

  public get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Starts over with the given state as the one to go back to. */
  public reset(state: string): void {
    this.past = [];
    this.future = [];
    this.filed = state;
  }

  /** Files the state as a step if it differs from what was filed last. */
  public file(state: string): void {
    if (state !== this.filed) {
      this.push({ before: this.filed, after: state });
      this.filed = state;
    }
  }

  /** Files a step made outside, after filing the current state so both keep their order. */
  public fileOutside(state: string): void {
    this.file(state);
    this.push({ outside: true });
  }

  /** Goes one step back. A change to `state` that was not filed yet counts as a step of its own. */
  public undo(state: string): HistoryStep | null {
    this.file(state);
    return this.step(this.past, this.future, 'before');
  }

  public redo(): HistoryStep | null {
    return this.step(this.future, this.past, 'after');
  }

  private push(entry: Entry): void {
    this.past.push(entry);
    this.future = [];
    if (this.past.length > MAX_STEPS) {
      this.past.shift();
    }
  }

  private step(from: Entry[], to: Entry[], side: 'before' | 'after'): HistoryStep | null {
    const entry = from.pop();
    if (!entry) {
      return null;
    }
    to.push(entry);
    if ('outside' in entry) {
      return entry;
    }
    this.filed = entry[side];
    return { state: entry[side] };
  }
}
