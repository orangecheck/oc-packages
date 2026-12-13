// The committed vectors are exactly what the reference implementation builds
// (OC_KEYS_WRITE_VECTORS=1 rewrites them), and every vector holds when read
// back from the JSON alone, as another implementation would read it.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ed25519 } from '@noble/curves/ed25519';
import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha2';
import { verifySignature } from '@orangecheck/bip322';

import { authorizeText, checkAuthorize, type AuthorizeFields } from '../src/authorize';
import { fromB64url, fromHex, toHex, utf8 } from '../src/bytes';
import { deriveIdentity, deriveWallet, fedimintClientSecret, fedimintRootSecret, identityKeys, secretToMnemonic } from '../src/derive';
import {
    custodySealAad,
    handoverAad,
    openCustodySeal,
    openHandover,
    sealCustodyWith,
    sealHandoverWith,
    type HandoverFields,
} from '../src/handover';
import { signTakeover } from '../src/issue';
import { jobText, requestText, resealJobText } from '../src/opener';
import {
    bundleAad,
    lockAad,
    lockBundle,
    lockKeyWithPasskey,
    lockWithPasskey,
    lockWithPhrase,
    openBundle,
    openWithPasskey,
    openWithPhrase,
    passkeyKek,
    phraseKek,
    PRF_SALT,
} from '../src/lock';
import { rotateLock, rotationCommit } from '../src/rotate';
import {
    anchorDigest,
    judgeSignature,
    judgeWalletLink,
    parseRecord,
    publicationTags,
    recordId,
    resolveIssuers,
    resolveKeyHolder,
    resolveWalletLink,
    verifyRecord,
    verifyWalletRecord,
    type KeyHolderState,
    type VerifyContext,
    type WalletLinkState,
} from '../src/records';
import { signFor, signable } from '../src/sign';
import { buildVectors } from './vectors.build';

const FILE = join(__dirname, '..', 'test-vectors', 'keys-v1.json');
const built = JSON.stringify(await buildVectors(), null, 2) + '\n';
if (process.env.OC_KEYS_WRITE_VECTORS === '1') writeFileSync(FILE, built);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
type Case = Record<string, Any>;
const file: Any = JSON.parse(readFileSync(FILE, 'utf8'));
const blockHash = (h: number): string | undefined => file.chain.headers[String(h)];
const issuers = resolveIssuers(file.issuer.named, file.issuer.lookup, blockHash);
// A file whose issuer records do not resolve fails a test, and every case reads under no terms.
const ctx: VerifyContext = issuers.ok
    ? { issuers: issuers.terms, suspects: issuers.suspects, blockHash }
    : { issuers: [], suspects: [], blockHash };
const hex = (s: string) => fromHex(s)!;
const byId = (id: string): Any => file.vectors.find((v: Any) => v.id === id);
const opened = (r: ReturnType<typeof openWithPasskey>) =>
    r.ok ? { ok: true, identity_secret: toHex(r.identitySecret), wallet_secret: toHex(r.walletSecret) } : r;

it("the file's issuer records resolve", () => {
    expect(issuers.ok ? 'resolved' : issuers.reason).toBe('resolved');
});

it('the committed file is what the reference implementation builds', () => {
    expect(readFileSync(FILE, 'utf8')).toBe(built);
});

