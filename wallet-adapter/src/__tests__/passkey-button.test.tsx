/**
 * OcWalletButton lists "Your passkey" first only when it is given a sign
 * ticket, and its click opens the key page's window inside the click.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OcWalletButton } from "../react";
import type { PasskeyTicket } from "../types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEYS = "https://oc-keys-test.vercel.app";
const A = "bc1q2t7hhwrqwv8s2yqqlfstrljy3eg7j9sy6lkwdx";
const BIND =
  "oc-lock:device-bind:v3\naddress: bc1q2t7hhwrqwv8s2yqqlfstrljy3eg7j9sy6lkwdx\ndevice_pk: acd39c02a798cd0a7d2e8876f714e19c75363b8a2358a2c7a8e55d9af06b9492\nnostr_pk: b9f8a0c062c2c9aa8061a2da46c9061a0bf5cc7c137e690aa5188af83f851fae\ndevice_id: 749d137f941bd3dd4792347acf257b02\ncreated_at: 2026-12-03T11:59:30.345Z\n";
const BIND_SIG =
  "AkcwRAIgKsocySmyhyxdjvGkVRuD3r1MHx8E5Uol+bpREzhrJwECIEnHic+eYbQHa/GlK4d+O55P4JMrc2B/IdKV+id028e1ASED3WQxGB+Qyb/EEVXTbn5gS+G8m1vMmmIBYc+Lq941znI=";
const PASSKEY: PasskeyTicket = {
  keysOrigin: KEYS,
  purpose: "device_bind",
  ticket: "TICKET-0123456789abcdef",
  did_oc: "did:oc:0123456789abcdef0123456789abcdef",
  address: A,
};

let host: HTMLDivElement;
let root: Root;
let port: MessagePort | null;

beforeEach(() => {
  port = null;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  port?.close();
  vi.restoreAllMocks();
});

const rows = () =>
  Array.from(host.querySelectorAll<HTMLButtonElement>("[data-oc-wallet-button-option]")).map((b) =>
    b.getAttribute("aria-label"),
  );
const passkeyRow = () =>
  host.querySelector<HTMLButtonElement>('button[aria-label="Sign with your passkey"]')!;

describe("OcWalletButton with a passkey ticket", () => {
  it("lists Your passkey first only when it has a ticket", async () => {
    await act(async () => root.render(<OcWalletButton address={A} message={BIND} onSigned={() => {}} />));
    expect(rows()).not.toContain("Sign with your passkey");
    await act(async () =>
      root.render(<OcWalletButton address={A} message={BIND} onSigned={() => {}} passkey={PASSKEY} />),
    );
    expect(rows()[0]).toBe("Sign with your passkey");
    expect(passkeyRow().textContent).toContain("Your passkey");
  });

  it("opens the key page inside the click and hands back its signature", async () => {
    const page = {
      closed: false,
      postMessage: (_m: unknown, _o: string, transfer: Transferable[]) => {
        port = transfer[0] as MessagePort;
        port.onmessage = (m) => {
          if (m.data.op === "sign") port!.postMessage({ id: m.data.id, ok: true, address: A, signature: BIND_SIG });
        };
      },
    };
    const open = vi.spyOn(window, "open").mockImplementation(() => page as unknown as Window);
    const signed: string[] = [];
    await act(async () =>
      root.render(<OcWalletButton address={A} message={BIND} onSigned={(s) => signed.push(s)} passkey={PASSKEY} />),
    );
    act(() => passkeyRow().click());
    // keys 0.10.5 adds the left and top that centre the window over this one; 0.10.4 leaves them out.
    expect(open).toHaveBeenCalledWith(
      `${KEYS}/`,
      "oc-keys",
      expect.stringMatching(/^popup,width=480,height=680(,left=-?\d+,top=-?\d+)?$/),
    );
    const ready = new Event("message");
    Object.defineProperties(ready, {
      origin: { value: KEYS },
      source: { value: page },
      data: { value: { oc_keys: 1, type: "ready" } },
    });
    await act(async () => {
      window.dispatchEvent(ready);
      for (let i = 0; i < 20 && signed.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    });
    expect(signed).toEqual([BIND_SIG]);
  });

  it("says the window was blocked", async () => {
    vi.spyOn(window, "open").mockImplementation(() => null);
    const errors: string[] = [];
    await act(async () =>
      root.render(
        <OcWalletButton
          address={A}
          message={BIND}
          onSigned={() => {}}
          onError={(e) => errors.push((e as Error & { code?: string }).code ?? "")}
          passkey={PASSKEY}
        />,
      ),
    );
    await act(async () => passkeyRow().click());
    expect(errors).toEqual(["E_WINDOW_BLOCKED"]);
  });
});
