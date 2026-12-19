// @vitest-environment node
/**
 * getAddress asks each wallet for its active payment address through the
 * wallet's own connect call, and gives back that address and no other.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

// These run in node with a bare `window` object for the wallet globals.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).window ??= {};

import { getAddress, type AddressWalletId } from "../address";
import * as pkg from "../index";
import { WalletNotFoundError, WalletRejectedError } from "../failure";

const SEGWIT = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const TAPROOT = "bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297";
const NESTED = "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const win = () => (globalThis as any).window;

afterEach(() => {
  for (const k of ["unisat", "XverseProviders", "BitcoinProvider", "LeatherProvider", "btc", "okxwallet", "phantom"])
    delete win()[k];
  vi.restoreAllMocks();
});

describe("getAddress", () => {
  it("is the package's own export", () => {
    expect(pkg.getAddress).toBe(getAddress);
  });

  it("UniSat: the first account its connect prompt gives", async () => {
    const requestAccounts = vi.fn(async () => [SEGWIT, TAPROOT]);
    const getAccounts = vi.fn(async () => [TAPROOT]);
    win().unisat = { requestAccounts, getAccounts };
    await expect(getAddress("unisat")).resolves.toBe(SEGWIT);
    expect(requestAccounts).toHaveBeenCalledTimes(1);
    expect(getAccounts).not.toHaveBeenCalled();
  });

  it("UniSat without a connect prompt: its active account", async () => {
    win().unisat = { getAccounts: async () => [TAPROOT] };
    await expect(getAddress("unisat")).resolves.toBe(TAPROOT);
  });

  // Xverse's window provider answers a JSON-RPC envelope; sats-connect adds `status` only in its own wrapper.
  const envelope = (result: unknown) => ({ jsonrpc: "2.0", id: "1", result });
  const failed = (code: number, message: string) => ({ jsonrpc: "2.0", id: "1", error: { code, message } });

  it("Xverse: wallet_connect's payment address, asked for by purpose", async () => {
    const request = vi.fn(async () =>
      envelope({
        id: "c1",
        addresses: [
          { address: TAPROOT, purpose: "ordinals", addressType: "p2tr" },
          { address: NESTED, purpose: "payment", addressType: "p2sh" },
        ],
        walletType: "software",
      }),
    );
    win().XverseProviders = { BitcoinProvider: { request } };
    await expect(getAddress("xverse")).resolves.toBe(NESTED);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("wallet_connect", { addresses: ["payment"] });
  });

  it("Xverse: found on window.BitcoinProvider too", async () => {
    win().BitcoinProvider = {
      request: async () => envelope({ id: "c1", addresses: [{ address: SEGWIT, purpose: "payment" }] }),
    };
    await expect(getAddress("xverse")).resolves.toBe(SEGWIT);
  });

  it("Xverse: a declined connect is a rejection, another failure keeps the wallet's words", async () => {
    win().BitcoinProvider = { request: async () => failed(-32000, "User rejected request") };
    await expect(getAddress("xverse")).rejects.toBeInstanceOf(WalletRejectedError);
    win().BitcoinProvider = { request: async () => failed(-32603, "Internal error in the wallet") };
    const err = await getAddress("xverse").catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(WalletRejectedError);
    expect(err).toMatchObject({ code: -32603 });
    expect(String((err as Error).message)).toContain("Internal error in the wallet");
  });

  it("Xverse: an answer with no payment address is an error", async () => {
    win().BitcoinProvider = {
      request: async () => envelope({ id: "c1", addresses: [{ address: TAPROOT, purpose: "ordinals" }] }),
    };
    await expect(getAddress("xverse")).rejects.toThrow("xverse gave no payment address");
  });

  it("Leather: the native segwit BTC address, not its taproot or Stacks ones", async () => {
    const request = vi.fn(async () => ({
      result: {
        addresses: [
          { symbol: "BTC", type: "p2tr", address: TAPROOT },
          { symbol: "STX", address: "SP2J6ZY48GV1EZ5V2V5RB9MP66SW86PYKKNRV9EJ7" },
          { symbol: "BTC", type: "p2wpkh", address: SEGWIT },
        ],
      },
    }));
    win().LeatherProvider = { request };
    await expect(getAddress("leather")).resolves.toBe(SEGWIT);
    expect(request).toHaveBeenCalledWith("getAddresses");
  });

  it("OKX: the address its connect gives", async () => {
    const connect = vi.fn(async () => ({ address: TAPROOT, publicKey: "02ab" }));
    win().okxwallet = { bitcoin: { connect } };
    await expect(getAddress("okx")).resolves.toBe(TAPROOT);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("Phantom: the payment account, wherever it is listed", async () => {
    win().phantom = {
      bitcoin: {
        requestAccounts: async () => [
          { address: TAPROOT, addressType: "p2tr", purpose: "ordinals" },
          { address: SEGWIT, addressType: "p2wpkh", purpose: "payment" },
        ],
      },
    };
    await expect(getAddress("phantom")).resolves.toBe(SEGWIT);
  });

  it("a declined connect prompt is a rejection, whichever wallet", async () => {
    const declined = async () => {
      throw Object.assign(new Error("User rejected the request."), { code: 4001 });
    };
    win().unisat = { requestAccounts: declined };
    win().okxwallet = { bitcoin: { connect: declined } };
    win().phantom = { bitcoin: { requestAccounts: declined } };
    for (const id of ["unisat", "okx", "phantom"] as const)
      await expect(getAddress(id), id).rejects.toBeInstanceOf(WalletRejectedError);
  });

  it("a wallet that is not installed is not found", async () => {
    for (const id of ["unisat", "xverse", "leather", "okx", "phantom"] as const)
      await expect(getAddress(id), id).rejects.toBeInstanceOf(WalletNotFoundError);
  });

  it("a wallet that gives no address is an error, never an empty string", async () => {
    win().unisat = { requestAccounts: async () => [] };
    win().okxwallet = { bitcoin: { connect: async () => ({ address: "  " }) } };
    win().phantom = { bitcoin: { requestAccounts: async () => [] } };
    for (const id of ["unisat", "okx", "phantom"] as const)
      await expect(getAddress(id), id).rejects.toThrow(`${id} gave no payment address`);
  });

  it("manual, orangecheck and alby have no address to give, and ask no wallet", async () => {
    const requestAccounts = vi.fn(async () => [SEGWIT]);
    win().unisat = { requestAccounts };
    for (const id of ["manual", "orangecheck", "alby"])
      await expect(getAddress(id as AddressWalletId), id).rejects.toBeInstanceOf(TypeError);
    expect(requestAccounts).not.toHaveBeenCalled();
  });
});
