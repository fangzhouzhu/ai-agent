import test from 'node:test';
import assert from 'node:assert/strict';
import { createTsLoader } from './lib/load-typescript.mjs';
import { EventEmitter } from 'node:events';

function setup(overrides = {}) {
  const runtime = createTsLoader()('src/main/runtime/shutdown.ts');
  const events = [];
  const coordinator = new runtime.ShutdownCoordinator(Object.fromEntries(['stopWork', 'saveRenderer', 'flush', 'relaunch', 'quit', 'failed'].map(name => [name, overrides[name] ?? (() => { events.push(name); })])));
  return { runtime, coordinator, events };
}

test('restart schedules relaunch only after work, renderer and disk writes finish', async () => {
  const { coordinator, events } = setup(); await coordinator.request(true);
  assert.deepEqual(events, ['stopWork', 'saveRenderer', 'flush', 'relaunch', 'quit']); assert.equal(coordinator.canExit, true);
});
test('each stop/save failure retains app, avoids relaunch and permits a successful retry', async () => {
  for (const stage of ['stopWork', 'saveRenderer', 'flush']) {
    let fail = true;
    const { coordinator, events } = setup({ [stage]: async () => { if (fail) throw new Error('disk full'); } });
    await assert.rejects(coordinator.request(true), /disk full/);
    assert.equal(coordinator.canExit, false); assert.ok(!events.includes('quit')); assert.ok(!events.includes('relaunch'));
    fail = false; await coordinator.request();
    assert.equal(events.at(-1), 'quit'); assert.ok(!events.includes('relaunch'));
  }
});
test('concurrent quit and restart share one save sequence and block new work', async () => {
  let release;
  const { runtime, coordinator, events } = setup({ stopWork: () => new Promise(resolve => { release = resolve; }) });
  const first = coordinator.request(), second = coordinator.request(true);
  assert.equal(first, second);
  await assert.rejects(runtime.trackShutdownWork(async () => {}), /正在保存/);
  release(); await first;
  assert.equal(events.filter(event => event === 'saveRenderer').length, 1);
  assert.equal(events.filter(event => event === 'relaunch').length, 1);
});
test('stalled work times out without reaching quit', async () => {
  const { runtime, coordinator, events } = setup({ stopWork: () => runtime.withShutdownTimeout(new Promise(() => {}), 10) });
  await assert.rejects(coordinator.request(true), /超时/);
  assert.ok(!events.includes('quit')); assert.equal(coordinator.canExit, false);
});

test('renderer save acknowledgement rejects failed saves and ignores foreign senders', async () => {
  const ipc = new EventEmitter();
  let error = 'disk full';
  const contents = { mainFrame: {}, send: (_channel, { id }) => {
    queueMicrotask(() => {
      ipc.emit('app:prepared-quit', { sender: {}, senderFrame: contents.mainFrame }, { id });
      ipc.emit('app:prepared-quit', { sender: contents, senderFrame: contents.mainFrame }, { id, error });
    });
  } };
  const { saveRenderersBeforeQuit } = createTsLoader({ electron: { ipcMain: ipc, BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: contents }] } } })('src/main/runtime/rendererShutdown.ts');
  await assert.rejects(saveRenderersBeforeQuit(), /disk full/);
  assert.equal(ipc.listenerCount('app:prepared-quit'), 0);
  error = undefined;
  await saveRenderersBeforeQuit();
  assert.equal(ipc.listenerCount('app:prepared-quit'), 0);
});
