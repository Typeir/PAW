/**
 * Approvals View Tests
 *
 * @fileoverview Cover the Gates section: refused commits, the request to the
 * terminal, the record of approvals, polling, and every empty state.
 *
 * @module @paw/gui/test/unit/presentation/approvalsView
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { ApprovalView } from '@paw/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConsoleProvider, DEFAULT_POLL_MS } from '../../../src/application/context/consoleContext.js';
import type { ApprovalsClient } from '../../../src/infrastructure/approvalsClient.js';
import { ApprovalsView } from '../../../src/presentation/views/approvalsView.js';
import { makeSnapshot, renderInConsole } from '../../fixtures.js';

const OPEN: ApprovalView = {
  id: 'weak@2',
  gate: 'weak',
  tree: 't',
  head: 'h',
  findings: [
    { file: 'a.test.ts', line: 3, rule: 'skip', message: 'skipped' },
    { file: 'b.test.ts', rule: 'deleted', message: 'deleted' },
  ],
  requestedAt: 'asked',
  state: 'open',
};
const USED: ApprovalView = { ...OPEN, id: 'weak@1', state: 'used', approvedAt: 'approved', usedAt: 'used at' };
const APPROVED: ApprovalView = { ...OPEN, id: 'weak@0', state: 'approved', approvedAt: 'approved at' };

/**
 * Mount the view over a client and let its first read land.
 *
 * @param over - Client parts; by default one record of each kind and an accepted request.
 */
const mount = async (over: Partial<ApprovalsClient> = {}): Promise<void> => {
  const client: ApprovalsClient = {
    list: async () => [OPEN, USED, APPROVED],
    ask: async () => null,
    ...over,
  };
  await act(async () => {
    render(
      <ConsoleProvider snapshot={makeSnapshot()} approvals={client}>
        <ApprovalsView />
      </ConsoleProvider>,
    );
  });
};

/**
 * Press the only request button and let the answer land.
 */
const press = async (): Promise<void> => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'ask in terminal' }));
  });
};

describe('ApprovalsView', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists refused commits and approvals, and asks the terminal only for an open one', async () => {
    const ask = vi.fn(async () => null);
    await mount({ ask });
    expect(screen.getByText('1 refused commit(s) waiting')).toBeInTheDocument();
    expect(screen.getAllByText('a.test.ts:3 · skipped')).toHaveLength(3);
    expect(screen.getByText('used at')).toBeInTheDocument();
    expect(screen.getByText('approved at')).toBeInTheDocument();
    await press();
    expect(ask).toHaveBeenCalledWith('weak@2');
    expect(screen.getByText('answer in the terminal that runs paw ui')).toBeInTheDocument();
  });

  it('shows why the terminal does not ask', async () => {
    const ask = vi.fn<ApprovalsClient['ask']>().mockResolvedValueOnce('no longer open').mockRejectedValueOnce(new Error('offline'));
    await mount({ ask });
    await press();
    expect(screen.getByText('no longer open')).toBeInTheDocument();
    await press();
    expect(screen.getByText('the daemon did not answer')).toBeInTheDocument();
  });

  it('reads again on its own, and recovers from a failed read', async () => {
    const list = vi.fn<ApprovalsClient['list']>().mockRejectedValueOnce(new Error('404')).mockResolvedValue([]);
    await mount({ list });
    expect(screen.getByText(/use paw tui in a terminal/)).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_POLL_MS);
    });
    expect(screen.getByText(/no refused commit waits/)).toBeInTheDocument();
  });

  it('says when it is still reading and when there is no daemon', async () => {
    await mount({ list: () => new Promise(() => undefined) });
    expect(screen.getByText('— reading —')).toBeInTheDocument();
    renderInConsole(<ApprovalsView />);
    expect(screen.getByText('— a live daemon backs this view —')).toBeInTheDocument();
  });
});
