/**
 * PAW parent watch test.
 *
 * @fileoverview Cover {@link watchParent} and its probes: a gone parent is
 * reported once and polling stops; a live parent is left alone; `ESRCH` reads
 * as gone, `EPERM` as alive, anything else is rethrown; only `__pawd` outlives
 * its parent.
 *
 * @module @paw/cli/test/unit/parentWatch
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import {
  PARENT_POLL_MS,
  parentGone,
  pidAlive,
  stopsWithParent,
  watchParent,
} from '../../src/application/parentWatch.js';

/**
 * Error carrying an errno code, as `process.kill` throws.
 *
 * @param {string} code - Errno code.
 * @returns {Error} The error.
 */
function errno(code: string): Error {
  return Object.assign(new Error(code), { code });
}

/**
 * Manual timer: records the interval and fires ticks on demand.
 *
 * @returns {{ every: (tick: () => void, ms: number) => () => void; fire: () => void; ms: () => number; stopped: () => boolean }} Timer.
 */
function manualTimer() {
  let tick: (() => void) | null = null;
  let interval = 0;
  let stopped = false;
  return {
    every: (fn: () => void, ms: number) => {
      tick = fn;
      interval = ms;
      return () => {
        stopped = true;
      };
    },
    fire: () => {
      if (!stopped) {
        tick?.();
      }
    },
    ms: () => interval,
    stopped: () => stopped,
  };
}

describe('pidAlive', () => {
  it('is true when the probe signal is delivered', () => {
    expect(pidAlive(7, () => true)).toBe(true);
  });

  it('reads ESRCH as gone and EPERM as alive', () => {
    expect(pidAlive(7, () => { throw errno('ESRCH'); })).toBe(false);
    expect(pidAlive(7, () => { throw errno('EPERM'); })).toBe(true);
  });

  it('rethrows any other probe failure', () => {
    expect(() => pidAlive(7, () => { throw errno('EINVAL'); })).toThrow('EINVAL');
  });
});

describe('parentGone', () => {
  it('is false while the same parent lives', () => {
    expect(parentGone(10, 10, () => true)).toBe(false);
  });

  it('is true when the parent pid changed, as on posix reparenting', () => {
    expect(parentGone(10, 1, () => true)).toBe(true);
  });

  it('is true when the original parent no longer exists, as on Windows', () => {
    expect(parentGone(10, 10, () => false)).toBe(true);
  });
});

describe('watchParent', () => {
  it('reports a gone parent once, with its pid, and stops polling', () => {
    const timer = manualTimer();
    let alive = true;
    const gone: number[] = [];
    watchParent({
      parentPid: () => 42,
      alive: () => alive,
      every: timer.every,
      onGone: (pid) => gone.push(pid),
    });
    expect(timer.ms()).toBe(PARENT_POLL_MS);
    timer.fire();
    expect(gone).toEqual([]);
    alive = false;
    timer.fire();
    timer.fire();
    expect(gone).toEqual([42]);
    expect(timer.stopped()).toBe(true);
  });

  it('hands back a stop that ends polling', () => {
    const timer = manualTimer();
    const stop = watchParent({
      parentPid: () => 42,
      alive: () => false,
      every: timer.every,
      onGone: () => {
        throw new Error('must not fire after stop');
      },
    });
    stop();
    timer.fire();
    expect(timer.stopped()).toBe(true);
  });
});

describe('stopsWithParent', () => {
  it('lets only the detached daemon and its starter outlive their parent', () => {
    expect(stopsWithParent('__pawd')).toBe(false);
    expect(stopsWithParent('__ensure')).toBe(false);
    expect(stopsWithParent('swarm')).toBe(true);
    expect(stopsWithParent(undefined)).toBe(true);
  });
});
