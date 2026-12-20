export function getVibeCodeApiKey(): string | null {
  const key = process.env['VIBECODE_API_KEY']?.trim();
  if (!key || key === 'YOUR_VIBECODE_API_KEY') {
    return null;
  }
  return key;
}
