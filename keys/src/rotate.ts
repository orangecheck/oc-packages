// Replacing W (README §3, the rotation): one frame operation, wallet_rotate, at a depth ochk.io fixes when it issues
// the change's ticket. The frame builds the new bundle with rotateLock; ochk.io decides what its commit stores, keeps
// and deletes with rotationCommit, from its own state and the finish's bundle and copies alone.
import { equal, randomSecret } from './bytes';
import { isBundleKey, isLockBundle, isLockedKeyCopy, lockBundle, makeBundleKey } from './lock';
import type { BundleKey, LockBundle, LockedKeyCopy, PasskeyCopy } from './lock';

/** new_words replaces W under the same K; new_lock replaces W and K; restore keeps I and W under a new K. */
export const ROTATE_DEPTHS = ['new_words', 'new_lock', 'restore'] as const;
export type RotateDepth = (typeof ROTATE_DEPTHS)[number];

export const isRotateDepth = (v: unknown): v is RotateDepth => (ROTATE_DEPTHS as readonly unknown[]).includes(v);

/** What a rotation locks. The caller zeroes the key and W once each copy is made. */
export interface Rotated {
    bundle: LockBundle;
    /** The K the new bundle is under, to wrap under each passkey that keeps a copy. */
    bundleKey: BundleKey;
    /** W after the rotation: a new one for new_words and new_lock, the same one for a restore. */
    walletSecret: Uint8Array;
}

/**
 * In the frame, once the lock is open: the new bundle for `depth`. new_words draws W' and keeps K, or makes K on an
 * account that has none; new_lock draws W' and K'; a restore keeps I and W under a new K'. Throws a TypeError on
 * anything it cannot lock.
 */
export function rotateLock(args: {
    depth: RotateDepth;
    didOc: string;
    identitySecret: Uint8Array;
    walletSecret: Uint8Array;
    /** K, as the unlock gave it: null on an account with no bundle, and on every restore, which cannot read K. */
    bundleKey: BundleKey | null;
    /** Only for reproducible vectors; leave them out. */
    newWalletSecret?: Uint8Array;
    newBundleKey?: BundleKey;
    nonce?: Uint8Array;
}): Rotated {
    const { depth, bundleKey: old } = args;
    if (!isRotateDepth(depth)) throw new TypeError('depth must be new_words, new_lock or restore');
    if (!(args.walletSecret instanceof Uint8Array) || args.walletSecret.length !== 32) {
        throw new TypeError('wallet secret must be 32 bytes');
    }
    if (old !== null && !isBundleKey(old)) throw new TypeError('bundle key must be 32 bytes with a 16-byte kid');
    if (args.newBundleKey !== undefined && !isBundleKey(args.newBundleKey)) {
        throw new TypeError('bundle key must be 32 bytes with a 16-byte kid');
    }
    if (depth === 'restore') {
        if (old !== null) throw new TypeError('a restore has no bundle key to keep');
        if (args.newWalletSecret !== undefined) throw new TypeError('a restore keeps the wallet secret');
    }
    const keepK = depth === 'new_words' && old !== null;
    if (keepK && args.newBundleKey !== undefined) throw new TypeError('new words keeps the bundle key');

    const walletSecret =
        depth === 'restore' ? args.walletSecret.slice() : (args.newWalletSecret?.slice() ?? randomSecret());
    const fresh = args.newBundleKey ?? (keepK ? null : makeBundleKey());
    const bundleKey: BundleKey = keepK ? { key: old.key.slice(), kid: old.kid } : { key: fresh!.key.slice(), kid: fresh!.kid };
    try {
        if (depth !== 'restore' && equal(walletSecret, args.walletSecret)) {
            throw new TypeError('the new wallet secret must not be the old one');
        }
        if (!keepK && old !== null && (bundleKey.kid === old.kid || equal(bundleKey.key, old.key))) {
            throw new TypeError('a new lock needs a new bundle key');
        }
        const bundle = lockBundle({
            identitySecret: args.identitySecret,
            walletSecret,
            didOc: args.didOc,
            bundleKey,
            ...(args.nonce ? { nonce: args.nonce } : {}),
        });
        return { bundle, bundleKey, walletSecret };
    } catch (e) {
        walletSecret.fill(0);
        bundleKey.key.fill(0);
        throw e;
    }
}

