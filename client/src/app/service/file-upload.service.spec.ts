import { describe, expect, it } from 'vitest';
import { isImageIoNativeFormat } from './file-upload.service';

describe('isImageIoNativeFormat', () => {
  it('accepts JPEG, PNG, and GIF magic bytes', () => {
    expect(isImageIoNativeFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(
      isImageIoNativeFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ).toBe(true);
    expect(isImageIoNativeFormat(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBe(true);
  });

  it('rejects WebP, AVIF/HEIC, and arbitrary headers so they are transcoded', () => {
    // RIFF....WEBP
    expect(
      isImageIoNativeFormat(
        new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x1e, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])
      )
    ).toBe(false);
    // ....ftypavif
    expect(
      isImageIoNativeFormat(
        new Uint8Array([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66])
      )
    ).toBe(false);
    expect(isImageIoNativeFormat(new Uint8Array([0x00, 0x01]))).toBe(false);
  });
});
