/**
 * PAW Parent Watch
 *
 * @fileoverview Stop the CLI when the process that launched it is gone. On
 * Windows a Git Bash wrapper killed by its shell never signals its native
 * node child, so the child polls its parent pid instead. A parent counts as
 * gone when the current parent pid differs from the one at start (posix
 * reparenting) or the original pid no longer exists (Windows keeps the stale
 * pid).
 *
 * @module @paw/cli/application/parentWatch
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

/**
 * How often the parent is checked, in milliseconds.
 */
export const PARENT_POLL_MS = 1_000;

/**
 * Signal a pid; `process.kill` shape.
 *
 * @callback KillFn
 * @param {number} pid - Process id.
 * @param {number} signal - Signal; 0 only probes.
 * @returns {boolean} True when the signal was delivered.
 */
export type KillFn = (pid: number, signal: number) => boolean;

/**
 * Whether a process exists. `EPERM` means it exists under another user.
 *
 * @param {number} pid - Process id.
 * @param {KillFn} kill - Signal function; `process.kill` in production.
 * @returns {boolean} True when the process exists.
 * @throws {Error} Any probe error other than `ESRCH` or `EPERM`.
 */
export function pidAlive(pid: number, kill: KillFn): boolean {
  try {
    return kill(pid, 0);
  } catch (err: unknown) {
    const code = (err as { code?: unknown }).code;
    if (code === 'ESRCH') {
      return false;
    }
    if (code === 'EPERM') {
      return true;
    }
    throw err;
  }
}

/**
 * Whether the launching parent is gone.
 *
 * @param {number} original - Parent pid at start.
 * @param {number} current - Parent pid now.
 * @param {(pid: number) => boolean} alive - Process-exists probe.
 * @returns {boolean} True when the parent changed or no longer exists.
 */
export function parentGone(
  original: number,
  current: number,
  alive: (pid: number) => boolean,
): boolean {
  return current !== original || !alive(original);
}

/**
 * What {@link watchParent} reads and calls.
 *
 * @interface ParentWatchSeams
 * @property {() => number} parentPid - Current parent pid.
 * @property {(pid: number) => boolean} alive - Process-exists probe.
 * @property {(tick: () => void, ms: number) => () => void} every - Start a repeating, non-blocking timer; returns its stop.
 * @property {(parent: number) => void} onGone - Called once with the original parent pid when it is gone.
 */
export interface ParentWatchSeams {
  parentPid(): number;
  alive(pid: number): boolean;
  every(tick: () => void, ms: number): () => void;
  onGone(parent: number): void;
}

/**
 * Poll the parent every {@link PARENT_POLL_MS} and call `onGone` once when it
 * is gone; polling stops then.
 *
 * @param {ParentWatchSeams} seams - Parent pid, probe, timer, and callback.
 * @returns {() => void} Stops the watch.
 */
export function watchParent(seams: ParentWatchSeams): () => void {
  const original = seams.parentPid();
  const stop = seams.every(() => {
    if (parentGone(original, seams.parentPid(), seams.alive)) {
      stop();
      seams.onGone(original);
    }
  }, PARENT_POLL_MS);
  return stop;
}

/**
 * Whether a CLI command stops with its parent. `__pawd` is spawned detached to
 * outlive the hook that started it; `__ensure` holds the autostart lock and
 * finishes when a host cuts that hook off.
 *
 * @param {string | undefined} command - First CLI word.
 * @returns {boolean} False for `__pawd` and `__ensure`.
 */
export function stopsWithParent(command: string | undefined): boolean {
  return command !== '__pawd' && command !== '__ensure';
}
