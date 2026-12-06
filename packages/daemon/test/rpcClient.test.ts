/**
 * @fileoverview Unit test for daemon client. Drive test through fake socket. Every
 * fail-open path determinate: good round trip return result; missing token,
 * connection error, error frame, malformed frame, timeout each resolve to null;
 * late event after settle get ignored. Two cases skip injected reader/connector
 * and use defaults — read token from disk, open real socket. Both hit a dead
 * endpoint, so each fails open. `rpcClient.js` reaches 100% coverage with no
 * live pipe.
 *
 * @module @paw/daemon/test/rpcClient
 */

import type { Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { encodeFrame, rpcFailure, rpcNotification, rpcSuccess } from '@paw/core';
import { askPawd, rpcCall } from '../src/infrastructure/rpcClient.js';

/** Fake socket. Test fire events straight at it. */
function fakeSocket() {
  const listeners: Record<string, ((arg: never) => void)[]> = {};
  const written: string[] = [];
  const socket = {
    setEncoding: () => undefined,
    on(event: string, fn: (arg: never) => void) {
      (listeners[event] ??= []).push(fn);
      return socket;
    },
    write: (d: string) => written.push(d),
    destroy: () => undefined,
  };
  return {
    socket: socket as unknown as Socket,
    emit: (event: string, arg?: unknown) => (listeners[event] ?? []).forEach((f) => (f as (a: unknown) => void)(arg)),
    written,
  };
}

const ok = (id: number, result: unknown) => encodeFrame(rpcSuccess(id, result));

describe('rpcCall', () => {
  it('handshakes then returns the method result, ignoring a late event', async () => {
    const f = fakeSocket();
    const p = rpcCall('sock', 'tok', 'hook.dispatch', { x: 1 }, { connect: () => f.socket, readToken: () => 'T' });
    f.emit('connect');
    f.emit('data', ok(1, { health: 'ok' }));
    f.emit('data', ok(2, { kind: 'allow' }));
    f.emit('error', new Error('late'));
    expect(await p).toEqual({ kind: 'allow' });
    expect(f.written).toHaveLength(2);
  });

  it('fails open when the token cannot be read', async () => {
    const r = await rpcCall('sock', 'tok', 'm', {}, {
      connect: () => fakeSocket().socket,
      readToken: () => {
        throw new Error('no token');
      },
    });
    expect(r).toBeNull();
  });

  it('fails open on a connection error', async () => {
    const f = fakeSocket();
    const p = rpcCall('sock', 'tok', 'm', {}, { connect: () => f.socket, readToken: () => 'T' });
    f.emit('error', new Error('ECONNREFUSED'));
    expect(await p).toBeNull();
  });

  it('fails open on an error frame', async () => {
    const f = fakeSocket();
    const p = rpcCall('sock', 'tok', 'm', {}, { connect: () => f.socket, readToken: () => 'T' });
    f.emit('connect');
    f.emit('data', encodeFrame(rpcFailure(1, -32600, 'unauthorized')));
    expect(await p).toBeNull();
  });

  it('fails open on a malformed frame', async () => {
    const f = fakeSocket();
    const p = rpcCall('sock', 'tok', 'm', {}, { connect: () => f.socket, readToken: () => 'T' });
    f.emit('connect');
    f.emit('data', 'not json\n');
    expect(await p).toBeNull();
  });

  it('fails open on a timeout', async () => {
    const f = fakeSocket();
    const p = rpcCall('sock', 'tok', 'm', {}, { connect: () => f.socket, readToken: () => 'T', timeoutMs: 20 });
    f.emit('connect');
    expect(await p).toBeNull();
  });

  it('reads the token from disk when no reader is injected', async () => {
    const r = await rpcCall('sock', '/no/such/token', 'm', {}, { connect: () => fakeSocket().socket });
    expect(r).toBeNull();
  });

  it('opens a real socket when no connector is injected', async () => {
    const r = await rpcCall('/no/such/socket.sock', 'tok', 'm', {}, { readToken: () => 'T', timeoutMs: 200 });
    expect(r).toBeNull();
  });
});

describe('askPawd', () => {
  const ask = (f: ReturnType<typeof fakeSocket>, demand = {}) =>
    askPawd('sock', 'tok', 'm', { x: 1 }, { connect: () => f.socket, readToken: () => 'T', ...demand });
  const sent = (f: ReturnType<typeof fakeSocket>): unknown => JSON.parse(f.written.at(-1) as string).method;
  const code = (install: string, current: boolean) => ok(1, { code: { install, current } });

  it('answers from a pawd that runs the current code of the checkout', async () => {
    const f = fakeSocket();
    const p = ask(f, { install: 'I' });
    f.emit('data', code('I', true));
    f.emit('data', ok(2, 'r'));
    expect(await p).toEqual({ kind: 'answer', result: 'r', stale: false });
  });

  it.each([
    ['changed sources', code('I', false)],
    ['another checkout', code('J', true)],
    ['no report', ok(1, { health: 'ok' })],
    ['no greeting', ok(1, null)],
  ])('stops a pawd with %s on the same connection and does not call the method', async (_name, hello) => {
    const f = fakeSocket();
    const p = ask(f, { install: 'I' });
    f.emit('data', hello);
    expect(sent(f)).toBe('daemon.stop');
    f.emit('data', ok(2, { stopping: true }));
    expect(await p).toEqual({ kind: 'stale' });
    expect(f.written).toHaveLength(1);
  });

  it('reports stale when the stopping pawd drops the connection or refuses', async () => {
    for (const [event, arg] of [['close'], ['data', encodeFrame(rpcFailure(2, -32601, 'no'))]]) {
      const f = fakeSocket();
      const p = ask(f, { install: 'I' });
      f.emit('data', code('J', true));
      f.emit(event as string, arg);
      expect(await p).toEqual({ kind: 'stale' });
    }
  });

  it('takes a stale answer on demand, and marks it', async () => {
    const f = fakeSocket();
    const p = ask(f, { install: 'I', acceptStale: true });
    f.emit('data', code('I', false));
    expect(sent(f)).toBe('m');
    f.emit('data', ok(2, 'r'));
    expect(await p).toEqual({ kind: 'answer', result: 'r', stale: true });
  });

  it('is absent when the handshake is refused or the connection drops', async () => {
    const refused = fakeSocket();
    const first = ask(refused);
    refused.emit('data', encodeFrame(rpcFailure(1, -32600, 'unauthorized')));
    expect(await first).toEqual({ kind: 'absent' });

    const dropped = fakeSocket();
    const second = ask(dropped);
    dropped.emit('data', ok(1, {}));
    dropped.emit('close');
    expect(await second).toEqual({ kind: 'absent' });
  });

  it('fails with the reason when the method faults, the frame is malformed, or time runs out', async () => {
    const faulted = fakeSocket();
    const first = ask(faulted);
    faulted.emit('data', ok(1, {}));
    faulted.emit('data', encodeFrame(rpcFailure(2, -32603, 'gate runner broke')));
    expect(await first).toEqual({ kind: 'failed', reason: 'gate runner broke' });

    const garbled = fakeSocket();
    const second = ask(garbled);
    garbled.emit('data', ok(1, {}));
    garbled.emit('data', 'not json\n');
    expect(await second).toEqual({ kind: 'failed', reason: 'pawd sent a malformed frame' });

    expect(await ask(fakeSocket(), { timeoutMs: 10 })).toEqual({
      kind: 'failed',
      reason: 'pawd did not answer in time',
    });
  });

  it('ignores a notification', async () => {
    const f = fakeSocket();
    const p = ask(f);
    f.emit('data', encodeFrame(rpcNotification('event')));
    f.emit('data', ok(1, {}) + ok(2, 'r'));
    expect(await p).toEqual({ kind: 'answer', result: 'r', stale: false });
  });
});
