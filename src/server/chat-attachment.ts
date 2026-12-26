import {createHash} from 'node:crypto';

export const CHAT_ATTACHMENT_LIMIT = 5 * 1024 * 1024;
export interface ChatAttachment {name: string; type: string; bytes: Buffer; hash: string}

/** Accept only well-known document/image signatures, and never trust the browser's MIME type. */
export function parseChatAttachment(value: unknown): ChatAttachment {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_ATTACHMENT');
  const {name, data} = value as Record<string, unknown>;
  if (typeof name !== 'string' || typeof data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length > Math.ceil(CHAT_ATTACHMENT_LIMIT / 3) * 4) throw new Error('INVALID_ATTACHMENT');
  const bytes = Buffer.from(data, 'base64');
  if (!bytes.length || bytes.length > CHAT_ATTACHMENT_LIMIT || bytes.toString('base64') !== data) throw new Error('INVALID_ATTACHMENT');
  // eslint-disable-next-line no-control-regex
  const cleanName = name.replace(/[\x00-\x1f\x7f/\\]/g, '_').trim().slice(0, 120);
  if (!cleanName || cleanName === '.' || cleanName === '..') throw new Error('INVALID_ATTACHMENT');
  let type = '';
  if (bytes.subarray(0, 5).toString() === '%PDF-') type = 'application/pdf';
  else if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) type = 'image/jpeg';
  else if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) type = 'image/png';
  else if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') type = 'image/webp';
  else if (bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && bytes.includes(Buffer.from('[Content_Types].xml'))) {
    if (bytes.includes(Buffer.from('word/document.xml')) && /\.docx$/i.test(cleanName)) type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (bytes.includes(Buffer.from('xl/workbook.xml')) && /\.xlsx$/i.test(cleanName)) type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  } else if (bytes.subarray(0, 8).equals(Buffer.from([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1])) && /\.xls$/i.test(cleanName)) type = 'application/vnd.ms-excel';
  const extensions: Record<string, RegExp> = {'application/pdf': /\.pdf$/i, 'image/jpeg': /\.jpe?g$/i, 'image/png': /\.png$/i, 'image/webp': /\.webp$/i, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': /\.docx$/i, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': /\.xlsx$/i, 'application/vnd.ms-excel': /\.xls$/i};
  if (!type || !extensions[type].test(cleanName)) throw new Error('INVALID_ATTACHMENT');
  return {name: cleanName, type, bytes, hash: createHash('sha256').update(bytes).digest('hex')};
}
