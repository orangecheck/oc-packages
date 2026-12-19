import { verifySignature } from "@orangecheck/bip322";

import { toWalletError, TrimmedSignatureError, WalletNotFoundError } from "./failure";
import { signWithPasskey } from "./passkey";
import type { SignFn, SignOptions, WalletId } from "./types";

/**
 * The wallet produced a signature that is not from the requested address —
 * usually because it signed with its active account. `activeAddress` is set
 * when the wallet reported which account that was.
 */
export class WrongAccountError extends Error {
  readonly code = "E_WRONG_ACCOUNT" as const;
  constructor(
    readonly requestedAddress: string,
    readonly activeAddress?: string,
  ) {
    super(
      activeAddress
        ? `wallet signed with ${activeAddress}, switch to ${requestedAddress} and sign again`
        : `the signature does not verify for ${requestedAddress}; switch the wallet to ${requestedAddress} and sign again`,
    );
    this.name = "WrongAccountError";
  }
}

function hexToBase64(hex: string): string {
  let bin = "";
  for (let i = 0; i < hex.length; i += 2)
    bin += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  return btoa(bin);
}

/**
 * Whether `signature` is a valid BIP-322 (or legacy BIP-137) signature of
 * `message` by `address`. Accepts base64 or hex. Never throws.
 */
export async function verifyBip322({
  address,
  message,
  signature,
}: {
  address: string;
  message: string;
  signature: string;
}): Promise<boolean> {
  const check = (sig: string) => verifySignature(address, message, sig);
  const sig = signature.trim();
  if (check(sig)) return true;
  return HEX_RE.test(sig) && sig.length % 2 === 0 && check(hexToBase64(sig));
}

/**
 * The headers of the messages whose verifiers take a signature over the
 * message without its final LF: an auth challenge (`@orangecheck/sdk` 1.27.0),
 * an attestation and a bond (OC Attest 2.2.0 SPEC §4.1, sdk 1.28.0), an
 * OC Lock device bind or revocation (OC Lock 2.6.0 SPEC §3.3,
 * `@orangecheck/lock-device` 0.9.0), and a passkey binding (ochk.io's passkey
 * bind, not yet shipped, is to check it with sdk 1.28.0's `signsText`).
 */
const TAKES_TRIMMED = [
  "orangecheck-auth\n",
  "orangecheck\n",
  "orangecheck-bond\n",
  "oc-lock:device-bind:v2\n",
  "oc-lock:device-bind:v3\n",
  "oc-lock:device-revoke:v2\n",
  "oc-passkey:bind:v1\n",
];

/**
 * Throw `WrongAccountError` unless `signature` is a valid BIP-322 (or legacy)
 * signature of `message` by `address`. Every signer runs this before returning.
 * A wallet that trims (Sparrow, Electrum's GUI) signs a message without its
 * final LF: that passes for the messages `TAKES_TRIMMED` names that end in
 * exactly one LF, whose verifiers take it, and throws `TrimmedSignatureError`
 * for any other message.
 */
export async function assertSignedBy(args: {
  address: string;
  message: string;
  signature: string;
}): Promise<void> {
  if (await verifyBip322(args)) return;
  const { message } = args;
  if (!message.endsWith("\n")) throw new WrongAccountError(args.address);
  const bare = message.slice(0, -1);
  if (await verifyBip322({ ...args, message: bare })) {
    // Their verifiers try the text without its final LF only when it ends in exactly one.
    const oneLf = !bare.endsWith("\n");
    if (oneLf && TAKES_TRIMMED.some((header) => message.startsWith(header))) return;
    throw new TrimmedSignatureError();
  }
  const trimmed = message.trim();
  if (trimmed !== bare && (await verifyBip322({ ...args, message: trimmed }))) {
    throw new TrimmedSignatureError();
  }
  throw new WrongAccountError(args.address);
}

