// @ts-check
/**
 * PAW Hook Bridge (thin client)
 *
 * @fileoverview `paw hook --<host> <event>`: thin client of resident daemon
 * (doc 10 §7). Read host hook payload from stdin, ask pawd to decide via
 * `hook.dispatch`, write pawd answer back; on daemon trouble write host
 * do-nothing output. Own no store, gate, or connector; daemon hold those. When no
 * pawd answers, or the one that does runs other code, start one and ask again.
 * Fails open: daemon failure, or any throw around the call, writes do-nothing
 * output and exits 0 — a host such as Copilot denies the tool call on any other
 * non-zero exit. Plain JavaScript, because `paw hook` loads it without a
 * TypeScript loader.
 *
 * @module @paw/cli/application/hook
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { parseArgs } from 'node:util';
import { askPawd } from '@paw/daemon/rpcClient';

/**
 * Host output that lets the tool call proceed untouched.
 */
const DO_NOTHING = { continue: true };

/**
 * Hosts a hook can name, as a flag.
 */
const HOSTS = /** @type {const} */ (['copilot', 'claude']);

/**
 * Host and event a `paw hook` command names.
 *
 * @param {string[]} words - Words after `hook`.
 * @returns {{ host: string, event: string }} Host key and canonical event.
 * @throws {Error} When no host flag names the event.
 */
export function hookRequest(words) {
  const { values } = parseArgs({
    args: words,
    strict: false,
    options: { copilot: { type: 'string' }, claude: { type: 'string' } },
  });
  for (const host of HOSTS) {
    const event = values[host];
    if (typeof event === 'string') {
      return { host, event };
    }
  }
  throw new Error('paw hook needs a host and event: paw hook --copilot "tool.pre"');
}

/**
 * Repository root a hook serves. Claude Code runs hooks in the directory Claude
 * last changed to and names the project in `CLAUDE_PROJECT_DIR`; every other host
 * runs them at the root.
 *
 * @param {string} host - Host key command name.
 * @param {string} cwd - Working directory of the hook.
 * @param {string | undefined} claudeProject - `CLAUDE_PROJECT_DIR`.
 * @returns {string} Project root for `claude` when named; otherwise the working directory.
 */
export function hookRoot(host, cwd, claudeProject) {
  return host === 'claude' && claudeProject ? claudeProject : cwd;
}

/**
 * Stdin/stdout seam. Injected in tests.
 *
 * @typedef {object} HookIo
 * @property {() => Promise<string>} readStdin - Read whole host payload.
 * @property {(text: string) => void} writeStdout - Emit host output.
 */

/**
 * What bridge need to make one call.
 *
 * @typedef {object} HookOptions
 * @property {string} host - Host key command name.
 * @property {string} event - Canonical event command name.
 * @property {string} socketPath - Daemon endpoint.
 * @property {string} tokenPath - Handshake token file.
 * @property {HookIo} io - Stdin/stdout seam.
 * @property {string} [install] - Id of this PAW checkout; omit to accept any pawd.
 * @property {() => Promise<void>} [start] - Bring a current pawd up; omit to ask once.
 * @property {(reason: string) => void} [warn] - Report a call that was not enforced, or not by current code.
 * @property {typeof askPawd} [ask] - RPC call; injected in tests.
 */

/**
 * Parse host payload. Non-object or malformed body resolve to empty object.
 *
 * @param {string} raw - Stdin text.
 * @returns {Record<string, unknown>} Payload object, or {}.
 */
function safePayload(raw) {
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Bridge one host hook invocation to daemon.
 *
 * @param {HookOptions} opts - Host, event, endpoint, io, and optional seams.
 * @returns {Promise<number>} Exit code — always 0; decision returned in writeStdout JSON.
 */
export async function runHook(opts) {
  const { host, event, install, start, warn = () => undefined, ask = askPawd } = opts;
  const payload = safePayload(await opts.io.readStdin());
  const send = (/** @type {boolean} */ acceptStale) =>
    ask(opts.socketPath, opts.tokenPath, 'hook.dispatch', { host, event, payload }, { install, acceptStale });
  let reply = await send(false);
  if (start !== undefined && (reply.kind === 'absent' || reply.kind === 'stale')) {
    await start();
    reply = await send(true);
  }
  if (reply.kind !== 'answer') {
    warn(`${reply.kind === 'failed' ? reply.reason : 'no pawd answers'} · allowed without enforcement`);
    opts.io.writeStdout(JSON.stringify(DO_NOTHING));
    return 0;
  }
  if (reply.stale) {
    warn('pawd runs other PAW code than this command · run paw daemon restart');
  }
  opts.io.writeStdout(JSON.stringify(reply.result ?? DO_NOTHING));
  return 0;
}

/**
 * Where {@link failOpen} writes host output and the reason it failed.
 *
 * @typedef {object} FailOpenIo
 * @property {(text: string) => void} writeStdout - Emit host output.
 * @property {(text: string) => void} writeStderr - Emit the failure reason.
 */

/**
 * Run one hook invocation so a throw never denies the host's tool call.
 *
 * @param {() => Promise<number>} run - The hook invocation.
 * @param {FailOpenIo} io - Output seam.
 * @returns {Promise<number>} The invocation's exit code; 0 after a throw, with do-nothing output on stdout and the reason on stderr.
 */
export async function failOpen(run, io) {
  try {
    return await run();
  } catch (err) {
    io.writeStderr(
      `paw hook: ${err instanceof Error ? err.message : String(err)} · allowed without enforcement\n`,
    );
    io.writeStdout(JSON.stringify(DO_NOTHING));
    return 0;
  }
}
