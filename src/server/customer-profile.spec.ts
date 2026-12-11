import {describe, expect, it, vi} from 'vitest';
import {readCustomerProfile, readCustomerAvatar, updateCustomerProfile} from './customer-profile';

const account = {id: 87, contactId: 8229, contactIds: [8229], ufCrm71LastName: 'Иванов', ufCrm71Name: 'Иван', ufCrm71Phone: '+70000000000', ufCrm71Email: 'client@example.com', ufCrm71Photo: {id: 99, url: 'https://private.invalid'}};
const page = (data: unknown[]) => new Response(JSON.stringify({success: true, data, meta: {hasMore: false}}));
const png = Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);

describe('CRM customer profile', () => {
  it('only reads an account linked to the authenticated contact', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(page([account]));
    const profile = await readCustomerProfile('key', '87', '8229', request);
    expect(profile).toEqual({fullName: 'Иванов Иван', phone: '+70000000000', email: 'client@example.com', photoId: '99'});
    expect(JSON.stringify(profile)).not.toContain('private.invalid');
    const foreign = vi.fn<typeof fetch>().mockResolvedValueOnce(page([account]));
    await expect(readCustomerProfile('key', '87', '111', foreign)).rejects.toThrow('ACCOUNT_UNAVAILABLE');
  });

  it('downloads only the owned profile photo and determines a safe image type from bytes', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(page([account])).mockResolvedValueOnce(new Response(png, {headers: {'content-type': 'application/octet-stream'}}));
    const avatar = await readCustomerAvatar('key', '87', '8229', request);
    expect(avatar?.type).toBe('image/png');
    expect(String(request.mock.calls[1][0])).toBe('https://vibecode.bitrix24.tech/v1/items/1048/87/files/ufCrm71Photo/99/download');
    const invalid = vi.fn<typeof fetch>().mockResolvedValueOnce(page([account])).mockResolvedValueOnce(new Response('<script>'));
    await expect(readCustomerAvatar('key', '87', '8229', invalid)).rejects.toThrow('INVALID_AVATAR');
  });

  it('patches only the owned account and verifies persisted values', async () => {
    const updated = {...account, ufCrm71LastName: 'Петрова', ufCrm71Name: 'Анна', ufCrm71Phone: '+71111111111'};
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(page([account])).mockResolvedValueOnce(new Response(JSON.stringify({success: true}))).mockResolvedValueOnce(page([updated]));
    await updateCustomerProfile('key', '87', '8229', {fullName: 'Петрова Анна', phone: '+71111111111'}, request);
    expect(String(request.mock.calls[1][0])).toBe('https://vibecode.bitrix24.tech/v1/items/1048/87');
    expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({ufCrm71LastName: 'Петрова', ufCrm71Name: 'Анна', ufCrm71Phone: '+71111111111'});
    const unchanged = vi.fn<typeof fetch>().mockResolvedValueOnce(page([account])).mockResolvedValueOnce(new Response(JSON.stringify({success: true}))).mockResolvedValueOnce(page([account]));
    await expect(updateCustomerProfile('key', '87', '8229', {fullName: 'Петрова Анна', phone: '+71111111111'}, unchanged)).rejects.toThrow('SAVE_UNCONFIRMED');
  });

  it('rejects invalid photo bytes before making a write', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(page([account]));
    await expect(updateCustomerProfile('key', '87', '8229', {fullName: 'Иванов Иван', phone: '+70000000000', avatar: 'data:image/png;base64,PHNjcmlwdD4='}, request)).rejects.toThrow('INVALID_AVATAR');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('confirms an uploaded photo by reading the saved bytes', async () => {
    const saved = {...account, ufCrm71Photo: {id: 101}};
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(page([account])).mockResolvedValueOnce(new Response(JSON.stringify({success: true}))).mockResolvedValueOnce(page([saved])).mockResolvedValueOnce(page([saved])).mockResolvedValueOnce(new Response(png));
    await updateCustomerProfile('key', '87', '8229', {fullName: 'Иванов Иван', phone: '+70000000000', avatar: `data:image/png;base64,${png.toString('base64')}`}, request);
    const body = JSON.parse(String(request.mock.calls[1][1]?.body));
    expect(body.ufCrm71Photo).toEqual(['avatar.png', png.toString('base64')]);
  });
});
