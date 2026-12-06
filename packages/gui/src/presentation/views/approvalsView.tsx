/**
 * Approvals View
 *
 * @fileoverview Gates section: commits a gate refused and the operator's
 * approvals. The button only makes the terminal that runs `paw ui` ask; the
 * answer is typed there.
 *
 * @module @paw/gui/presentation/views/approvalsView
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { useCallback, useEffect, useState } from 'react';
import type { ApprovalView } from '@paw/core';
import { DEFAULT_POLL_MS, useApprovalsClient } from '../../application/context/consoleContext.js';
import { Button } from '../atoms/button.js';
import { Card } from '../atoms/card.js';
import { Crumb } from '../atoms/crumb.js';
import { Placeholder } from '../atoms/placeholder.js';

/**
 * Refused commits and approvals, read again every {@link DEFAULT_POLL_MS}.
 *
 * @returns {JSX.Element} The view.
 */
export function ApprovalsView() {
  const client = useApprovalsClient();
  const [records, setRecords] = useState<readonly ApprovalView[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    if (client !== null) {
      void client.list().then(
        (rows) => {
          setRecords(rows);
          setFailed(false);
        },
        () => setFailed(true),
      );
    }
  }, [client]);

  useEffect(() => {
    load();
    const timer = setInterval(load, DEFAULT_POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const ask = (id: string): void => {
    void client?.ask(id).then(
      (reason) => setNotice(reason ?? 'answer in the terminal that runs paw ui'),
      () => setNotice('the daemon did not answer'),
    );
  };

  const open = records?.filter((record) => record.state === 'open').length ?? 0;
  const empty =
    client === null
      ? '— a live daemon backs this view —'
      : failed
        ? 'this console cannot read the approvals · use paw tui in a terminal'
        : records === null
          ? '— reading —'
          : 'no refused commit waits for approval, and none was approved';

  return (
    <>
      <Crumb title='Gates' sub={`${open} refused commit(s) waiting`} />
      {notice !== null && <p className='ok'>{notice}</p>}
      <Card title='Commit approvals' meta='one commit, exactly as staged'>
        {failed || records === null || records.length === 0 ? (
          <Placeholder>{empty}</Placeholder>
        ) : (
          <div className='pad'>
            <ul>
              {records.map((record) => {
                const sev = record.state === 'open' ? 'crit' : 'warn';
                return (
                  <li className='vrow' key={record.id}>
                    <span className={`vstripe ${sev}`} />
                    <p className='vhead'>
                      <span className='file'>{record.gate}</span>
                      <span className={`sev ${sev}`}>{record.state}</span>
                      <span className='rule'>{record.usedAt ?? record.approvedAt ?? record.requestedAt}</span>
                      {record.state === 'open' && (
                        <Button align='push' onClick={() => ask(record.id)}>
                          ask in terminal
                        </Button>
                      )}
                    </p>
                    {record.findings.map((finding, index) => (
                      <p className='vmsg' key={index}>
                        {finding.file}
                        {finding.line === undefined ? '' : `:${finding.line}`} · {finding.message}
                      </p>
                    ))}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Card>
    </>
  );
}
