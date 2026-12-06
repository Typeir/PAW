/**
 * PAW Gate Module
 *
 * @fileoverview Reads the `gate` export of an imported gate module. Shared by
 * the cold and the warm loader.
 *
 * @module @paw/adapters/gate/gateModule
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { QualityGate, ToolGate } from '@paw/core';
import { runnableToolGate } from './toolGate.js';

/**
 * Time limit of a tool in a hook, in milliseconds.
 */
export const HOOK_TOOL_MS = 5_000;

/**
 * Time limit of a tool no hook waits for, in milliseconds.
 */
export const PATIENT_TOOL_MS = 180_000;

/**
 * Gate a module exports.
 *
 * @param {unknown} module - Imported module.
 * @param {(gate: ToolGate) => number} timeoutMs - Time limit of a tool gate.
 * @returns {QualityGate | null} Runnable gate, or null when the module exports none.
 */
export function gateOf(
  module: unknown,
  timeoutMs: (gate: ToolGate) => number,
): QualityGate | null {
  const { gate } = module as { gate?: Partial<QualityGate & ToolGate> };
  if (typeof gate?.check === 'function') {
    return gate as QualityGate;
  }
  return gate?.tool === undefined
    ? null
    : runnableToolGate(gate as ToolGate, timeoutMs(gate as ToolGate));
}
