/** Fetch Metadata is set by the browser and takes precedence for same-origin requests. */
export function isTrustedSessionOrigin(input: {fetchSite?: string; origin?: string; configuredOrigin?: string; host?: string; production: boolean}): boolean {
  if (input.fetchSite === 'same-origin') return true;
  let matchesOrigin = false;
  try {
    const parsed = input.origin ? new URL(input.origin) : null;
    matchesOrigin = Boolean(parsed && ((input.configuredOrigin && parsed.origin === new URL(input.configuredOrigin).origin) ||
      (!input.production && parsed.host === input.host)));
  } catch { /* Invalid origins never pass validation. */ }
  return !((input.origin && !matchesOrigin) || (input.fetchSite && !matchesOrigin));
}
