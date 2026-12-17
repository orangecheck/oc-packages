/**
 * Asked of fetch by a call whose key, tokens or code go to one host and no other. "manual" follows no
 * redirect and hands it back; Cloudflare Workers takes it with no compatibility flag, and refuses "error"
 * unless `fetch_redirect_error` is on (the default from compatibility date 2026-12-22).
 */
export const NO_REDIRECT: RequestRedirect = 'manual';

/** A redirect "manual" handed back, which the call reads as the network error "error" made it. */
export function isRedirect(res: Response): boolean {
    return res.status >= 300 && res.status < 400;
}
