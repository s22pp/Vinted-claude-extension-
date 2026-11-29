import { describe, expect, it } from 'vitest';
import { gateAllows, isWriteMethod } from '@/data/write-gate';

describe('ERA Shield: the write gate', () => {
  it('a read always goes through; a write only when the seller turned writes on', () => {
    expect(gateAllows('GET', 'OFF')).toBe(true);
    expect(gateAllows(undefined, undefined)).toBe(true);
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
      expect(gateAllows(m, 'OFF')).toBe(false);
      expect(gateAllows(m, undefined)).toBe(false);
      expect(gateAllows(m, 'on')).toBe(false);
      expect(gateAllows(m, true)).toBe(false);
      expect(gateAllows(m, 'ON')).toBe(true);
    }
  });

  it('anything but GET is a write', () => {
    expect(isWriteMethod('GET')).toBe(false);
    expect(isWriteMethod('get')).toBe(false);
    expect(isWriteMethod(undefined)).toBe(false);
    expect(isWriteMethod('HEAD')).toBe(true);
    expect(isWriteMethod('POST')).toBe(true);
  });
});
