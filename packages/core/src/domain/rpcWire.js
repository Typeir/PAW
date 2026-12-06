// @ts-check
/**
 * PAW Enforcement RPC Wire
 *
 * @fileoverview The `pawd` local-socket contract: JSON-RPC 2.0 over
 * newline-delimited JSON, the transport hooks and the CLI use to reach the
 * resident daemon. Frames are NDJSON (doc 10 §5). Plain JavaScript, because
 * `paw hook` loads it without a TypeScript loader.
 *
 * Parser be allow-list, like {@link module:@paw/core/domain/liveWire}.
 * {@link parseFrame} build new frame from the envelope fields it recognise
 * and return null otherwise. It never return caller parsed object. Method
 * params stay opaque; connector allow-list them downstream.
 *
 * @module @paw/core/domain/rpcWire
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

/**
 * The one integer bump on any breaking change to method catalogue.
 */
export const RPC_PROTOCOL_VERSION = 1;

/**
 * The error codes pawd return: the standard JSON-RPC set plus PAW own, each
 * with a defined client action in the failure matrix (doc 10 §5, §10).
 */
export const RPC_ERROR = /** @type {const} */ ({
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  protocolTooOld: -32001,
  daemonStarting: -32002,
  secretLocked: -32003,
  roleUnbound: -32004,
});

/**
 * Method call await result.
 *
 * @typedef {object} RpcRequest
 * @property {'2.0'} jsonrpc - Protocol tag.
 * @property {number} id - Correlate response.
 * @property {string} method - Namespaced method name.
 * @property {unknown} [params] - Opaque method parameters.
 */

/**
 * One-way event, no response (the daemon `daemon.subscribe` stream).
 *
 * @typedef {object} RpcNotification
 * @property {'2.0'} jsonrpc - Protocol tag.
 * @property {string} method - Namespaced event name.
 * @property {unknown} [params] - Opaque event payload.
 */

/**
 * Successful result for request id.
 *
 * @typedef {object} RpcSuccess
 * @property {'2.0'} jsonrpc - Protocol tag.
 * @property {number} id - Request this answers.
 * @property {unknown} result - Opaque result value.
 */

/**
 * Failure body.
 *
 * @typedef {object} RpcErrorBody
 * @property {number} code - A {@link RPC_ERROR} code.
 * @property {string} message - Human-readable reason.
 * @property {unknown} [data] - Optional structured detail.
 */

/**
 * Failure for request id.
 *
 * @typedef {object} RpcFailure
 * @property {'2.0'} jsonrpc - Protocol tag.
 * @property {number} id - Request this answers.
 * @property {RpcErrorBody} error - Failure body.
 */

/**
 * Any frame can cross wire.
 *
 * @typedef {RpcRequest | RpcNotification | RpcSuccess | RpcFailure} RpcFrame
 */

/**
 * Serialise frame to single NDJSON line, newline included.
 *
 * @param {RpcFrame} frame - Frame to send.
 * @returns {string} Line to write to socket.
 */
export function encodeFrame(frame) {
  return `${JSON.stringify(frame)}\n`;
}

/**
 * Split accumulated socket bytes into complete lines and trailing partial.
 * Caller keep `rest` and prepend next chunk to it.
 *
 * @param {string} buffer - Bytes received so far.
 * @returns {{ lines: string[]; rest: string }} Complete lines and remainder.
 */
export function splitFrames(buffer) {
  /** @type {string[]} */
  const lines = [];
  let rest = buffer;
  let nl = rest.indexOf('\n');
  while (nl !== -1) {
    lines.push(rest.slice(0, nl));
    rest = rest.slice(nl + 1);
    nl = rest.indexOf('\n');
  }
  return { lines, rest };
}

/**
 * Parse one NDJSON line into recognised frame, or null. Allow-list: only
 * envelope fields copied onto fresh object; caller parsed JSON never returned.
 *
 * @param {string} line - One NDJSON line, without terminator.
 * @returns {RpcFrame | null} Frame, or null when unrecognised or malformed.
 */
export function parseFrame(line) {
  /** @type {unknown} */
  let raw;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const f = /** @type {Record<string, unknown>} */ (raw);
  if (f.jsonrpc !== '2.0') {
    return null;
  }
  const id = typeof f.id === 'number' ? f.id : null;
  const method = typeof f.method === 'string' ? f.method : null;
  if (method !== null) {
    return id !== null
      ? { jsonrpc: '2.0', id, method, params: f.params }
      : { jsonrpc: '2.0', method, params: f.params };
  }
  if (id !== null && 'result' in f) {
    return { jsonrpc: '2.0', id, result: f.result };
  }
  if (id !== null && typeof f.error === 'object' && f.error !== null) {
    const e = /** @type {Record<string, unknown>} */ (f.error);
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: Number(e.code),
        message: String(e.message),
        ...('data' in e ? { data: e.data } : {}),
      },
    };
  }
  return null;
}

/**
 * Build request frame.
 *
 * @param {number} id - Correlation id.
 * @param {string} method - Namespaced method.
 * @param {unknown} [params] - Method parameters.
 * @returns {RpcRequest} Frame.
 */
export function rpcRequest(id, method, params) {
  return { jsonrpc: '2.0', id, method, params };
}

/**
 * Build success frame.
 *
 * @param {number} id - Request answered.
 * @param {unknown} result - Result value.
 * @returns {RpcSuccess} Frame.
 */
export function rpcSuccess(id, result) {
  return { jsonrpc: '2.0', id, result };
}

/**
 * Build failure frame.
 *
 * @param {number} id - Request answered.
 * @param {number} code - A {@link RPC_ERROR} code.
 * @param {string} message - Reason.
 * @param {unknown} [data] - Optional detail.
 * @returns {RpcFailure} Frame.
 */
export function rpcFailure(id, code, message, data) {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

/**
 * Build notification (event) frame.
 *
 * @param {string} method - Namespaced event name.
 * @param {unknown} [params] - Event payload.
 * @returns {RpcNotification} Frame.
 */
export function rpcNotification(method, params) {
  return { jsonrpc: '2.0', method, params };
}
