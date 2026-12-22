import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTsLoader } from './lib/load-typescript.mjs';

function environment(t, protection, overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-credentials-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const electron = { app: { getPath: () => root }, ...(protection ? { safeStorage: protection } : {}) };
  const load = createTsLoader({ electron, ...overrides });
  const store = load('src/main/storage.ts');
  const file = path.join(root, 'ai-agent/settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return { root, load, store, file };
}

test('Sage reuses existing data and reads earlier encrypted settings without overwriting new config', t => {
  const { root, load } = environment(t);
  const { legacyProfile } = load('src/shared/legacyProfile.ts');
  const previous = path.join(root, legacyProfile);
  const paths = { appData: root, userData: path.join(root, 'sage'), sessionData: path.join(root, 'sage') };
  const app = { getName: () => 'sage', getPath: key => paths[key], setPath: (key, value) => { paths[key] = value; } };
  const upgrade = createTsLoader({ electron: { app } })('src/main/runtime/profileUpgrade.ts');
  fs.mkdirSync(path.join(previous, 'ai-agent'), { recursive: true });
  fs.writeFileSync(path.join(previous, legacyProfile + '-mcp.json'), '[1]');
  fs.writeFileSync(path.join(previous, legacyProfile + '-schedules.json'), '[2]');
  fs.writeFileSync(path.join(previous, 'sage-schedules.json'), '[]');
  upgrade.useExistingProfile();
  assert.equal(paths.userData, previous);
  assert.equal(paths.sessionData, previous);
  upgrade.renameProfileFiles();
  upgrade.renameProfileFiles();
  assert.equal(fs.readFileSync(path.join(previous, 'sage-mcp.json'), 'utf8'), '[1]');
  assert.equal(fs.readFileSync(path.join(previous, 'sage-schedules.json'), 'utf8'), '[]');
  const { protectSettings, unlockSettings } = load('src/main/runtime/credentials.ts');
  const { encryptedData } = protectSettings({ apiKey: 'test-key' }).apiKey;
  assert.equal(unlockSettings({ apiKey: { [legacyProfile + 'Secret']: 1, encryptedData } }).apiKey, 'test-key');
});

test('legacy migration protects current and backup credentials while preserving profiles', async t => {
  const { store, file } = environment(t);
  const legacy = { chatModel: 'keep', online: { apiKey: 'test-api-secret' }, onlineProfiles: [{ id: 'profile', apiKey: 'test-profile-secret' }], wechatBot: { token: 'test-wechat-secret', qrcode: 'test-qr-secret' } };
  fs.writeFileSync(file, JSON.stringify(legacy)); fs.writeFileSync(file + '.bak', JSON.stringify(legacy));
  await store.migrateSettingsCredentials();
  for (const target of [file, file + '.bak']) {
    const raw = fs.readFileSync(target, 'utf8');
    for (const secret of ['test-api-secret', 'test-profile-secret', 'test-wechat-secret', 'test-qr-secret']) assert.ok(!raw.includes(secret));
  }
  const settings = store.getModelSettings();
  assert.equal(settings.chatModel, 'keep'); assert.equal(settings.online.apiKey, legacy.online.apiKey);
  assert.equal(settings.onlineProfiles[0].apiKey, legacy.onlineProfiles[0].apiKey);
  assert.equal(settings.wechatBot.token, legacy.wechatBot.token);
  await store.saveModelSettings({ chatModel: 'updated' });
  assert.equal(store.getModelSettings().online.apiKey, legacy.online.apiKey);
});

test('unavailable protection and insecure Linux backend never write plaintext or replace legacy config', async t => {
  for (const backend of [{ isEncryptionAvailable: () => false }, { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'basic_text' }]) {
    const { store, file } = environment(t, backend);
    const original = JSON.stringify({ online: { apiKey: 'original-test-key' } }); fs.writeFileSync(file, original);
    await assert.rejects(store.migrateSettingsCredentials(), /保护不可用/);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
    await assert.rejects(store.saveModelSettings({ online: { apiKey: 'new-test-key' } }), /保护不可用/);
    assert.ok(!fs.readFileSync(file, 'utf8').includes('new-test-key'));
  }
});

test('decryption failure does not fall back to stale credentials or permit overwrite', async t => {
  const { store, file } = environment(t, { isEncryptionAvailable: () => true, decryptString: () => { throw new Error('locked'); } });
  const raw = JSON.stringify({ online: { apiKey: { sageSecret: 1, encryptedData: 'AAAA' } } });
  fs.writeFileSync(file, raw); fs.writeFileSync(file + '.bak', JSON.stringify({ online: { apiKey: 'stale-test-key' } }));
  assert.throws(() => store.getModelSettings(), /无法解锁/);
  await assert.rejects(store.saveModelSettings({ chatModel: 'new' }), /无法解锁/);
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
});

test('encrypted settings round-trip through a fresh process loader; exported backup omits ciphertext', async t => {
  const { store, file, root } = environment(t);
  await store.saveModelSettings({ online: { apiKey: 'roundtrip-test-key' } });
  const fresh = createTsLoader({ electron: { app: { getPath: () => root } } })('src/main/storage.ts');
  assert.equal(fresh.getModelSettings().online.apiKey, 'roundtrip-test-key');
  const snapshot = await fresh.createBackupSnapshot();
  fresh.closeConversationStore();
  const exported = JSON.parse(Buffer.from(snapshot.files.find(item => item.relativePath === 'settings.json').dataBase64, 'base64'));
  assert.equal(exported.online.apiKey, undefined);
  assert.ok(!JSON.stringify(exported).includes('encryptedData'));
  assert.ok(JSON.parse(fs.readFileSync(file)).online.apiKey.sageSecret === 1);
});

test('disk failure during migration preserves original credentials and retry completes safely', async t => {
  let fail = true;
  const fakeFs = { ...fs, promises: { ...fs.promises, rename: async (from, to) => {
    if (fail && path.basename(to) === 'settings.json') throw new Error('disk write failed');
    return fs.promises.rename(from, to);
  } } };
  const { store, file } = environment(t, undefined, { 'node:fs': fakeFs });
  const raw = JSON.stringify({ online: { apiKey: 'migration-test-secret' } }); fs.writeFileSync(file, raw);
  await assert.rejects(store.migrateSettingsCredentials(), /disk write failed/);
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
  assert.equal(store.getModelSettings().online.apiKey, 'migration-test-secret');
  fail = false; await store.migrateSettingsCredentials(); await store.flushStorageWrites();
  assert.ok(!fs.readFileSync(file, 'utf8').includes('migration-test-secret'));
  assert.ok(!fs.readFileSync(file + '.bak', 'utf8').includes('migration-test-secret'));
});
