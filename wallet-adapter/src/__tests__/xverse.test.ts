// @vitest-environment node
/**
 * Xverse's window provider answers signMessage with a JSON-RPC envelope, as
 * @sats-connect/core reads it (its requestInternal adds `status` itself).
 * getSigner('xverse') must take the signature from that envelope. Real keys,
 * real BIP-322.
 */

import { addressFromPrivateKey, signMessage } from "@orangecheck/bip322";
import { afterEach, describe, expect, it, vi } from "vitest";

// These run in node with a bare `window` object for the wallet globals.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).window ??= {};

import { WalletRejectedError } from "../failure";
import { getSigner, WrongAccountError } from "../sign";

const privateKey = new Uint8Array(32).fill(7);
const ADDRESS = addressFromPrivateKey(privateKey, "p2wpkh");
// Ends in one LF, as every family text does, so a refusal runs assertSignedBy to its end.
const MESSAGE = "orangecheck xverse envelope test\n";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const win = () => (globalThis as any).window;

afterEach(() => {
  delete win().XverseProviders;
  delete win().BitcoinProvider;
  vi.restoreAllMocks();
});

const envelope = (result: unknown) => ({ jsonrpc: "2.0", id: "1", result });
const failed = (code: number, message: string) => ({ jsonrpc: "2.0", id: "1", error: { code, message } });

describe("getSigner('xverse')", () => {
  it("gives the signature in the provider's envelope, asked for the address and BIP-322", async () => {
    const request = vi.fn(async (_method: string, params: unknown) => {
      const { message } = params as { message: string };
      return envelope({
        signature: signMessage(ADDRESS, message, privateKey),
        messageHash: "00",
        address: ADDRESS,
        protocol: "BIP322",
      });
    });
    win().XverseProviders = { BitcoinProvider: { request } };
    const sig = await getSigner("xverse", { address: ADDRESS })(MESSAGE);
    expect(sig).toBe(signMessage(ADDRESS, MESSAGE, privateKey));
    expect(request).toHaveBeenCalledWith("signMessage", { address: ADDRESS, message: MESSAGE, protocol: "BIP322" });
  });

  it("a declined request is a rejection", async () => {
    win().BitcoinProvider = { request: async () => failed(-32000, "User rejected request") };
    await expect(getSigner("xverse", { address: ADDRESS })(MESSAGE)).rejects.toBeInstanceOf(WalletRejectedError);
  });

  it("another failure keeps the wallet's code and words", async () => {
    win().BitcoinProvider = { request: async () => failed(-32603, "Internal error in the wallet") };
    const err = await getSigner("xverse", { address: ADDRESS })(MESSAGE).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(WalletRejectedError);
    expect(err).toMatchObject({ code: -32603 });
    expect(String((err as Error).message)).toContain("Internal error in the wallet");
  });

  it("an envelope with no signature is an error, never an empty signature", async () => {
    win().BitcoinProvider = { request: async () => envelope({ address: ADDRESS }) };
    await expect(getSigner("xverse", { address: ADDRESS })(MESSAGE)).rejects.toThrow("Xverse signMessage failed");
  });

  it("a signature for another address is refused", async () => {
    const other = new Uint8Array(32).fill(9);
    const otherAddress = addressFromPrivateKey(other, "p2wpkh");
    win().BitcoinProvider = {
      request: async () => envelope({ signature: signMessage(otherAddress, MESSAGE, other), address: otherAddress }),
    };
    await expect(getSigner("xverse", { address: ADDRESS })(MESSAGE)).rejects.toBeInstanceOf(WrongAccountError);
  });
});
