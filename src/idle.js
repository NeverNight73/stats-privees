// On the phone the engine and the screen run on one thread: a reading, a write of the database or a
// sync exchange stops a finger that is scrolling. Background work calls untilQuiet() first.
// The page defines globalThis.__userBusy() (public/app.js); on the PC there is none: no wait at all.
import { sleep } from './util.js';

/** True while the person is touching the screen of the phone. */
export const userBusy = () => typeof globalThis.__userBusy === 'function' && Boolean(globalThis.__userBusy());

/** Wait (at most `maxMs`, never forever) until the screen has not been touched for a moment. */
export async function untilQuiet(maxMs = 20000, stepMs = 500) {
  const start = Date.now();
  while (userBusy() && Date.now() - start < maxMs) await sleep(stepMs);
}
