import { afterEach, describe, expect, it, vi } from "vitest";

import { reproofFresh, verifyKeyReproofClaim, verifyStepUpClaim, verifySudoClaim, type SessionPayload } from "../index";

const now = () => Math.floor(Date.now() / 1000);
const WINDOW = { max_age_secs: 300 };
const session = (claims: Record<string, unknown>): SessionPayload =>
  ({ sub: "acct-1", did_oc: "did:oc:abc", jti: "jti-1", ...claims }) as SessionPayload;

afterEach(() => vi.useRealTimers());

describe("verifyKeyReproofClaim: the account key's re-proof, after a sign-in that was more than a passkey", () => {
  it("takes a fresh key_reproof_at after a wallet, an email code or a provider", () => {
    for (const amr of [["email"], ["bip322"], ["google"], ["github"], ["bip322", "passkey"]]) {
      expect([amr, verifyKeyReproofClaim(session({ amr, key_reproof_at: now() }), WINDOW)]).toEqual([amr, true]);
    }
  });

  it("does not take it after a sign-in by passkey alone (D3)", () => {
    expect(verifyKeyReproofClaim(session({ amr: ["passkey"], key_reproof_at: now() }), WINDOW)).toBe(false);
  });

  it("does not take it from a session that states no amr: no token from before amr can carry it", () => {
    expect(verifyKeyReproofClaim(session({ key_reproof_at: now() }), WINDOW)).toBe(false);
  });

  it("does not take it when the amr does not read", () => {
    for (const amr of [[], ["email", "hwk"], ["email", "email"], "email", null, [1]]) {
      expect([amr, verifyKeyReproofClaim(session({ amr, key_reproof_at: now() }), WINDOW)]).toEqual([amr, false]);
    }
  });

  it("counts up to one second short of the window, and nothing ahead of now", () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    const at = now();
    const fresh = (key_reproof_at: number) => verifyKeyReproofClaim(session({ amr: ["email"], key_reproof_at }), WINDOW);
    expect(fresh(at)).toBe(true);
    expect(fresh(at - 299)).toBe(true);
    expect(fresh(at - 300)).toBe(false);
    expect(fresh(at + 1)).toBe(false);
  });

  it("does not take a value that is not a finite number, or a window that is not positive", () => {
    for (const key_reproof_at of [String(now()), Number.NaN, Number.POSITIVE_INFINITY, null, undefined, true]) {
      expect([key_reproof_at, verifyKeyReproofClaim(session({ amr: ["email"], key_reproof_at }), WINDOW)]).toEqual([
        key_reproof_at,
        false,
      ]);
    }
    for (const max_age_secs of [0, -1, Number.NaN]) {
      expect(verifyKeyReproofClaim(session({ amr: ["email"], key_reproof_at: now() }), { max_age_secs })).toBe(false);
    }
  });
});

describe("key_reproof_at fails closed: no other reader takes it", () => {
  const only = session({ amr: ["email"], key_reproof_at: now() });

  it("is neither sudo nor step-up", () => {
    expect(verifySudoClaim(only, WINDOW)).toBe(false);
    expect(verifyStepUpClaim(only, WINDOW)).toBe(false);
    expect(reproofFresh(only, WINDOW)).toBe(false);
  });

  it("and neither of those counts as it", () => {
    expect(verifyKeyReproofClaim(session({ amr: ["email"], sudo_at: now(), step_up_at: now() }), WINDOW)).toBe(false);
  });
});