/** Signatures from every supported wallet are either base64 or hex. Anything
 * else is malformed (or HTML pasted into the manual prompt) and the verifier
 * will reject it — catch the shape error here where we can say *why*. */
const BASE64_RE = /^[A-Za-z0-9+/_=-]+$/;
const HEX_RE = /^[0-9a-fA-F]+$/;

function assertPlausibleSignature(sig: string): string {
  const trimmed = sig.trim();
  if (!trimmed) throw new Error("empty signature");
  if (trimmed.length < 10 || trimmed.length > 2048) {
    throw new Error(`signature length out of range: ${trimmed.length}`);
  }
  if (!BASE64_RE.test(trimmed) && !HEX_RE.test(trimmed)) {
    throw new Error(
      "signature is not base64 or hex — wallet may have returned an error message or HTML",
    );
  }
  return trimmed;
}

/**
 * Return a SignFn bound to a particular wallet. The returned function takes a
 * canonical message string and resolves to a BIP-322 signature.
 *
 *   const sign = getSigner('unisat', { address });
 *   const signature = await sign(challenge.message);
 *
 * Throws on unknown wallet IDs or when the wallet isn't available on window.
 */
export function getSigner(wallet: WalletId, opts: SignOptions): SignFn {
  const inner: SignFn = (() => {
    switch (wallet) {
      case "unisat":
        return signWithUnisat(opts);
      case "xverse":
        return signWithXverse(opts);
      case "leather":
        return signWithLeather(opts);
      case "alby":
        // WebLN signs with a Lightning node key; nothing it returns verifies for an address.
        return async () => {
          throw new Error(
            "Alby cannot sign for a Bitcoin address (WebLN signs with a Lightning key); use another wallet or paste a signature",
          );
        };
      case "okx":
        return signWithOkx(opts);
      case "phantom":
        return signWithPhantom(opts);
      case "manual":
        return signManual(opts);
      case "orangecheck":
        return signWithPasskey(opts);
    }
  })();
  // Nothing leaves this package unless it is well-formed and verifies for the
  // requested address; a wallet's own failure leaves as an Error with its code.
  return async (message) => {
    let raw: string;
    try {
      raw = await inner(message);
    } catch (err) {
      throw toWalletError(err);
    }
    const sig = assertPlausibleSignature(raw);
    await assertSignedBy({ address: opts.address, message, signature: sig });
    return sig;
  };
}

function signWithUnisat(opts: SignOptions): SignFn {
  return async (message) => {
    const w = (
      globalThis as unknown as {
        window?: {
          unisat?: {
            signMessage?: (m: string, t?: string) => Promise<string>;
            getAccounts?: () => Promise<string[]>;
          };
        };
      }
    ).window;
    if (!w?.unisat?.signMessage)
      throw new WalletNotFoundError("UniSat wallet not found on window.unisat");
    // UniSat signs with its active account and takes no address.
    if (w.unisat.getAccounts) {
      const [active] = await w.unisat.getAccounts();
      if (active && active !== opts.address)
        throw new WrongAccountError(opts.address, active);
    }
    // UniSat exposes two modes: `bip322-simple` (what the verifier wants)
    // and the default ECDSA `signmessage` (what the verifier won't
    // accept for segwit/taproot addresses). The old code silently fell
    // back to the default on any error, which meant users got legacy-ECDSA
    // signatures their P2WPKH/P2TR addresses couldn't validate. Stick to
    // BIP-322 and let the error propagate — the UI can suggest switching
    // wallets or using paste mode.
    return await w.unisat.signMessage(message, "bip322-simple");
  };
}