/** An account's lock as ochk.io holds it, read for a rotation's commit. */
export interface LockState {
    /** The account's bundle, or null while it has only v1 copies. */
    bundle: LockBundle | null;
    /** Each lock passkey's credential id and its stored copy. */
    copies: { credential_id: string; copy: PasskeyCopy }[];
    /** Whether the account has a phrase copy. */
    phrase: boolean;
}

export type RotationRefusal =
    | 'malformed' // a bundle or copy that is not a v2 lock of this account under the bundle's kid, or a copy twice
    | 'depth_mismatch' // new words under another K, or a new lock or restore under the same K
    | 'no_phrase' // a restore on an account with no phrase copy
    | 'unknown_credential' // a copy for a passkey the account does not have, or that is not a restore's new one
    | 'last_way_in'; // no passkey would open the new bundle, or a restore leaves its new passkey without a copy

export type RotationCommit =
    | {
          ok: true;
          /** The new bundle, stored in place of the account's. */
          bundle: LockBundle;
          /** Copies stored, each in place of that passkey's copy if it has one. */
          store: { credential_id: string; copy: LockedKeyCopy }[];
          /** Passkeys whose copy is deleted and not replaced: they no longer open the key. */
          remove: string[];
          /** The phrase copy: kept by a restore, which keeps W; deleted otherwise, as it is under the old W. */
          phrase: 'keep' | 'delete';
          /** phrase_removed_at: cleared so new words can be stored; left as it was by a restore. */
          phraseRemoved: 'clear' | 'keep';
      }
    | { ok: false; reason: RotationRefusal };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * At ochk.io, in the finish's transaction: what a rotation of `depth` commits. The depth, account and state are
 * ochk.io's own; only `bundle` and `copies` come from the frame, as JSON.parse gave them. Checks in order and stops
 * at the first failure; never throws.
 */
export function rotationCommit(a: {
    depth: RotateDepth;
    didOc: string;
    address: string;
    state: LockState;
    /** On a restore, the new passkey's credential id, once ochk.io has checked its registration; never otherwise. */
    newCredential?: string;
    bundle: unknown;
    copies: unknown;
}): RotationCommit {
    const bad = (reason: RotationRefusal) => ({ ok: false as const, reason });
    const restore = a.depth === 'restore';
    if (!isRotateDepth(a.depth) || restore !== (typeof a.newCredential === 'string')) return bad('malformed');
    const bundle = a.bundle;
    if (!isLockBundle(bundle) || bundle.did_oc !== a.didOc || bundle.address !== a.address) return bad('malformed');
    if (!Array.isArray(a.copies)) return bad('malformed');
    const store: { credential_id: string; copy: LockedKeyCopy }[] = [];
    const stored = new Set<string>();
    for (const x of a.copies as unknown[]) {
        if (!isObject(x) || Object.keys(x).sort().join() !== 'copy,credential_id') return bad('malformed');
        const c = x.copy;
        if (!isLockedKeyCopy(c) || c.credential_id !== x.credential_id || stored.has(c.credential_id)) return bad('malformed');
        if (c.did_oc !== a.didOc || c.address !== a.address || c.kid !== bundle.kid) return bad('malformed');
        stored.add(c.credential_id);
        store.push({ credential_id: c.credential_id, copy: c });
    }

    const old = a.state.bundle;
    const sameK = old !== null && old.kid === bundle.kid;
    if (a.depth === 'new_words' ? old !== null && !sameK : sameK) return bad('depth_mismatch');
    if (restore && !a.state.phrase) return bad('no_phrase');
    const held = new Set(a.state.copies.map((c) => c.credential_id));
    if (store.some((s) => !held.has(s.credential_id) && s.credential_id !== a.newCredential)) return bad('unknown_credential');

    // New words keeps every v2 copy of the same K; a new lock and a restore keep only the copies they store.
    const kept = sameK ? a.state.copies.filter((c) => c.copy.v === 2 && c.copy.kid === bundle.kid).map((c) => c.credential_id) : [];
    const after = new Set([...kept, ...stored]);
    if (after.size === 0 || (restore && !stored.has(a.newCredential!))) return bad('last_way_in');
    return {
        ok: true,
        bundle,
        store,
        remove: a.state.copies.map((c) => c.credential_id).filter((id) => !after.has(id)),
        phrase: restore ? 'keep' : 'delete',
        phraseRemoved: restore ? 'keep' : 'clear',
    };
}
