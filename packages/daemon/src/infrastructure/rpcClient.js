// @ts-check
/**
 * PAW daemon client.
 *
 * @fileoverview One JSON-RPC round trip to resident daemon (doc 10 §7): read
 * handshake token, connect, `connect` then method, resolve an outcome. Nothing
 * rejects, so no daemon failure can break a hook. A caller that names its PAW
 * checkout gets no answer from a pawd that runs other or older code:
 * {@link askPawd} stops that pawd on the same connection and says so.
 *
 * Live in daemon package beside endpoint addressing so every driving adapter —
 * cli, tui — share one client. `connect` and `readToken` inject so every branch
 * test without pipe. Plain JavaScript, because `paw hook` loads it without a
 * TypeScript loader.
 *
 * @module @paw/daemon/rpcClient
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { readFileSync } from 'node:fs';
import { connect as netConnect } from 'node:net';
import {
  RPC_PROTOCOL_VERSION,
  encodeFrame,
  parseFrame,
  rpcRequest,
  splitFrames,
} from '@paw/core/rpcWire';

/**
 * Give-up deadline for daemon round trip. A `tool.post` run project's real gates
 * inside pawd — first run compile gate modules and one shell out to `tsc`, so 2s
 * failed open on real repo while block still compute. Sized to sit under tightest
 * host hook budget (pre-tool, ~10s) so client still fail open before host kill
 * hook, never after.
 */
const DEFAULT_TIMEOUT_MS = 8000;

/**
 * Injectable seam for testing.
 *
 * @typedef {object} RpcCallDeps
 * @property {(path: string) => import('node:net').Socket} [connect] - Open socket; default `node:net`.
 * @property {(path: string) => string} [readToken] - Read handshake token; default read file.
 * @property {number} [timeoutMs] - Give-up deadline; default 8s.
 */

/**
 * Which pawd a caller accepts.
 *
 * @typedef {object} PawdDemand
 * @property {string} [install] - Id of the caller's PAW checkout; omit to accept any pawd.
 * @property {boolean} [acceptStale] - Take the answer of a pawd that runs other code, marked stale; default false.
 */

/**
 * What came of one call.
 *
 * `answer`: the method's result; `stale` when the pawd runs other code.
 * `stale`: the pawd runs other code and was told to stop; the method did not run.
 * `absent`: no token, no connection, a refused handshake, or a dropped connection.
 * `failed`: the pawd is there, and the call timed out or faulted.
 *
 * @typedef {{ kind: 'answer', result: unknown, stale: boolean }
 *   | { kind: 'stale' }
 *   | { kind: 'absent' }
 *   | { kind: 'failed', reason: string }} PawdReply
 */

/**
 * Whether a pawd's greeting says it runs the current code of a checkout. A pawd
 * from before this check sends no `code`.
 *
 * @param {unknown} hello - Result of `connect`.
 * @param {string} install - Id of the checkout.
 * @returns {boolean} True when the code is the checkout's and unchanged.
 */
function runsCurrentCode(hello, install) {
  const { code } = /** @type {{ code?: { install?: unknown, current?: unknown } }} */ (hello ?? {});
  return code?.install === install && code.current === true;
}

/**
 * Call one method on daemon.
 *
 * @param {string} socketPath - Daemon endpoint.
 * @param {string} tokenPath - Handshake token file.
 * @param {string} method - Method to call after handshake.
 * @param {unknown} params - Method parameters.
 * @param {RpcCallDeps & PawdDemand} [options] - Accepted pawd and injectable seam.
 * @returns {Promise<PawdReply>} What came of it; never rejects.
 */
export function askPawd(socketPath, tokenPath, method, params, options = {}) {
  return new Promise((resolve) => {
    /** @type {string} */
    let token;
    try {
      token = (options.readToken ?? ((p) => readFileSync(p, 'utf8').trim()))(tokenPath);
    } catch {
      resolve({ kind: 'absent' });
      return;
    }

    const socket = (options.connect ?? netConnect)(socketPath);
    let settled = false;
    /** @type {(reply: PawdReply) => void} */
    const finish = (reply) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(reply);
    };
    const timer = setTimeout(
      () => finish({ kind: 'failed', reason: 'pawd did not answer in time' }),
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );

    let buffer = '';
    let stale = false;
    /** @type {'connect' | 'stop' | 'call'} */
    let stage = 'connect';
    const lost = () => finish({ kind: stage === 'stop' ? 'stale' : 'absent' });
    /** @type {(hello: unknown) => void} */
    const greet = (hello) => {
      stale = options.install !== undefined && !runsCurrentCode(hello, options.install);
      stage = stale && options.acceptStale !== true ? 'stop' : 'call';
      socket.write(
        encodeFrame(stage === 'stop' ? rpcRequest(2, 'daemon.stop', {}) : rpcRequest(2, method, params)),
      );
    };
    socket.setEncoding('utf8');
    socket.on('error', lost);
    socket.on('close', lost);
    socket.on('connect', () => {
      socket.write(
        encodeFrame(
          rpcRequest(1, 'connect', {
            token,
            protocolVersion: RPC_PROTOCOL_VERSION,
            client: { kind: 'hook', pid: process.pid },
          }),
        ),
      );
    });
    socket.on('data', (/** @type {string} */ chunk) => {
      buffer += chunk;
      const split = splitFrames(buffer);
      buffer = split.rest;
      for (const line of split.lines) {
        const frame = parseFrame(line);
        if (stage !== 'call' && (frame === null || 'error' in frame || stage === 'stop')) {
          lost();
        } else if (frame === null || 'error' in frame) {
          finish({ kind: 'failed', reason: frame?.error.message ?? 'pawd sent a malformed frame' });
        } else if ('result' in frame) {
          if (stage === 'connect') {
            greet(frame.result);
          } else {
            finish({ kind: 'answer', result: frame.result, stale });
          }
        }
      }
    });
  });
}

/**
 * Call one method on daemon, resolve result, or null on any failure.
 *
 * @param {string} socketPath - Daemon endpoint.
 * @param {string} tokenPath - Handshake token file.
 * @param {string} method - Method to call after handshake.
 * @param {unknown} params - Method parameters.
 * @param {RpcCallDeps} [deps] - Injectable seam.
 * @returns {Promise<unknown | null>} Result, or null when anything go wrong.
 */
export async function rpcCall(socketPath, tokenPath, method, params, deps = {}) {
  const reply = await askPawd(socketPath, tokenPath, method, params, deps);
  return reply.kind === 'answer' ? reply.result : null;
}