function signWithXverse(opts: SignOptions): SignFn {
  return async (message) => {
    type Provider = {
      request?: (method: string, params: unknown) => Promise<unknown>;
    };
    const w = (
      globalThis as unknown as {
        window?: {
          XverseProviders?: { BitcoinProvider?: Provider };
          BitcoinProvider?: Provider;
        };
      }
    ).window;
    // Wherever detect() found it: the first of the two with a callable request.
    const provider = [w?.XverseProviders?.BitcoinProvider, w?.BitcoinProvider].find(
      (p) => typeof p?.request === "function",
    );
    if (!provider?.request)
      throw new WalletNotFoundError("Xverse wallet not found on window.XverseProviders or window.BitcoinProvider");
    // The window provider answers a JSON-RPC envelope, { jsonrpc, id, result } or
    // { jsonrpc, id, error }; only sats-connect's own wrapper adds a `status`.
    const r = (await provider.request("signMessage", {
      address: opts.address,
      message,
      protocol: "BIP322",
    })) as { result?: { signature?: string }; error?: { code?: unknown; message?: unknown } };
    if (!r?.result?.signature) {
      // Keep the wallet's code and words: -32000 is a declined request.
      throw Object.assign(
        new Error(`Xverse signMessage failed: ${String(r?.error?.message ?? r?.error?.code ?? "no signature")}`),
        { code: r?.error?.code },
      );
    }
    return r.result.signature;
  };
}

function signWithLeather(opts: SignOptions): SignFn {
  return async (message) => {
    const w = (
      globalThis as unknown as {
        window?: {
          LeatherProvider?: {
            request?: (method: string, params?: unknown) => Promise<unknown>;
          };
          btc?: {
            request?: (method: string, params?: unknown) => Promise<unknown>;
          };
        };
      }
    ).window;
    const provider = w?.LeatherProvider ?? w?.btc;
    if (!provider?.request)
      throw new WalletNotFoundError("Leather wallet not found on window.LeatherProvider");
    // Leather signs with the active account's key of the given paymentType
    // and takes no address, so confirm the account holds the requested one.
    const accounts = await leatherAddresses(provider.request);
    if (accounts && !accounts.includes(opts.address)) {
      const taproot = opts.address.toLowerCase().startsWith("bc1p");
      const sameType = accounts.find(
        (a) => a.toLowerCase().startsWith("bc1p") === taproot,
      );
      throw new WrongAccountError(opts.address, sameType);
    }
    // Pick paymentType from the address shape — taproot vs segwit produce
    // different sighash digests, so the wrong one fails verification.
    const paymentType = opts.address.toLowerCase().startsWith("bc1p")
      ? "p2tr"
      : "p2wpkh";
    const r = (await provider.request("signMessage", {
      message,
      paymentType,
    })) as {
      result?: { signature?: string };
    };
    if (!r.result?.signature) {
      throw new Error("Leather signMessage returned no signature");
    }
    return r.result.signature;
  };
}

/** The active Leather account's addresses, or null if the wallet will not say. */
async function leatherAddresses(
  request: (method: string, params?: unknown) => Promise<unknown>,
): Promise<string[] | null> {
  try {
    const r = (await request("getAddresses")) as {
      result?: { addresses?: Array<{ address?: string }> };
    };
    const list = r.result?.addresses
      ?.map((a) => a.address)
      .filter((a): a is string => typeof a === "string");
    return list && list.length > 0 ? list : null;
  } catch {
    return null;
  }
}

function signWithOkx(opts: SignOptions): SignFn {
  return async (message) => {
    const w = (
      globalThis as unknown as {
        window?: {
          okxwallet?: {
            bitcoin?: {
              connect?: () => Promise<{ address: string }>;
              signMessage?: (m: string, t?: string) => Promise<string>;
            };
          };
        };
      }
    ).window;
    const okx = w?.okxwallet?.bitcoin;
    if (!okx?.signMessage)
      throw new WalletNotFoundError("OKX wallet not found on window.okxwallet.bitcoin");
    if (okx.connect) {
      const { address } = await okx.connect();
      if (opts.address && address !== opts.address) {
        throw new WrongAccountError(opts.address, address);
      }
    }
    return await okx.signMessage(message, "bip322-simple");
  };
}

