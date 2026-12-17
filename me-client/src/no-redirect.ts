/**
 * Asked of fetch by a call whose key, tokens or code go to one host and no other. "manual" follows no
 * redirect and hands it back; Cloudflare Workers takes it with no compatibility flag, and refuses "error"
 * unless `fetch_redirect_error` is on (the default from compatibility date 2026-12-22).
 */
export const NO_REDIRECT: RequestRedirect = 'manual';

/**
 * Throws on any 3xx "manual" handed back, so the call reads it as no answer, as sdk-py does, and lets go of its
 * body, which would hold the connection while unread.
 */
export function refuseRedirect(res: Response): void {
    if (res.status < 300 || res.status >= 400) return;
    void res.body?.cancel().catch(() => undefined);
    throw new TypeError('redirected');
}
