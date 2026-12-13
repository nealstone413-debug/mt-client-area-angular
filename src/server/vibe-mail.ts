/** Sends authentication mail through a dedicated Bitrix mailbox. Sent mail remains in that mailbox. */
export interface VibeMailConfig {
  apiKey: string;
  sender: string;
  mailboxId: number;
}

/** Read configuration at use time; the runtime must provide the variables to the server. */
export function getVibeMailConfig(env: NodeJS.ProcessEnv = process.env): VibeMailConfig {
  const rawId = env['VIBE_MAILBOX_ID']?.trim() ?? '';
  const apiKey = env['VIBE_API_KEY']?.trim() ?? '';
  const sender = env['VIBE_MAIL_FROM']?.trim() ?? '';
  if (!apiKey || !sender || !/^[1-9]\d*$/.test(rawId)) throw new Error('MAIL_NOT_CONFIGURED');
  const mailboxId = Number(rawId);
  if (!Number.isSafeInteger(mailboxId)) throw new Error('MAIL_NOT_CONFIGURED');
  return {apiKey, sender, mailboxId};
}

export async function sendOtpEmail(
  config: VibeMailConfig,
  recipient: string,
  code: string,
  request: typeof fetch = fetch,
  purpose: 'login' | 'email-change' = 'login',
): Promise<void> {
  if (!config.apiKey || !config.sender || !Number.isSafeInteger(config.mailboxId) || config.mailboxId <= 0) {
    throw new Error('MAIL_NOT_CONFIGURED');
  }
  if (!/^\d{6}$/.test(code) || !recipient || /[\r\n]/.test(recipient)) {
    throw new Error('INVALID_MAIL_REQUEST');
  }
  const response = await request('https://vibecode.bitrix24.tech/v1/mail/messages', {
    method: 'POST',
    headers: {'X-Api-Key': config.apiKey, 'Content-Type': 'application/json'},
    body: JSON.stringify({
      from: config.sender,
      mailboxId: config.mailboxId,
      to: [recipient],
      subject: purpose === 'email-change' ? 'Подтверждение нового email Megapolus Tours' : 'Код входа в личный кабинет Megapolus Tours',
      body: purpose === 'email-change'
        ? `Код для подтверждения нового email: ${code}. Код действует 5 минут. Не сообщайте его другим людям.`
        : `Ваш код входа: ${code}. Код действует 5 минут. Не сообщайте его другим людям.`,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    console.warn('Mail API rejected request:', response.status);
    throw new Error('MAIL_DELIVERY_FAILED');
  }
  const payload: unknown = await response.json();
  if (typeof payload !== 'object' || payload === null || !('success' in payload) || payload.success !== true ||
      !('data' in payload) || typeof payload.data !== 'object' || payload.data === null ||
      !('success' in payload.data) || payload.data.success !== true) {
    throw new Error('MAIL_DELIVERY_FAILED');
  }
}
