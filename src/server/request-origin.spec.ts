import {describe, expect, it} from 'vitest';
import {isTrustedSessionOrigin} from './request-origin';

describe('session request origin', () => {
  const config = {production: true, configuredOrigin: 'https://app.example.test'};
  it('accepts a browser same-origin request even when the app has another public origin', () => {
    expect(isTrustedSessionOrigin({...config, fetchSite: 'same-origin', origin: 'https://alias.example.test'})).toBe(true);
  });
  it('accepts an explicitly configured origin for same-site requests', () => {
    expect(isTrustedSessionOrigin({...config, fetchSite: 'same-site', origin: 'https://app.example.test'})).toBe(true);
  });
  it('rejects a foreign or missing origin on cross-site requests', () => {
    expect(isTrustedSessionOrigin({...config, fetchSite: 'cross-site', origin: 'https://evil.example'})).toBe(false);
    expect(isTrustedSessionOrigin({...config, fetchSite: 'same-site'})).toBe(false);
  });
});