it('holds at least five vectors, positive and negative', () => {
    const ids = file.vectors.map((v: Any) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(5);
    expect(toHex(PRF_SALT)).toBe(file.constants.prf_salt);
});

describe.each<Case>(file.vectors.filter((v: Any) => v.category === 'derivation'))('$id derivation', (v: Any) => {
    it('derives every key it lists', () => {
        const I = hex(v.input.identity_secret);
        const W = hex(v.input.wallet_secret);
        const id = deriveIdentity(I);
        expect({ mnemonic: secretToMnemonic(I), ...id }).toEqual(v.expected.identity);
        for (const net of ['mainnet', 'testnet'] as const) {
            const w = deriveWallet(W, net);
            expect(w.mnemonic).toBe(v.expected.wallet.mnemonic);
            expect(w.fingerprint).toBe(v.expected.wallet.fingerprint);
            expect({
                account_path: w.accountPath,
                account_xpub: w.accountXpub,
                receive_0: w.address(0, 0),
                change_0: w.address(1, 0),
            }).toEqual(v.expected.wallet[net]);
        }
        expect(toHex(fedimintRootSecret(W))).toBe(v.expected.wallet.fedimint_root_prk);
        expect(toHex(fedimintClientSecret(W, v.input.federation_id))).toBe(v.expected.wallet.fedimint_client_prk);
        // No money is ever paid to the identity address: W's wallet never yields it.
        expect(v.expected.wallet.mainnet.receive_0).not.toBe(v.expected.identity.address);
    });
});

const flat = (category: string) =>
    file.vectors
        .filter((v: Any) => v.category === category)
        .flatMap((v: Any) =>
            (v.cases ?? [v]).map((c: Any) => ({
                ...c,
                input: c.input ?? v.input,
                label: `${v.id} ${c.name ?? (c.evidence ? JSON.stringify(c.evidence) : v.description)}`,
            }))
        );

describe('lock vectors', () => {
    it.each(['kl01', 'kl02'])('%s: passkey copy', (vid) => {
        const v = byId(vid);
        const copy = lockWithPasskey({
            identitySecret: hex(v.input.identity_secret),
            walletSecret: hex(v.input.wallet_secret),
            prfOutput: hex(v.input.prf_output),
            credentialId: fromB64url(v.input.credential_id)!,
            didOc: v.input.did_oc,
            nonce: fromB64url(v.input.nonce)!,
        });
        expect(copy).toEqual(v.expected.copy);
        expect(toHex(passkeyKek(hex(v.input.prf_output)))).toBe(v.expected.kek);
        expect(new TextDecoder().decode(lockAad(copy))).toBe(v.expected.aad);
        expect(opened(openWithPasskey(v.expected.copy, hex(v.input.prf_output)))).toEqual(v.expected.opens);
    });

    it('kl01 and kl02 open to the same pair', () => {
        expect(byId('kl01').expected.opens).toEqual(byId('kl02').expected.opens);
    });

    it('kl03: phrase copy', () => {
        const v = byId('kl03');
        const copy = lockWithPhrase({
            identitySecret: hex(v.input.identity_secret),
            walletSecret: hex(v.input.wallet_secret),
            didOc: v.input.did_oc,
            nonce: fromB64url(v.input.nonce)!,
        });
        expect(copy).toEqual(v.expected.copy);
        expect(toHex(phraseKek(hex(v.input.wallet_secret)))).toBe(v.expected.kek);
        expect(opened(openWithPhrase(v.expected.copy, v.expected.phrase))).toEqual(v.expected.opens);
    });

    const opens = file.vectors
        .filter((v: Any) => v.category === 'open' || v.category === 'open_phrase')
        .flatMap((v: Any) => (v.cases ?? [v]).map((c: Any) => ({ ...c, category: v.category, label: `${v.id} ${c.name ?? ''}` })));
    it.each<Case>(opens)('$label', (c: Any) => {
        const r =
            c.category === 'open'
                ? openWithPasskey(c.input.copy, hex(c.input.prf_output))
                : openWithPhrase(c.input.copy, c.input.phrase);
        expect(opened(r)).toEqual(c.expected);
    });

    it('kl10: the bundle', () => {
        const v = byId('kl10');
        const k = { key: hex(v.input.bundle_key), kid: v.input.kid };
        const bundle = lockBundle({
            identitySecret: hex(v.input.identity_secret),
            walletSecret: hex(v.input.wallet_secret),
            didOc: v.input.did_oc,
            bundleKey: k,
            nonce: fromB64url(v.input.nonce)!,
        });
        expect(bundle).toEqual(v.expected.bundle);
        expect(new TextDecoder().decode(bundleAad(bundle))).toBe(v.expected.aad);
        expect(opened({ ...openBundle(v.expected.bundle, k), bundleKey: null } as Any)).toEqual(v.expected.opens);
    });

    it.each(['kl11', 'kl12'])('%s: v2 passkey copy of K', (vid) => {
        const v = byId(vid);
        const k = { key: hex(v.input.bundle_key), kid: v.input.kid };
        const copy = lockKeyWithPasskey({
            bundle: v.input.bundle,
            bundleKey: k,
            prfOutput: hex(v.input.prf_output),
            credentialId: fromB64url(v.input.credential_id)!,
            nonce: fromB64url(v.input.nonce)!,
        });
        expect(copy).toEqual(v.expected.copy);
        expect(toHex(passkeyKek(hex(v.input.prf_output)))).toBe(v.expected.kek);
        expect(new TextDecoder().decode(lockAad(copy))).toBe(v.expected.aad);
        const r = openWithPasskey(v.expected.copy, hex(v.input.prf_output), v.input.bundle);
        expect(r.ok && { ...opened(r), kid: r.bundleKey!.kid }).toEqual(v.expected.opens);
        expect(r.ok && toHex(r.bundleKey!.key)).toBe(v.input.bundle_key);
    });

    it.each<Case>(flat('open_v2'))('$label', (c: Any) => {
        expect(opened(openWithPasskey(c.input.copy, hex(c.input.prf_output), c.input.bundle))).toEqual(c.expected);
    });
});

describe('rotation vectors', () => {
    it.each<Case>(flat('rotate'))('$label', (c: Any) => {
        const i = c.input;
        const r = rotateLock({
            depth: i.depth,
            didOc: i.did_oc,
            identitySecret: hex(i.identity_secret),
            walletSecret: hex(i.wallet_secret),
            bundleKey: i.bundle_key === null ? null : { key: hex(i.bundle_key), kid: i.kid },
            ...(i.new_wallet_secret ? { newWalletSecret: hex(i.new_wallet_secret) } : {}),
            ...(i.new_bundle_key ? { newBundleKey: { key: hex(i.new_bundle_key), kid: i.new_kid } } : {}),
            nonce: fromB64url(i.nonce)!,
        });
        expect(r.bundle).toEqual(c.expected.bundle);
        expect([toHex(r.bundleKey.key), r.bundleKey.kid, toHex(r.walletSecret)]).toEqual([
            c.expected.bundle_key,
            c.expected.kid,
            c.expected.wallet_secret,
        ]);
        expect(new TextDecoder().decode(bundleAad(r.bundle))).toBe(c.expected.aad);
        expect(secretToMnemonic(r.walletSecret)).toBe(c.expected.phrase);
        const copies = i.copies.map((x: Any) => ({
            credential_id: x.credential_id,
            copy: lockKeyWithPasskey({
                bundle: r.bundle,
                bundleKey: r.bundleKey,
                prfOutput: hex(x.prf_output),
                credentialId: fromB64url(x.credential_id)!,
                nonce: fromB64url(x.nonce)!,
            }),
        }));
        expect(copies).toEqual(c.expected.copies);
        for (const [x, made] of i.copies.map((x: Any, n: number) => [x, c.expected.copies[n]])) {
            expect(opened(openWithPasskey(made.copy, hex(x.prf_output), c.expected.bundle))).toEqual(c.expected.opens);
        }
        // What each depth changes: W for new words and new lock, K for new lock and restore, never I.
        const keepsW = i.depth === 'restore';
        const keepsK = i.depth === 'new_words' && i.bundle_key !== null;
        expect(c.expected.wallet_secret === i.wallet_secret).toBe(keepsW);
        expect(c.expected.kid === i.kid).toBe(keepsK);
        expect(c.expected.opens.identity_secret).toBe(i.identity_secret);
    });

    it("kz01: new words leaves every v2 copy of K opening the new bundle, and kz03's new lock leaves none", () => {
        const words = byId('kz01').expected;
        const lock = byId('kz03').expected;
        for (const id of ['kl11', 'kl12']) {
            const v = byId(id);
            const r = openWithPasskey(v.expected.copy, hex(v.input.prf_output), words.bundle);
            expect(opened(r)).toEqual(words.opens);
            expect(opened(openWithPasskey(v.expected.copy, hex(v.input.prf_output), lock.bundle))).toEqual({ ok: false, reason: 'bundle_mismatch' });
        }
    });

    it('kz04: a restore keeps the recovery words, so the phrase copy kl03 still opens to the new bundle’s pair', () => {
        const restore = byId('kz04').expected;
        expect(restore.phrase).toBe(byId('kl03').expected.phrase);
        expect(opened(openWithPhrase(byId('kl03').expected.copy, restore.phrase))).toEqual(restore.opens);
    });

    it.each<Case>(flat('rotate_commit'))('$label', (c: Any) => {
        const i = c.input;
        const r = rotationCommit({
            depth: i.depth,
            didOc: i.did_oc,
            address: i.address,
            state: i.state,
            ...(i.new_credential ? { newCredential: i.new_credential } : {}),
            bundle: i.bundle,
            copies: i.copies,
        });
        expect(
            r.ok
                ? { ok: true, store: r.store.map((x) => x.credential_id), remove: r.remove, phrase: r.phrase, phrase_removed: r.phraseRemoved }
                : r
        ).toEqual(c.expected);
        if (r.ok) expect([r.bundle, r.store]).toEqual([i.bundle, i.copies]);
    });

    it('holds every lock and rotation category, so none silently stops being read', () => {
        expect(['lock_bundle', 'lock_v2', 'open_v2', 'rotate', 'rotate_commit'].map((cat) => flat(cat).length)).toEqual([1, 2, 10, 4, 20]);
        expect(flat('rotate').map((c: Any) => c.input.depth)).toEqual(['new_words', 'new_words', 'new_lock', 'restore']);
    });
});

const at = (key: string, step?: { anchoredAt?: number }) => (step?.anchoredAt !== undefined ? { [key]: step.anchoredAt } : {});

/** A state as the vectors write it: ids and heights, not whole records. */
const summary = (s: KeyHolderState): Any =>
    s.status === 'refused'
        ? {
              status: s.status,
              reason: s.reason,
              ...(s.cause ? { cause: s.cause.id, ...at('cause_anchored_at', s.cause), without: summary(s.cause.without) } : {}),
          }
        : s.status === 'unplaced'
          ? { status: s.status, unplaced: s.unplaced.id, ...at('unplaced_anchored_at', s.unplaced) }
          : s.status !== 'bound'
            ? s
            : {
              status: s.status,
              born: s.born,
              holder: s.holder,
              binding: s.binding.id,
              ...(s.takeover
                  ? {
                        takeover: s.takeover.id,
                        takeover_since: s.takeover.since.height,
                        ...(s.takeover.anchoredAt !== undefined ? { takeover_anchored_at: s.takeover.anchoredAt } : {}),
                    }
                  : {}),
              ...(s.retire ? { retire: s.retire.id, retire_reason: s.retire.reason } : {}),
              ...(s.read ? { read: s.read } : {}),
              ...(s.unplaced ? { unplaced: s.unplaced.id, ...at('unplaced_anchored_at', s.unplaced) } : {}),
              ...(s.unplacedTakeover
                  ? { unplaced_takeover: s.unplacedTakeover.id, unplaced_takeover_since: s.unplacedTakeover.since.height }
                  : {}),
          };

const resolve = (input: Any) => {
    // A vector may name the verifier's issuer terms; otherwise they are the file's (ki01).
    const terms = input.issuers ? { ...ctx, issuers: input.issuers, suspects: input.suspects ?? [] } : ctx;
    const base = input.suspects ? { ...terms, suspects: input.suspects } : terms;
    return resolveKeyHolder(input.address, input.lookup, input.namedBinding ? { ...base, namedBinding: input.namedBinding } : base);
};

describe('anchor digest vectors', () => {
    it.each<Case>(flat('anchor_digest'))('$label', (c: Any) => {
        expect(anchorDigest(c.input)).toBe(c.expected.digest);
        if (c.expected.preimage) expect(toHex(sha256(hex(c.expected.preimage)))).toBe(c.expected.digest);
    });
});

describe('pre-stamp vectors', () => {
    const copies = (input: Any): Any[] =>
        [input.lookup, input.wallet_records, input.address_records, input].flatMap((l: Any) => l?.records ?? (l?.envelope ? [l] : []));
    it.each<Case>(file.vectors.filter((v: Any) => v.prestamp))('$id gives what its twin with no anchor gives', (v: Any) => {
        const [pre, none] = v.cases;
        expect([pre.name.startsWith('pre-stamped'), none.name]).toEqual([true, 'no anchor']);
        expect(pre.expected).toEqual(none.expected);
        // The twin differs from it in one copy: there it carries a proof of its record id, here none.
        const stamped = copies(pre.input).filter((r: Any) => r.anchor?.digest === recordId(r.envelope.record));
        expect(stamped).toHaveLength(1);
        const twin = copies(none.input).filter((r: Any) => r.anchor === null && r.envelope.record === stamped[0].envelope.record);
        expect(twin).toHaveLength(1);
    });

    it('pins every ordering rule with one', () => {
        expect(file.vectors.filter((v: Any) => v.prestamp).map((v: Any) => v.category)).toEqual([
            'issuers',
            'record',
            'key_holder',
            'signature',
            'wallet_link',
            'wallet_link',
            'signature',
        ]);
    });
});

describe('record vectors', () => {
    it.each<Case>(flat('record'))('$label', (c: Any) => {
        const r = verifyRecord(c.input.envelope, ctx, c.input.anchor);
        expect(r.ok ? { ok: true, id: r.id, type: r.record.type, signed: r.signed } : r).toEqual(c.expected);
    });
});

describe('issuer vectors', () => {
    it.each<Case>(flat('issuers'))('$label', (c: Any) => {
        expect(resolveIssuers(c.input.named, c.input.lookup, blockHash)).toEqual(c.expected);
    });

    it("the file's own issuer records resolve to ki01's terms", () => {
        expect(issuers).toEqual(byId('ki01').expected);
    });
});

describe('key-holder vectors', () => {
    it.each<Case>(flat('key_holder'))('$label', (c: Any) => {
        expect(summary(resolve(c.input))).toEqual(c.expected);
    });
});

describe('signature vectors', () => {
    it.each<Case>(flat('signature'))('$label', (c: Any) => {
        expect(judgeSignature(resolve(c.input), c.evidence)).toEqual(c.expected);
    });
});

/** An authorization's fields as the vectors write them. */
const authFields = (i: Any): AuthorizeFields => ({
    didOc: i.did_oc,
    address: i.address,
    operation: i.operation,
    ...(i.credential_id !== undefined ? { credentialId: i.credential_id } : {}),
    nonce: i.nonce,
});

describe('authorize vectors', () => {
    it.each<Case>(flat('authorize'))('$label', (c: Any) => {
        const f = authFields(c.input);
        expect(authorizeText(f)).toBe(c.expected.text);
        expect(verifySignature(f.address, c.expected.text, c.expected.address_sig)).toBe(true);
    });

    it.each<Case>(flat('authorize_check'))('$label', (c: Any) => {
        const i = c.input;
        // The labels are honest: each signature is by signed_by over signed_text.
        if (i.address_sig) expect(verifySignature(i.signed_by, i.signed_text, i.address_sig)).toBe(true);
        const holder = resolveKeyHolder(i.authorize.address, i.lookup, ctx);
        expect(checkAuthorize({ ...authFields(i.authorize), addressSig: i.address_sig, holder })).toEqual(c.expected);
    });

    it.each<Case>(flat('authorize_malformed'))('$label', (c: Any) => {
        expect(() => authorizeText(authFields(c.input))).toThrow(TypeError);
        // A's good signature and A's taken-over state: only the field refuses.
        const good = byId('ka01').cases[0];
        const holder = resolveKeyHolder(good.input.address, byId('ka02').cases[0].input.lookup, ctx);
        expect(checkAuthorize({ ...authFields(c.input), addressSig: good.expected.address_sig, holder })).toEqual(c.expected);
    });
});

describe('sign vectors', () => {
    const ctxOf = (c: Any) => ({
        didOc: c.ctx.did_oc,
        address: c.ctx.address,
        now: c.ctx.now,
        ...(c.ctx.text_sha256 === undefined ? {} : { textSha256: c.ctx.text_sha256 }),
    });

    it.each<Case>(flat('sign'))('$label', (c: Any) => {
        const i = c.input;
        // A's key, from the derivation vector, signs exactly what the vector holds.
        const keyA = identityKeys(hex(byId('kd01').input.identity_secret));
        expect(keyA.address).toBe(i.ctx.address);
        expect(signable(i.purpose, i.text, ctxOf(i))).toEqual({ ok: true });
        expect(signFor(i.purpose, i.text, keyA, ctxOf(i))).toEqual(c.expected);
        expect(verifySignature(i.ctx.address, i.text, c.expected.signature)).toBe(true);
    });

    it.each<Case>(flat('sign_refused'))('$label', (c: Any) => {
        expect(signable(c.input.purpose, c.input.text, ctxOf(c.input))).toEqual(c.expected);
    });
});

describe('wallet record vectors', () => {
    it.each<Case>(flat('wallet_record'))('$label', (c: Any) => {
        const r = verifyWalletRecord(c.input.envelope, blockHash, c.input.anchor);
        expect(r.ok ? { ok: true, id: r.id, type: r.record.type, signed: r.signed } : r).toEqual(c.expected);
    });
});

/** A wallet's link as the vectors write it. */
const linkSummary = (s: WalletLinkState) =>
    s.status !== 'linked' ? s : { status: s.status, address: s.address, link: s.link.id, anchored_at: s.link.anchoredAt };

describe('wallet link vectors', () => {
    it.each<Case>([...flat('wallet_link'), ...flat('wallet_link_copies')])('$label', (c: Any) => {
        const { address, wallet, address_records, wallet_records, at } = c.input;
        const link = resolveWalletLink(wallet, wallet_records, { blockHash }, at);
        const verdict = judgeWalletLink({
            address,
            identity: resolveKeyHolder(address, address_records, ctx),
            link,
            wallet: resolveKeyHolder(wallet, wallet_records, ctx),
        });
        expect({ link: linkSummary(link), verdict }).toEqual(c.expected);
    });
});

describe('publication vectors', () => {
    it.each<Case>(flat('publication'))('$label', (c: Any) => {
        expect(publicationTags(c.input)).toEqual(c.expected);
        // The d tag names the record's own id, so no record replaces another under one key.
        expect(c.expected[0][1].endsWith(`:${recordId(c.input)}`)).toBe(true);
    });

    it.each<Case>(flat('publication_no_bare_address'))('$label', (c: Any) => {
        const r = parseRecord(c.input) as Any;
        const addresses = [r.address, r.wallet, r.old, r.new].filter(Boolean);
        const bare = publicationTags(c.input).filter(([k, v]) => k === 't' && addresses.includes(v));
        expect({ bare_address_tags: bare }).toEqual(c.expected);
    });
});

describe('handover vectors', () => {
    const fieldsOf = (f: Any): HandoverFields => ({
        didOc: f.did_oc,
        address: f.address,
        binding: f.binding,
        takeoverId: f.takeover_id,
        frameKey: f.frame_key,
    });
    const boundOf = (b: Any) => ({ didOc: b.did_oc, address: b.address });

    it.each<Case>(flat('custody_seal'))('$label', async (c: Any) => {
        const { sealed, bound } = c.input;
        expect(toHex(custodySealAad({ ...boundOf(bound), kid: sealed.kid }))).toBe(c.expected.aad);
        const r = await openCustodySeal(sealed, hex(c.input.seal_private_key), boundOf(bound));
        expect(r.ok && toHex(r.identitySecret)).toBe(c.expected.identity_secret);
        // ochk.io's seal, rebuilt with the vector's fixed ephemeral key, is the committed one.
        const key = { kid: sealed.kid, publicKey: fromB64url(file.burn_keys.custody_seal.public_key)! };
        expect(await sealCustodyWith(hex(c.expected.identity_secret), key, boundOf(bound), hex(c.input.ephemeral_ikm))).toEqual(
            sealed
        );
    });

    it.each<Case>(flat('custody_reseal'))('$label', async (c: Any) => {
        const { sealed, bound, to } = c.input;
        const opened = await openCustodySeal(sealed, hex(c.input.seal_private_key), boundOf(bound));
        if (!opened.ok) throw new Error(opened.reason);
        expect(to).toEqual({ kid: file.burn_keys.next_custody_seal.kid, public_key: file.burn_keys.next_custody_seal.public_key });
        const resealed = await sealCustodyWith(
            opened.identitySecret,
            { kid: to.kid, publicKey: fromB64url(to.public_key)! },
            boundOf(bound),
            hex(c.input.ephemeral_ikm)
        );
        expect(resealed).toEqual(c.expected.resealed);
        expect(toHex(custodySealAad({ ...boundOf(bound), kid: to.kid }))).toBe(c.expected.aad);
        const again = await openCustodySeal(resealed, hex(c.expected.opens_with), boundOf(bound));
        expect(again.ok && toHex(again.identitySecret)).toBe(c.expected.identity_secret);
        const old = await openCustodySeal(resealed, hex(c.input.seal_private_key), boundOf(bound));
        expect(old.ok).toBe(c.expected.old_key_opens);
    });

    it.each<Case>(flat('custody_seal_refused'))('$label', async (c: Any) => {
        expect(await openCustodySeal(c.input.sealed, hex(c.input.seal_private_key), boundOf(c.input.bound))).toEqual(c.expected);
    });

    it.each<Case>(flat('handover'))('$label', async (c: Any) => {
        const f = fieldsOf(c.input.fields);
        expect(new TextDecoder().decode(handoverAad(f))).toBe(c.expected.aad);
        // The opener's seal, rebuilt with the vector's fixed ephemeral key, is the committed blob.
        expect(await sealHandoverWith(hex(c.input.identity_secret), f, hex(c.input.ephemeral_ikm))).toEqual(c.expected.handover);
        const r = await openHandover(c.input.handover, hex(c.input.frame_private_key), f);
        expect(r.ok && toHex(r.identitySecret)).toBe(c.expected.identity_secret);
        expect(c.input.fields.frame_key).toBe(file.burn_keys.frame.public_key);
    });

    it.each<Case>(flat('handover_refused'))('$label', async (c: Any) => {
        const r = await openHandover(c.input.handover, hex(c.input.frame_private_key), fieldsOf(c.input.fields));
        expect(r).toEqual(c.expected);
    });

    it.each<Case>(flat('takeover_request'))('$label', (c: Any) => {
        const i = c.input;
        const request = signTakeover({ binding: i.binding, keys: identityKeys(hex(i.identity_secret)), issuer: i.issuer, since: i.since });
        // The record and the BIP-322 signature are deterministic; BIP-340 is not, so both Nostr signatures verify.
        expect({ record: request.record, address_sig: request.address_sig }).toEqual({
            record: c.expected.record,
            address_sig: c.expected.address_sig,
        });
        const nostr = parseRecord(c.expected.record) as Any;
        for (const sig of [request.nostr_sig, c.expected.nostr_sig]) {
            expect(schnorr.verify(sig, sha256(utf8(c.expected.record)), nostr.nostr)).toBe(true);
        }
        expect(verifySignature(nostr.address, c.expected.record, c.expected.address_sig)).toBe(true);
        // kr03's takeover: the same record and signatures, and only the issuer's added.
        const { issuer_sig: _issuer, ...kr03 } = byId('kr03').input.envelope;
        expect(kr03).toEqual(c.expected);
    });

    it('holds every handover category, so none silently stops being read', () => {
        const count = (cat: string) => flat(cat).length;
        expect(
            ['custody_seal', 'custody_seal_refused', 'custody_reseal', 'handover', 'handover_refused', 'takeover_request'].map(
                count
            )
        ).toEqual([1, 6, 1, 1, 9, 1]);
    });
});

describe('opener text vectors', () => {
    const pinned = (name: string) => fromB64url(file.burn_keys[name].public_key)!;
    const verifies = (sig: string, text: string, name: string) => ed25519.verify(fromB64url(sig)!, utf8(text), pinned(name));

    it('holds burn keys whose public keys are their seeds', () => {
        for (const name of ['handover_signer', 'opener']) {
            const k = file.burn_keys[name];
            expect(fromB64url(k.public_key)).toEqual(ed25519.getPublicKey(hex(k.seed)));
        }
    });

    it.each<Case>(flat('opener_job'))('$label', (c: Any) => {
        const text = jobText(c.input.kid, c.input.job);
        expect(text).toBe(c.expected.text);
        expect(text).toContain(`binding_sha256: ${c.expected.binding_sha256}\n`);
        expect(toHex(sha256(utf8(c.input.job.binding)))).toBe(c.expected.binding_sha256);
        expect(c.input.kid).toBe(file.burn_keys.handover_signer.kid);
        expect(verifies(c.expected.sig, text, 'handover_signer')).toBe(true);
        expect(verifies(c.expected.sig, text, 'opener')).toBe(false);
    });

    it.each<Case>(flat('opener_job_refused'))('$label', (c: Any) => {
        const text = jobText(c.input.kid, c.input.job);
        expect({ verifies: verifies(c.input.sig, text, 'handover_signer') }).toEqual(c.expected);
    });

    it.each<Case>(flat('opener_reseal_job'))('$label', (c: Any) => {
        const text = resealJobText(c.input.kid, c.input.job);
        expect(text).toBe(c.expected.text);
        expect(text).toContain(`binding_sha256: ${c.expected.binding_sha256}\n`);
        expect(toHex(sha256(utf8(c.input.job.binding)))).toBe(c.expected.binding_sha256);
        expect(c.input.kid).toBe(file.burn_keys.handover_signer.kid);
        expect(verifies(c.expected.sig, text, 'handover_signer')).toBe(true);
        expect(verifies(c.expected.sig, text, 'opener')).toBe(false);
    });

    it.each<Case>(flat('opener_reseal_job_refused'))('$label', (c: Any) => {
        const text = resealJobText(c.input.kid, c.input.job);
        expect({ verifies: verifies(c.input.sig, text, 'handover_signer') }).toEqual(c.expected);
    });

    it.each<Case>(flat('opener_request'))('$label', (c: Any) => {
        const i = c.input;
        const text = requestText(i.kid, i.method, i.path, i.ts, utf8(i.body));
        expect(text).toBe(c.expected.text);
        expect(toHex(sha256(utf8(i.body)))).toBe(c.expected.body_sha256);
        expect(i.kid).toBe(file.burn_keys.opener.kid);
        expect(verifies(c.expected.sig, text, 'opener')).toBe(true);
        expect(verifies(c.expected.sig, text, 'handover_signer')).toBe(false);
    });

    it.each<Case>(flat('opener_request_refused'))('$label', (c: Any) => {
        const i = c.input;
        const text = requestText(i.kid, i.method, i.path, i.ts, utf8(i.body));
        expect({ verifies: verifies(i.sig, text, 'opener') }).toEqual(c.expected);
    });

    it('holds every opener category, so none silently stops being read', () => {
        const count = (cat: string) => flat(cat).length;
        expect(
            [
                'opener_job',
                'opener_job_refused',
                'opener_reseal_job',
                'opener_reseal_job_refused',
                'opener_request',
                'opener_request_refused',
            ].map(count)
        ).toEqual([1, 14, 1, 13, 3, 6]);
    });
});
