import {describe, expect, it, vi} from 'vitest';
import {getVibeMailConfig, sendOtpEmail} from './vibe-mail';

const config = {apiKey: 'test-key', sender: 'login@example.com', mailboxId: 7};

describe('sendOtpEmail', () => {
  it('requires a configured key, sender and valid mailbox id', () => {
    expect(getVibeMailConfig({VIBE_API_KEY: 'test-key', VIBE_MAIL_FROM: 'login@example.com', VIBE_MAILBOX_ID: '7'})).toEqual(config);
    expect(() => getVibeMailConfig({VIBE_API_KEY: 'test-key', VIBE_MAIL_FROM: 'login@example.com', VIBE_MAILBOX_ID: '7x'})).toThrow('MAIL_NOT_CONFIGURED');
  });

  it('uses the mail API and the configured mailbox', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({success: true, data: {success: true}})));
    await sendOtpEmail(config, 'client@example.com', '012345', request);
    expect(request).toHaveBeenCalledOnce();
    const [url, options] = request.mock.calls[0];
    expect(url).toBe('https://vibecode.bitrix24.tech/v1/mail/messages');
    const body = JSON.parse(String(options?.body)) as {mailboxId: number; to: string[]; body: string};
    expect(body.mailboxId).toBe(7);
    expect(body.to).toEqual(['client@example.com']);
    expect(body.body).toContain('012345');
  });

  it('rejects an unsuccessful response without retrying', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({success: true, data: {success: false}})));
    await expect(sendOtpEmail(config, 'client@example.com', '012345', request)).rejects.toThrow('MAIL_DELIVERY_FAILED');
    expect(request).toHaveBeenCalledOnce();
  });

  it('identifies an email-change verification code accurately', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({success: true, data: {success: true}})));
    await sendOtpEmail(config, 'client@example.com', '012345', request, 'email-change');
    const body = JSON.parse(String(request.mock.calls[0][1]?.body)) as {subject: string; body: string};
    expect(body.subject).toContain('нового email');
    expect(body.body).toContain('012345');
  });
});
