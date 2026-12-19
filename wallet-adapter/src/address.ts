import { toWalletError, WalletNotFoundError } from "./failure";

/** The wallets with an address to give: the browser extensions getSigner signs through. */
export type AddressWalletId = "unisat" | "xverse" | "leather" | "okx" | "phantom";

const ADDRESS_WALLETS: readonly string[] = ["unisat", "xverse", "leather", "okx", "phantom"];

type Request = (method: string, params?: unknown) => Promise<unknown>;
type Listed = { address?: unknown; purpose?: unknown; symbol?: unknown; type?: unknown };

type Wallets = {
  unisat?: { requestAccounts?: () => Promise<string[]>; getAccounts?: () => Promise<string[]> };
  XverseProviders?: { BitcoinProvider?: { request?: Request } };
  BitcoinProvider?: { request?: Request };
  LeatherProvider?: { request?: Request };
  btc?: { request?: Request };
  okxwallet?: {
    bitcoin?: { connect?: () => Promise<{ address?: unknown }>; requestAccounts?: () => Promise<string[]> };
  };
  phantom?: { bitcoin?: { requestAccounts?: () => Promise<Listed[]> } };
};

/**
 * The wallet's active payment address, after the wallet's own connect prompt:
 * the address a site names in the text it then asks `getSigner` to sign. A
 * declined prompt throws `WalletRejectedError`, a missing wallet
 * `WalletNotFoundError`. `manual` and `orangecheck` hold no address to give.
 */
export async function getAddress(wallet: AddressWalletId): Promise<string> {
  if (!ADDRESS_WALLETS.includes(wallet))
    throw new TypeError(`getAddress: ${String(wallet)} has no address to give; ask the person for it`);
  let address: unknown;
  try {
    address = await ask(wallet, (globalThis as { window?: Wallets }).window);
  } catch (err) {
    throw toWalletError(err);
  }
  if (typeof address !== "string" || !address.trim()) throw new Error(`${wallet} gave no payment address`);
  return address.trim();
}

async function ask(wallet: AddressWalletId, w: Wallets | undefined): Promise<unknown> {
  switch (wallet) {
    case "unisat": {
      // UniSat holds one active address, of the type chosen in the wallet.
      const u = w?.unisat;
      if (u?.requestAccounts) return (await u.requestAccounts())[0];
      if (u?.getAccounts) return (await u.getAccounts())[0];
      throw new WalletNotFoundError("UniSat wallet not found on window.unisat");
    }
    case "xverse": {
      const provider = [w?.XverseProviders?.BitcoinProvider, w?.BitcoinProvider].find(
        (p) => typeof p?.request === "function",
      );
      if (!provider?.request)
        throw new WalletNotFoundError("Xverse wallet not found on window.XverseProviders or window.BitcoinProvider");
      // wallet_connect shows Xverse's connect prompt to a site not yet connected; getAddresses
      // refuses such a site without one. The provider answers a JSON-RPC envelope.
      const r = (await provider.request("wallet_connect", { addresses: ["payment"] })) as {
        result?: { addresses?: Listed[] };
        error?: { code?: unknown; message?: unknown };
      };
      if (r?.error) {
        // Keep the wallet's code and words: -32000 is a declined request.
        throw Object.assign(new Error(`Xverse wallet_connect failed: ${String(r.error.message ?? r.error.code)}`), {
          code: r.error.code,
        });
      }
      return payment(r?.result?.addresses);
    }
    case "leather": {
      const provider = w?.LeatherProvider ?? w?.btc;
      if (!provider?.request) throw new WalletNotFoundError("Leather wallet not found on window.LeatherProvider");
      const r = (await provider.request("getAddresses")) as { result?: { addresses?: Listed[] } };
      // Leather lists a native segwit and a taproot address, and Stacks ones: payment is the segwit one.
      return r?.result?.addresses?.find((a) => (a.symbol ?? "BTC") === "BTC" && a.type === "p2wpkh")?.address;
    }
    case "okx": {
      const okx = w?.okxwallet?.bitcoin;
      if (okx?.connect) return (await okx.connect())?.address;
      if (okx?.requestAccounts) return (await okx.requestAccounts())[0];
      throw new WalletNotFoundError("OKX wallet not found on window.okxwallet.bitcoin");
    }
    case "phantom": {
      const phantom = w?.phantom?.bitcoin;
      if (!phantom?.requestAccounts) throw new WalletNotFoundError("Phantom wallet not found on window.phantom.bitcoin");
      return payment(await phantom.requestAccounts());
    }
  }
}

/** The address marked for payment; a list that marks no purpose gives its first. */
function payment(list: Listed[] | undefined): unknown {
  if (!list?.length) return undefined;
  if (list.every((a) => a.purpose === undefined)) return list[0]!.address;
  return list.find((a) => a.purpose === "payment")?.address;
}
