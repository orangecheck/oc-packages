// @vitest-environment node
/**
 * The `orangecheck` adapter: the account's own passkey signs an OC Lock device
 * bind or revocation in orangecheck's key page, opened in a window on the
 * click (own keys phase 2 note §3.4). The texts and signatures are keys'
 * kg01 vectors, so getSigner's own check runs on real signatures.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { signRequest } from "@orangecheck/keys/page";

type Listener = (e: unknown) => void;
const listeners = new Set<Listener>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).window = {
  addEventListener: (_t: string, f: Listener) => void listeners.add(f),
  removeEventListener: (_t: string, f: Listener) => void listeners.delete(f),
  open: () => null,
};

import { PasskeySignError, passkeyPurpose, WindowBlockedError } from "../passkey";
import { walletFailure, walletFailureText } from "../failure";
import { getSigner, WrongAccountError } from "../sign";
import type { PasskeyTicket } from "../types";

const KEYS = "https://oc-keys-test.vercel.app";
const A = "bc1q2t7hhwrqwv8s2yqqlfstrljy3eg7j9sy6lkwdx";
const DID = "did:oc:0123456789abcdef0123456789abcdef";
const BIND =
  "oc-lock:device-bind:v3\naddress: bc1q2t7hhwrqwv8s2yqqlfstrljy3eg7j9sy6lkwdx\ndevice_pk: acd39c02a798cd0a7d2e8876f714e19c75363b8a2358a2c7a8e55d9af06b9492\nnostr_pk: b9f8a0c062c2c9aa8061a2da46c9061a0bf5cc7c137e690aa5188af83f851fae\ndevice_id: 749d137f941bd3dd4792347acf257b02\ncreated_at: 2026-12-03T11:59:30.345Z\n";
const BIND_SIG =
  "AkcwRAIgKsocySmyhyxdjvGkVRuD3r1MHx8E5Uol+bpREzhrJwECIEnHic+eYbQHa/GlK4d+O55P4JMrc2B/IdKV+id028e1ASED3WQxGB+Qyb/EEVXTbn5gS+G8m1vMmmIBYc+Lq941znI=";
const REVOKE =
  "oc-lock:device-revoke:v2\naddress: bc1q2t7hhwrqwv8s2yqqlfstrljy3eg7j9sy6lkwdx\ndevice_id: 749d137f941bd3dd4792347acf257b02\nrevoked_at: 2026-12-03T12:00:05.678Z\n";
const REVOKE_SIG =
  "AkcwRAIgah97GxStS1qcPgCiMqUtyy+yRJPER12DCLzum2/9WMECIHJaXU9267rhexWE4TNhnhdBnOMY92kRawsG9GbWAepXASED3WQxGB+Qyb/EEVXTbn5gS+G8m1vMmmIBYc+Lq941znI=";
const REPROOF =
  "orangecheck-auth\naddress: bc1q2t7hhwrqwv8s2yqqlfstrljy3eg7j9sy6lkwdx\nnonce: cd13fe61e61e6d3d20df67201d0ce87e\nissued_at: 2026-12-03T11:59:00Z\nexpires_at: 2026-12-03T12:04:00Z\nack: I authorize this session under the OrangeCheck auth challenge.\naudience: did:oc:0123456789abcdef0123456789abcdef\npurpose: sudo\n";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const win = () => (globalThis as any).window;
const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
};

interface KeyPage {
  closed: boolean;
  connect: null | { message: unknown; origin: string };
  port: MessagePort | null;
  inbox: Array<Record<string, unknown>>;
  postMessage(message: unknown, origin: string, transfer: Transferable[]): void;
  ready(origin?: string, source?: unknown): void;
  send(msg: Record<string, unknown>): void;
}

/** The key page's window, as the adapter sees it, with the key page's side of the handshake. */
function keyPage(): KeyPage {
  const page: KeyPage = {
    closed: false,
    connect: null,
    port: null,
    inbox: [],
    postMessage(message: unknown, origin: string, transfer: Transferable[]) {
      page.connect = { message, origin };
      page.port = transfer[0] as MessagePort;
      page.port.onmessage = (m: MessageEvent) => page.inbox.push(m.data);
    },
    /** `ready`, from this window at `origin`. */
    ready(origin = KEYS, source: unknown = page) {
      for (const f of [...listeners]) f({ origin, source, data: { oc_keys: 1, type: "ready" } });
    },
    send(msg: Record<string, unknown>) {
      page.port!.postMessage({ id: page.inbox[0]!.id, ...msg });
    },
  };
  return page;
}

