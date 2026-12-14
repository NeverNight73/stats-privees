import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackgroundRefresh } from '../android/web/phone/background.js';
import { widgetRows } from '../public/lib/widget.js';

function setup({ hours = 6, ok = 1, fail = false } = {}) {
  const calls = [];
  const app = {
    store: { settings: { autoRefreshHours: hours }, flush: async () => calls.push('flush') },
    tracker: {
      refreshAll: async (opts) => {
        calls.push(`refresh ${opts.onlyDue}`);
        if (fail) throw new Error('hors ligne');
        return { ok };
      },
    },
  };
  const native = { setWidget: (json) => calls.push(`widget ${json}`), backgroundDone: () => calls.push('done') };
  const run = createBackgroundRefresh({ app, native, accounts: async () => [1], widgetRows: (a) => a });
  return { calls, run };
}

test('relève les comptes dus, enregistre, puis met les widgets à jour', async () => {
  const { calls, run } = setup();
  await Promise.all([run(), run()]);
  assert.deepEqual(calls, ['refresh true', 'flush', 'widget [1]', 'done']);
});

test('rien de neuf, relevés coupés ou erreur : le widget reste, la tâche se termine', async () => {
  for (const [options, expected] of [
    [{ ok: 0 }, ['refresh true', 'flush', 'done']],
    [{ hours: 0 }, ['done']],
    [{ fail: true }, ['refresh true', 'done']],
  ]) {
    const { calls, run } = setup(options);
    const warn = console.warn;
    console.warn = () => {};
    await run();
    console.warn = warn;
    assert.deepEqual(calls, expected);
  }
});

test('dossier partagé et rappels du jour avant la fin de la tâche, même si le dossier échoue', async () => {
  for (const fail of [false, true]) {
    const calls = [];
    const app = {
      store: { settings: { autoRefreshHours: 0 }, flush: async () => calls.push('flush') },
      tracker: { checkDaily: async () => calls.push('daily') },
      sync: async () => {
        calls.push('sync');
        if (fail) throw new Error('dossier absent');
      },
    };
    const run = createBackgroundRefresh({ app, native: { backgroundDone: () => calls.push('done') }, accounts: async () => [], widgetRows: (a) => a });
    const warn = console.warn;
    console.warn = () => {};
    await run();
    console.warn = warn;
    assert.deepEqual(calls, ['sync', 'daily', 'flush', 'done']);
  }
});

test('widgets : l’objectif du compte accompagne ses chiffres', () => {
  const account = (id, goal) => ({ id, name: id, platform: 'youtube', goal, summary: { latest: { followers: 10 } } });
  const rows = widgetRows([account('a', { target: 100, start: 5, reachedAt: null }), account('b', null)]);
  assert.deepEqual(rows.map((r) => r.goal), [{ target: 100, start: 5 }, null]);
});
