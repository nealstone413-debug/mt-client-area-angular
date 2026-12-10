import {createHmac, randomBytes, randomInt, timingSafeEqual} from 'node:crypto';

/** Process-local OTP primitive. A real login must also verify the CRM identity and use a private delivery channel. */
export class OtpChallenges {
  private readonly secret = randomBytes(32);
  private readonly pending = new Map<string, {identity: string; digest: Buffer; expires: number; attempts: number}>();
  private readonly requests = new Map<string, number[]>();
  private readonly ttlMs = 5 * 60_000;

  constructor(private readonly now: () => number = Date.now) {}

  async issue(identity: string, ip: string, deliver: (code: string) => Promise<void>): Promise<string> {
    const now = this.now();
    this.prune(now);
    const keys = [`identity:${identity}`, `ip:${ip}`];
    if (keys.some((key, index) => (this.requests.get(key)?.length ?? 0) >= (index === 0 ? 3 : 15))) {
      throw new Error('RATE_LIMITED');
    }
    for (const key of keys) this.requests.set(key, [...(this.requests.get(key) ?? []), now]);
    const id = randomBytes(32).toString('base64url');
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    this.pending.set(id, {identity, digest: this.digest(id, code), expires: now + this.ttlMs, attempts: 0});
    try {
      await deliver(code);
      return id;
    } catch (error) {
      this.pending.delete(id);
      throw error;
    }
  }

  verify(id: string, code: string): string | null {
    const challenge = this.pending.get(id);
    if (!challenge || challenge.expires <= this.now()) {
      this.pending.delete(id);
      return null;
    }
    challenge.attempts++;
    const valid = /^\d{6}$/.test(code) && timingSafeEqual(challenge.digest, this.digest(id, code));
    if (valid || challenge.attempts >= 5) this.pending.delete(id);
    return valid ? challenge.identity : null;
  }

  private digest(id: string, code: string): Buffer {
    return createHmac('sha256', this.secret).update(id).update(':').update(code).digest();
  }

  private prune(now: number): void {
    for (const [id, challenge] of this.pending) if (challenge.expires <= now) this.pending.delete(id);
    for (const [key, timestamps] of this.requests) {
      const recent = timestamps.filter((time) => time > now - 60 * 60_000);
      if (recent.length) this.requests.set(key, recent);
      else this.requests.delete(key);
    }
  }
}