let page: KeyPage;
let opened: string[][];

beforeEach(() => {
  page = keyPage();
  opened = [];
  win().open = (...a: string[]) => (opened.push(a), page);
});
afterEach(() => {
  page.port?.close();
  listeners.clear();
  vi.useRealTimers();
});

const ticket = (over: Partial<PasskeyTicket> = {}): PasskeyTicket => ({
  keysOrigin: KEYS,
  purpose: "device_bind",
  ticket: "TICKET-0123456789abcdef",
  did_oc: DID,
  address: A,
  ...over,
});

async function caught(p: Promise<unknown>): Promise<Error & { code?: string; reason?: string }> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error("did not reject");
}

describe("passkeyPurpose", () => {
  it("reads the purpose from the text's first line, and none for any other text", () => {
    expect(passkeyPurpose(BIND)).toBe("device_bind");
    expect(passkeyPurpose(REVOKE)).toBe("device_revoke");
    expect(passkeyPurpose(REPROOF)).toBeNull();
    expect(passkeyPurpose("oc-lock:device-bind:v2\naddress: x\n")).toBeNull();
    expect(passkeyPurpose(`x${BIND}`)).toBeNull();
    expect(passkeyPurpose("")).toBeNull();
  });
});

describe("signing with the account's passkey", () => {
  it("opens the key page on the call, before any await, and hands back its signature", async () => {
    const steps: string[] = [];
    const signing = getSigner("orangecheck", {
      address: A,
      passkey: ticket({ onStep: (s) => steps.push(s), theme: () => "dark" }),
    })(BIND);
    // Synchronous: a browser opens a window only inside the click.
    expect(opened).toEqual([[`${KEYS}/`, "oc-keys", "popup,width=480,height=680"]]);
    page.ready();
    expect(page.connect).toEqual({ message: { oc_keys: 1, type: "connect", theme: "dark" }, origin: KEYS });
    await flush();
    const id = page.inbox[0]!.id as string;
    expect(page.inbox).toEqual([
      signRequest(id, { ticket: "TICKET-0123456789abcdef", expect: { did_oc: DID, address: A }, purpose: "device_bind", text: BIND }),
    ]);
    page.send({ progress: "ready" });
    page.send({ progress: "unlock" });
    page.send({ progress: "made_up" });
    page.send({ progress: "signing" });
    page.send({ ok: true, address: A, signature: BIND_SIG });
    expect(await signing).toBe(BIND_SIG);
    expect(steps).toEqual(["ready", "unlock", "signing"]);
    expect(listeners.size).toBe(0);
  });

  it("signs a revocation under a revoke ticket", async () => {
    const signing = getSigner("orangecheck", { address: A, passkey: ticket({ purpose: "device_revoke" }) })(REVOKE);
    page.ready();
    await flush();
    expect(page.inbox[0]).toMatchObject({ op: "sign", purpose: "device_revoke", text: REVOKE });
    page.send({ ok: true, address: A, signature: REVOKE_SIG });
    expect(await signing).toBe(REVOKE_SIG);
  });

  it("connects only on ready from its own window at the key page's origin", async () => {
    getSigner("orangecheck", { address: A, passkey: ticket() })(BIND).catch(() => {});
    page.ready("https://ochk.app");
    page.ready(KEYS, {});
    expect(page.connect).toBeNull();
    page.ready();
    expect(page.connect).not.toBeNull();
  });

  it("opens no window for a text the ticket was not asked for, another address, or no ticket", async () => {
    const reproof = await caught(getSigner("orangecheck", { address: A, passkey: ticket() })(REPROOF));
    expect(reproof).toBeInstanceOf(PasskeySignError);
    expect(reproof.reason).toBe("text_refused");
    const crossed = await caught(getSigner("orangecheck", { address: A, passkey: ticket() })(REVOKE));
    expect(crossed.reason).toBe("text_refused");
    const other = await caught(
      getSigner("orangecheck", { address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", passkey: ticket() })(BIND),
    );
    expect(other.reason).toBe("wrong_account");
    expect(walletFailure(other)).toBe("wrong-account");
    const none = await caught(getSigner("orangecheck", { address: A })(BIND));
    expect(none.code).toBe("E_WALLET_NOT_FOUND");
    const badTicket = await caught(getSigner("orangecheck", { address: A, passkey: ticket({ ticket: "short" }) })(BIND));
    expect(badTicket).toBeInstanceOf(TypeError);
    expect(opened).toEqual([]);
  });

  it("says the browser blocked the window", async () => {
    win().open = () => null;
    const e = await caught(getSigner("orangecheck", { address: A, passkey: ticket() })(BIND));
    expect(e).toBeInstanceOf(WindowBlockedError);
    expect(walletFailure(e)).toBe("blocked");
    expect(walletFailureText(e)).toMatch(/blocked the passkey window/);
  });

  it("passes the key page's refusal on with its word, as a passkey failure", async () => {
    const signing = getSigner("orangecheck", { address: A, passkey: ticket() })(BIND);
    page.ready();
    await flush();
    page.send({ ok: false, reason: "expired" });
    const e = await caught(signing);
    expect(e).toBeInstanceOf(PasskeySignError);
    expect(e.reason).toBe("expired");
    expect(walletFailure(e)).toBe("passkey");
    expect(walletFailureText(e)).toBe("Your passkey did not sign. Try again, or choose a wallet.");
  });

  it("refuses a signature by another address, and one that does not verify for the text", async () => {
    const elsewhere = getSigner("orangecheck", { address: A, passkey: ticket() })(BIND);
    page.ready();
    await flush();
    page.send({ ok: true, address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", signature: BIND_SIG });
    expect(walletFailure(await caught(elsewhere))).toBe("wrong-account");

    page = keyPage();
    const forged = getSigner("orangecheck", { address: A, passkey: ticket() })(BIND);
    page.ready();
    await flush();
    page.send({ ok: true, address: A, signature: REVOKE_SIG });
    expect(await caught(forged)).toBeInstanceOf(WrongAccountError);
  });

  it("takes one answer, then stops listening and closes its port", async () => {
    const signing = getSigner("orangecheck", { address: A, passkey: ticket() })(BIND);
    page.ready();
    await flush();
    let portClosed = false;
    (page.port as unknown as { on(e: string, f: () => void): void }).on("close", () => (portClosed = true));
    page.send({ ok: false, reason: "busy" });
    page.send({ ok: true, address: A, signature: BIND_SIG });
    expect((await caught(signing)).reason).toBe("busy");
    await flush();
    expect(listeners.size).toBe(0);
    expect(portClosed).toBe(true);
  });

  it("reads a window closed before it connected as cancelled", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    const result = caught(getSigner("orangecheck", { address: A, passkey: ticket() })(BIND));
    page.closed = true;
    await vi.advanceTimersByTimeAsync(500);
    const e = await result;
    expect(e.reason).toBe("cancelled");
    expect(walletFailure(e)).toBe("passkey");
    expect(listeners.size).toBe(0);
  });

  it("asks a closed window to cancel, and reads it as cancelled when no answer follows", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    let done = false;
    const result = caught(getSigner("orangecheck", { address: A, passkey: ticket() })(BIND)).finally(() => (done = true));
    page.ready();
    await flush();
    page.closed = true;
    await vi.advanceTimersByTimeAsync(500);
    await flush();
    expect(page.inbox.at(-1)).toEqual({ id: page.inbox[0]!.id, op: "cancel" });
    await vi.advanceTimersByTimeAsync(999);
    await flush();
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await result).reason).toBe("cancelled");
  });

  it("keeps an answer that was on its way when the window closed", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    const signing = getSigner("orangecheck", { address: A, passkey: ticket() })(BIND);
    page.ready();
    await flush();
    page.closed = true;
    await vi.advanceTimersByTimeAsync(500);
    page.send({ ok: true, address: A, signature: BIND_SIG });
    await flush();
    expect(await signing).toBe(BIND_SIG);
  });
});
