import { safeStorage } from 'electron';
import { legacyProfile } from '../../shared/legacyProfile';

type SecretEnvelope = { encryptedData: string };
function requireProtection(): void {
  if (!safeStorage?.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === 'basic_text') {
    throw new Error('系统凭据保护不可用，未保存明文密钥。请解锁系统凭据服务后重试。');
  }
}
function isEnvelope(value: unknown): value is SecretEnvelope {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return record.sageSecret === 1 || record[legacyProfile + 'Secret'] === 1;
}

function transform(value: unknown, encrypt: boolean): unknown {
  if (Array.isArray(value)) return value.map(item => transform(item, encrypt));
  if (!value || typeof value !== 'object') return value;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (['qrcode', 'qrContent'].includes(key)) { result[key] = ''; continue; }
    if (['apiKey', 'token'].includes(key)) {
      if (encrypt && typeof item === 'string' && item) {
        requireProtection();
        result[key] = { sageSecret: 1, encryptedData: safeStorage.encryptString(item).toString('base64') };
      } else if (!encrypt && isEnvelope(item)) {
        requireProtection();
        try { result[key] = safeStorage.decryptString(Buffer.from(item.encryptedData, 'base64')); }
        catch { throw new Error('无法解锁已保存的连接凭据，请使用原系统账户，或恢复不含密钥的备份后重新配置。'); }
      } else result[key] = item;
    } else result[key] = transform(item, encrypt);
  }
  return result;
}
export const protectSettings = (settings: unknown): unknown => transform(settings, true);
export const unlockSettings = <T>(settings: unknown): T => transform(settings, false) as T;