function signWithPhantom(opts: SignOptions): SignFn {
  return async (message) => {
    const w = (
      globalThis as unknown as {
        window?: {
          phantom?: {
            bitcoin?: {
              requestAccounts?: () => Promise<
                Array<{ address: string; addressType: string }>
              >;
              signMessage?: (
                m: Uint8Array,
                addressType?: string,
              ) => Promise<{ signature: Uint8Array }>;
            };
          };
        };
      }
    ).window;
    const phantom = w?.phantom?.bitcoin;
    if (!phantom?.signMessage)
      throw new WalletNotFoundError("Phantom wallet not found on window.phantom.bitcoin");
    if (!phantom.requestAccounts)
      throw new Error("Phantom: requestAccounts unavailable");
    const accounts = await phantom.requestAccounts();
    if (accounts.length === 0) throw new Error("Phantom returned no accounts");
    // Refuse rather than fall back to accounts[0]. The caller asked for a
    // specific address because the challenge message NAMES it — signing
    // with a different account produces a signature the verifier rejects,
    // and the user sees "invalid signature" instead of the one thing that
    // would fix it. signWithOkx, forty lines up, already says this out
    // loud; this path guessed.
    const match = opts.address
      ? accounts.find((a) => a.address === opts.address)
      : accounts[0];
    if (!match) {
      const available = accounts.map((a) => a.address).join(", ");
      throw Object.assign(
        new Error(
          `Phantom has no account for ${opts.address} — available: ${available}. ` +
            `Switch to it in the wallet to sign.`,
        ),
        { code: "E_WRONG_ACCOUNT" as const },
      );
    }
    const bytes = new TextEncoder().encode(message);
    const res = await phantom.signMessage(bytes, match.addressType);
    // Phantom returns Uint8Array; the family verifier wants base64.
    return btoa(String.fromCharCode(...res.signature));
  };
}

/**
 * `getSigner('manual')` was asked to sign with no way to collect a signature:
 * no `onManualSign`, and no browser prompt to fall back on.
 */
export class ManualSignUnavailable extends Error {
  readonly code = "E_MANUAL_SIGN_UNAVAILABLE" as const;
  constructor() {
    super(
      "manual signing needs an onManualSign handler to collect the pasted signature",
    );
    this.name = "ManualSignUnavailable";
  }
}

let warnedPromptFallback = false;

/**
 * Manual / paste signing for Sparrow, Bitcoin Core, hardware wallets via PSBT —
 * anything that signs out-of-band. The caller's `onManualSign` shows the
 * message and collects the paste. In React apps `<OcWalletButton>` already
 * renders that panel and never comes here.
 */
function signManual(opts: SignOptions): SignFn {
  return async (message) => {
    if (opts.onManualSign) {
      const sig = await opts.onManualSign(message);
      if (!sig?.trim()) throw new Error("Manual signing cancelled");
      return sig.trim();
    }
    if (typeof window === "undefined" || typeof window.prompt !== "function") {
      throw new ManualSignUnavailable();
    }
    // Deprecated: a native prompt is unstyled, has no copy button, collapses a
    // multi-line message in some browsers, and blocks the page.
    if (!warnedPromptFallback) {
      warnedPromptFallback = true;
      console.warn(
        "[@orangecheck/wallet-adapter] getSigner('manual') without onManualSign falls back to window.prompt, which is deprecated and will be removed. Pass onManualSign, or use <OcWalletButton>.",
      );
    }
    const heading =
      opts.manualPrompt ??
      "Sign the following message in your wallet, then paste the signature:";
    const full = `${heading}\n\n--- MESSAGE START ---\n${message}\n--- MESSAGE END ---`;
    const sig = window.prompt(full);
    if (!sig) throw new Error("Manual signing cancelled");
    return sig.trim();
  };
}

/** Test seam: re-arm the one-time deprecation warning. */
export function _resetManualPromptWarningForTests(): void {
  warnedPromptFallback = false;
}
