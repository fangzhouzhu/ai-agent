import { randomBytes, timingSafeEqual } from 'node:crypto';

// Shared with the gateway config in this process; rotated on every app launch.
export const localAgentToken = randomBytes(32).toString('hex');

export function authorizeLocalAgent(headers: { host?: string; origin?: string; authorization?: string }): boolean {
  if (headers.origin !== undefined) return false;
  if (!['127.0.0.1:18790', 'localhost:18790'].includes(headers.host ?? '')) return false;
  const expected = Buffer.from(`Bearer ${localAgentToken}`);
  const actual = Buffer.from(headers.authorization ?? '');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
