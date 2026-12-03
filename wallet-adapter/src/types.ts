/**
 * Every supported wallet produces a signature the same way from our API's
 * perspective: we hand it a canonical message string, we get back a BIP-322
 * signature as a base64 or hex string.
 *
 * Individual wallet shims translate their quirky APIs into this shape.
 */
export type SignFn = (message: string) => Promise<string>;

export type WalletId =
    | 'unisat'
    | 'xverse'
    | 'leather'
    // Never listed: WebLN cannot sign for an address. Kept so code that names it compiles.
    | 'alby'
    | 'okx'
    | 'phantom'
    | 'manual'
    // The account's own passkey, through orangecheck's key page. Listed only when the caller passes `passkey`.
    | 'orangecheck';

export interface WalletInfo {
    id: WalletId;
    /** Human-readable name for UI. */
    name: string;
    /** Home page for install prompts. */
    installUrl?: string;
    /** `true` when the wallet's browser extension is detected on window. */
    detected: boolean;
    /**
     * For the `manual` adapter, always true — it's the always-available fallback
     * for Sparrow / Bitcoin Core / hardware wallets that don't expose a browser
     * API. The UI prompts the user to paste a signature.
     */
    isManual?: boolean;
}

export interface SignOptions {
    /**
     * Bitcoin address the caller expects to sign under. Every signature is
     * verified against it before it is returned (`WrongAccountError` if not).
     */
    address: string;
    /**
     * How the `manual` adapter gets a signature: show `message` to the user (a
     * copy button and a paste field, say) and resolve with what they paste.
     * Reject, or resolve empty, to cancel. Without it, `manual` falls back to
     * `window.prompt`, which is deprecated and will be removed.
     */
    onManualSign?: (message: string) => Promise<string>;
    /**
     * Prompt text for the deprecated `window.prompt` fallback of the `manual`
     * adapter. Ignored when `onManualSign` is given.
     */
    manualPrompt?: string;
    /**
     * What the `orangecheck` adapter needs to sign with the account's own
     * passkey. Without it, that adapter is not offered.
     */
    passkey?: PasskeyTicket;
}

/**
 * A sign ticket ochk.io gave this page (`POST /api/auth/keys/sign/ticket`,
 * with the person's session), and where its key page is. The adapter opens
 * that page in a window on the person's click, and the page signs the message
 * with the account's identity key once the person unlocks it with their
 * passkey. One ticket serves one attempt: after any answer, ask for a new one.
 */
export interface PasskeyTicket {
    /** The key page's origin for this site, e.g. `https://keys.ochk.app`. */
    keysOrigin: string;
    /** What the ticket was asked for. The message must be that kind of text. */
    purpose: 'device_bind' | 'device_revoke';
    ticket: string;
    /** The account and identity address the ticket names. */
    did_oc: string;
    address: string;
    /** The window's progress, to show beside the button. */
    onStep?: (step: 'ready' | 'unlock' | 'signing') => void;
    /** The page's theme, for the key page to match. */
    theme?: () => 'light' | 'dark' | null;
}
