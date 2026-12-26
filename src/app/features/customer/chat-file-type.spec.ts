import {describe, expect, it} from 'vitest';
import {chatFileMime, chatImageMime} from './chat-file-type';

describe('chat file types', () => {
  it('recognizes image bytes even when the server returns a generic MIME type', () => {
    expect(chatImageMime(new Uint8Array([137,80,78,71,13,10,26,10]))).toBe('image/png');
    expect(chatImageMime(new Uint8Array([255,216,255]))).toBe('image/jpeg');
    expect(chatImageMime(new TextEncoder().encode('GIF89a'))).toBe('image/gif');
    expect(chatImageMime(new TextEncoder().encode('RIFF1234WEBP'))).toBe('image/webp');
  });
  it('never previews SVG, HTML or an invalid image as an image', () => {
    expect(chatImageMime(new TextEncoder().encode('<svg onload='))).toBeNull();
    expect(chatImageMime(new Uint8Array([137,80,78,71]))).toBeNull();
    expect(chatFileMime(new TextEncoder().encode('<html>'), 'image.png')).toBe('application/octet-stream');
  });
  it('assigns useful safe types for the native share sheet', () => {
    expect(chatFileMime(new TextEncoder().encode('%PDF-1.7'), 'contract.pdf')).toBe('application/pdf');
    expect(chatFileMime(new Uint8Array([80,75,3,4]), 'trip.xlsx')).toContain('spreadsheetml');
    expect(chatFileMime(new Uint8Array([80,75,3,4]), 'trip.docx')).toContain('wordprocessingml');
  });
});
