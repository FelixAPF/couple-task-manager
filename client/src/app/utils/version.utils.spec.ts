import { describe, it, expect } from 'vitest';
import { isNewerVersion } from './version.utils';

describe('isNewerVersion', () => {
  it('detects minor and major increments beyond float/string bugs', () => {
    expect(isNewerVersion('3.16', '3.15')).toBe(true);
    expect(isNewerVersion('3.10', '3.9')).toBe(true);
    expect(isNewerVersion('10.0', '3.15')).toBe(true);
    expect(isNewerVersion('3.15.1', '3.15')).toBe(true);
    expect(isNewerVersion('V3.16', '3.15')).toBe(true);
  });

  it('returns false when versions are equal or older', () => {
    expect(isNewerVersion('3.15', '3.15')).toBe(false);
    expect(isNewerVersion('3.15.0', '3.15')).toBe(false);
    expect(isNewerVersion('3.14', '3.15')).toBe(false);
    expect(isNewerVersion('', '3.15')).toBe(false);
    expect(isNewerVersion(null, '3.15')).toBe(false);
  });
});
