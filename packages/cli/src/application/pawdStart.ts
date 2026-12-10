/**
 * PAW Daemon Startup
 *
 * @fileoverview Composition brings one resident enforcement daemon up for one
 * project root. Assemble the daemon's components once — violation store, warm
 * gate cache, exempt-tool and ignore policy, host connectors,
 * detached gates — write handshake token, serve them over socket via
 * {@link serveEnforcement} (doc 10 §2, §8). Invoked by an autostart spawn.
 *
 * Gates, `.pawignore`, and `blockOn` are read per run. The
 * `escalateViolations` switch is read per session end, and per tool call while
 * an escalated violation depends on it. Detached gates run behind the hooks and
 * record into the store themselves. A gate that did not run behind a hook, or an
 * unreadable config, goes to `.paw/daemon.log`; enforcement continues.
 *
 * @module @paw/cli/application/pawdStart
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createGateCache,
  createNodeConfigDocument,
  createNodePawIgnore,
  createNodeProtectedPaths,
  openSqlJsStore,
} from '@paw/adapters';
import { claudeHooksConnector, copilotHooksConnector, sdkHooksConnector } from '@paw/connectors';
import {
  createLateGates,
  readEscalation,
  toProjectRelative,
  type ConfigDocument,
  type DispatchHookDeps,
  type StorePort,
} from '@paw/core';
import {
  createNodeLogSink,
  serveEnforcement,
  socketPath,
  tokenPath,
  type LogSink,
  type SocketServerHandle,
} from '@paw/daemon';
import { createProtectedGlobs } from './protectedGlobs.js';

/**
 * Injectable seams for testing.
 *
 * @interface StartSeams
 * @property {() => string} [randomToken] - Generate handshake token; default 32 random bytes hex.
 * @property {() => Promise<StorePort> | StorePort} [makeStore] - Build store; default disk-backed sql.js store under `.paw`.
 * @property {{ ms: number; onIdle: () => void }} [idle] - Close and signal after quiet period; omit to stay resident.
 * @property {{ pid: number; now: () => number; onStop: () => void }} [control] - Enable `daemon.status`/`daemon.stop`; pass through to service.
 * @property {() => { install: string; current: boolean }} [code] - Code pawd runs; pass through to service.
 * @property {() => Promise<ConfigDocument>} [readConfig] - Read the repo config, for enabled connectors; default the repo's `.paw/config.json`.
 * @property {Pick<LogSink, 'append'>} [log] - Where pawd writes what went wrong; default `.paw/daemon.log`.
 */
export interface StartSeams {
  randomToken?: () => string;
  makeStore?: () => Promise<StorePort> | StorePort;
  idle?: { ms: number; onIdle: () => void };
  control?: { pid: number; now: () => number; onStop: () => void };
  code?: () => { install: string; current: boolean };
  readConfig?: () => Promise<ConfigDocument>;
  log?: Pick<LogSink, 'append'>;
}

/**
 * Bring enforcement up for project root, return running server.
 *
 * @param {string} root - Absolute project root.
 * @param {StartSeams} [seams] - Optional injectable seams.
 * @returns {Promise<SocketServerHandle>} Running daemon.
 */
export async function startEnforcement(
  root: string,
  seams: StartSeams = {},
): Promise<SocketServerHandle> {
  const pawDir = join(root, '.paw');
  const endpoint = socketPath(root, {
    platform: process.platform,
    xdgRuntimeDir: process.env.XDG_RUNTIME_DIR,
    tmpdir: tmpdir(),
  });
  return serveEnforcement({
    socketPath: endpoint,
    projectRoot: root,
    idle: seams.idle,
    control: seams.control,
    code: seams.code,
    configure: async () => {
      mkdirSync(pawDir, { recursive: true });
      const token = (seams.randomToken ?? (() => randomBytes(32).toString('hex')))();
      writeFileSync(tokenPath(pawDir), token, { mode: 0o600 });
      const store = await (seams.makeStore ?? (() => openSqlJsStore(join(pawDir, 'paw.sqlite'))))();
      const readConfig =
        seams.readConfig ?? (() => createNodeConfigDocument(root).read());
      const log = seams.log ?? createNodeLogSink(join(pawDir, 'daemon.log'));
      const note = (level: 'warn' | 'error', message: string): void => {
        log.append({ at: new Date().toISOString(), level, message });
      };
      const report = (reason: string): void => note('warn', reason);
      const gates = createGateCache(root, report);
      const deps: DispatchHookDeps = {
        store,
        gates,
        late: createLateGates({ store, gates, report }),
        related: gates,
        isIgnored: createNodePawIgnore(root),
        escalates: async () => {
          try {
            const escalation = readEscalation(await readConfig());
            if (escalation.ok) {
              return escalation.on;
            }
            note('warn', `escalation off: ${escalation.reason} in .paw/config.json`);
          } catch (err: unknown) {
            note('warn', `escalation off: .paw/config.json did not read: ${String(err)}`);
          }
          return false;
        },
        findProtected: createNodeProtectedPaths(
          root,
          createProtectedGlobs(readConfig, (message) => note('warn', message)),
        ),
        toRelative: (path) => toProjectRelative(root, path),
        connectors: {
          copilot: copilotHooksConnector,
          claude: claudeHooksConnector,
          sdk: sdkHooksConnector,
        },
      };
      return { token, deps };
    },
  });
}
