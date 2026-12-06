/**
 * PAW CLI — operator prompt
 *
 * @fileoverview One question at a time to whoever runs this process. Requests come
 * over the console's socket; the answer comes from this terminal. Questions wait
 * for each other, so an answer reaches only the question on screen.
 *
 * @module @paw/cli/infrastructure/askOperator
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { createInterface } from 'node:readline';

/**
 * Last question asked; settles when it is answered.
 */
let last: Promise<unknown> = Promise.resolve();

/**
 * Print a question once no other is open, and read one line.
 *
 * @param {string} text - Question, with its line break.
 * @returns {Promise<string>} The line; empty when stdin ends first.
 */
export function askOperator(text: string): Promise<string> {
  const answer = last.then(
    () =>
      new Promise<string>((resolve) => {
        process.stdout.write(text);
        const rl = createInterface({ input: process.stdin });
        rl.once('line', (line) => {
          resolve(line);
          rl.close();
        });
        rl.once('close', () => resolve(''));
      }),
  );
  last = answer;
  return answer;
}
