export function chatImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((v, i) => bytes[i] === v)) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  if (bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(String.fromCharCode(...bytes.slice(0, 6)))) return 'image/gif';
  return null;
}


/** Do not trust extension or remote Content-Type for previews; safe document types are used only for sharing. */
export function chatFileMime(bytes: Uint8Array, name: string): string {
  if (bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-') return 'application/pdf';
  const zip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (zip && /\.docx$/i.test(name)) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (zip && /\.xlsx$/i.test(name)) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (bytes.length >= 8 && [0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1].every((v, i) => bytes[i] === v) && /\.xls$/i.test(name)) return 'application/vnd.ms-excel';
  return 'application/octet-stream';
}

export function chatFileIcon(name: string, isImage = false): string {
  if (isImage || /\.(jpe?g|png|webp|gif)$/i.test(name)) return 'image';
  if (/\.pdf$/i.test(name)) return 'picture_as_pdf';
  if (/\.xlsx?$/i.test(name)) return 'table_chart';
  if (/\.docx?$/i.test(name)) return 'description';
  return 'insert_drive_file';
}

export function chatFileKindLabel(name: string, isImage = false): string {
  if (isImage || /\.(jpe?g|png|webp|gif)$/i.test(name)) return 'Изображение';
  if (/\.pdf$/i.test(name)) return 'PDF-документ';
  if (/\.xlsx?$/i.test(name)) return 'Таблица Excel';
  if (/\.docx?$/i.test(name)) return 'Документ Word';
  return 'Документ';
}

export function formatChatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} Б`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} МБ`;
}
