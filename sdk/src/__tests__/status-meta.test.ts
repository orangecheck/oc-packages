/**
 * STATUS_META's severities say what a code means to a reader: an unread is a
 * warning, never an error, since nothing is concluded; a refusal is an error;
 * only a verified signature or a confirmed bond is a success.
 */
import { describe, expect, it } from 'vitest';

import { STATUS_META } from '../messages';
import type { StatusCode } from '../types';
import { unreadReason } from '../unread';

const CODES = Object.keys(STATUS_META) as StatusCode[];

describe('STATUS_META severity', () => {
    it('every unread code is a warning', () => {
        const unread = CODES.filter((c) => unreadReason([c]) === c);
        expect(unread.sort()).toEqual(['chain_unread', 'provider_refused_unread', 'sig_key_unread', 'utxo_cap_unread']);
        for (const c of unread) expect([c, STATUS_META[c].severity]).toEqual([c, 'warn']);
    });

    it('a key-holder refusal is an error, as an invalid signature is', () => {
        expect(STATUS_META.sig_key_held.severity).toBe('error');
        expect(STATUS_META.sig_invalid.severity).toBe('error');
    });

    it('only a verified signature or a confirmed bond is a success', () => {
        const success = CODES.filter((c) => STATUS_META[c].severity === 'success');
        expect(success.sort()).toEqual(['bond_confirmed', 'sig_ok_bip322', 'sig_ok_legacy']);
    });
});
