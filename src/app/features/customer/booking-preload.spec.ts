import {describe, expect, it, vi} from 'vitest';
import {preloadBookings} from './booking-preload';

describe('booking preloading', () => {
  it('publishes each result independently, limits concurrency and continues after failures', async () => {
    const pending = new Map<string, {resolve: (value: string) => void; reject: () => void}>();
    const load = vi.fn((id: string) => new Promise<string>((resolve, reject) => pending.set(id, {resolve, reject})));
    const result = vi.fn();
    const job = preloadBookings(['1', '2', '3', '4'], load, result, () => true, 2);
    expect(load.mock.calls.map(c => c[0])).toEqual(['1', '2']);
    pending.get('2')!.resolve('second');
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
    expect(result).toHaveBeenCalledWith('2', {status: 'fulfilled', value: 'second'});
    pending.get('1')!.reject();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(4));
    pending.get('3')!.resolve('third'); pending.get('4')!.resolve('fourth');
    await job;
    expect(result).toHaveBeenCalledTimes(4);
  });
  it('does not publish results or start further requests after cancellation', async () => {
    let current = true;
    let resolve!: (value: string) => void;
    const load = vi.fn(() => new Promise<string>(r => { resolve = r; }));
    const result = vi.fn();
    const job = preloadBookings(['1', '2'], load, result, () => current, 1);
    current = false; resolve('old'); await job;
    expect(load).toHaveBeenCalledTimes(1); expect(result).not.toHaveBeenCalled();
  });
});
