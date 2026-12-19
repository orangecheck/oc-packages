/**
 * @orangecheck/legal — `vault` profile.
 *
 * vault.ochk.io: an end-to-end-encrypted secrets vault sold as paid SaaS.
 * Client-side AES-256-GCM; OrangeCheck stores opaque ciphertext only and
 * cannot read vault contents. Payment is inbound-only Bitcoin ON-CHAIN — no
 * fund custody — so the stubs cover pricing and refund
 * durability rather than money movement.
 */

import type { DocSpec } from '../types';
import {
    acceptableUse,
    changesToTerms,
    disputeResolution,
    eligibility,
    indemnification,
    intellectualProperty,
    limitationOfLiability,
    miscellaneous,
    privacyChanges,
    privacyChildren,
    privacyRegional,
    privacyRights,
    privacyTransfers,
} from './clauses';

const COMMERCIAL_NOTE =
    '**OC Vault is a commercial product operated by OrangeCheck**, available at vault.ochk.io. It is distinct from the OrangeCheck protocol sites; the Terms at [ochk.io/terms](https://ochk.io/terms) do not govern OC Vault. These Terms do.';

const terms: DocSpec = {
    kind: 'terms',
    eyebrow: 'terms',
    title: 'Terms of service',
    description:
        'The terms governing your use of OC Vault — an end-to-end-encrypted secrets vault. Client-side encryption; OrangeCheck stores ciphertext only and cannot read your data.',
    metaTitle: 'Terms of Service — OC Vault',
    metaDescription:
        'Terms of service for OC Vault (vault.ochk.io): an end-to-end-encrypted secrets vault. Client-side encryption, on-chain Bitcoin payment, no fund custody.',
    effective: '2026-05-15',
    updated: '2026-12-07',
    preamble: [
        {
            kind: 'callout',
            emphatic: true,
            text: 'By accessing or using OC Vault, you agree to be bound by these Terms. If you do not agree, do not use the Service. These Terms contain a binding-arbitration, class-action, and jury-trial waiver and important limitations on liability.',
        },
        { kind: 'callout', text: COMMERCIAL_NOTE },
    ],
    sections: [
        {
            id: 'overview',
            heading: 'overview',
            hint: 'what oc vault is',
            blocks: [
                {
                    kind: 'para',
                    text: 'OC Vault stores passwords, one-time-password seeds, API keys, notes, and small files. Every item is **encrypted client-side** in your browser under a vault key that only your passphrase or recovery code unlocks; we store that key only in sealed form. When you sync to the cloud, OrangeCheck stores an opaque encrypted blob — **OrangeCheck cannot read your vault contents, item names, or item types.**',
                },
                {
                    kind: 'para',
                    text: 'OC Vault is built on the OC Lock protocol. It is **not** a custodial service for funds and does not take possession of any cryptocurrency.',
                },
            ],
        },
        {
            id: 'accounts',
            heading: 'accounts',
            blocks: [
                {
                    kind: 'para',
                    text: 'You sign in with your OrangeCheck account: a Bitcoin address you prove via BIP-322, an email one-time code, or Google/GitHub. Your entries are encrypted under a vault key that your vault passphrase (or recovery code) unlocks; signing in does not decrypt anything. You are responsible for keeping that passphrase and recovery code safe.',
                },
            ],
        },
        {
            id: 'plans-billing',
            heading: 'plans, payment & billing',
            hint: 'on-chain · inbound only',
            blocks: [
                {
                    kind: 'para',
                    text: 'OC Vault offers a free tier and paid tiers purchased with Bitcoin **on-chain**. OrangeCheck **receives** payment and never sends funds to users; OC Vault holds no custodial balance for you. Every paid tier is a **prepaid period** that expires and does not auto-renew — there is no perpetual or "lifetime" tier, and none is sold. The current tiers, their prices and their period lengths are published at [vault.ochk.io/pricing](https://vault.ochk.io/pricing), which is the authoritative price list; prices are not restated here so that this document cannot contradict it. All paid tiers are subject to the **service limits** below.',
                },
                {
                    kind: 'stub',
                    text: 'The full commercial terms for paid tiers — billing cycle and renewal behavior, the refund and cancellation policy, proration, and the consequences of non-renewal for stored data — are being finalized for publication. This section will be completed following review by counsel.',
                },
            ],
        },
        {
            id: 'service-limits',
            heading: 'service limits',
            hint: 'storage · per-entry size · bandwidth',
            blocks: [
                {
                    kind: 'para',
                    text: 'Every tier is subject to the following service limits. They are deliberately set well above the needs of a personal password vault but bound the storage and bandwidth a single account may consume on the shared infrastructure. The limits are **enforced in code**; exceeding them returns an HTTP 507 (storage) or 429 (rate) response.',
                },
                { kind: 'subhead', text: 'storage' },
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'entries per personal vault',
                            v: 'up to **5,000** entries (envelope ids). A brand-new entry counts against this ceiling; replacing an existing entry does not.',
                        },
                        {
                            k: 'entries per team vault',
                            v: 'up to **5,000** entries, shared across team members.',
                        },
                        {
                            k: 'per-entry size',
                            v: 'each entry\'s ciphertext is capped at **1.25 MB** (≈ 1 MB of plaintext payload — sufficient for any password, TOTP seed, API key, note, or small file).',
                        },
                        {
                            k: 'total ciphertext per personal vault',
                            v: 'up to **≈ 1 GiB** (1,073,741,824 bytes) of ciphertext per identity. Typical real-world vaults are well under 50 MB.',
                        },
                        {
                            k: 'total ciphertext per team vault',
                            v: 'up to **≈ 2 GiB** of ciphertext per team.',
                        },
                    ],
                },
                { kind: 'subhead', text: 'bandwidth & request rate' },
                {
                    kind: 'para',
                    text: 'The API is rate-limited per IP address as a fair-use measure. Current ceilings: up to **1,000 blob reads / writes per minute**, **120 manifest listings per minute**, and **30 escrow-key writes per minute**. Exceeding a limit returns HTTP 429; legitimate clients retry with backoff. There is no per-month bandwidth cap; the delta-sync protocol makes a steady-state sync fetch only the change manifest, so day-to-day bandwidth use is negligible.',
                },
                { kind: 'subhead', text: 'adjustments' },
                {
                    kind: 'para',
                    text: 'OrangeCheck may adjust these limits with reasonable advance notice — for example, to defend the service against abuse, to keep pace with infrastructure costs, or to lift a ceiling that is constraining legitimate use. We will not lower a limit below a number that would reduce **existing** data already stored under a paid tier without offering an export and a reasonable migration window.',
                },
            ],
        },
        {
            id: 'continuity',
            heading: 'continuity & export',
            blocks: [
                {
                    kind: 'para',
                    text: 'The encrypted backup (settings → encrypted backup) is free on every tier. It writes one file holding your vault key and every entry, sealed under a passphrase you choose (scrypt, then AES-256-GCM), so it restores on any device and stays decryptable with standard, open primitives if OC Vault is discontinued. The plain export holds entries without the key and is readable only where your vault key already is.',
                },
                {
                    kind: 'stub',
                    text: 'The wind-down notice period and the continuity commitments OrangeCheck offers if the Service is discontinued are being finalized for publication. This section will be completed following review by counsel.',
                },
            ],
        },
        {
            id: 'your-data',
            heading: 'your data & encryption',
            hint: 'you hold the only key',
            blocks: [
                {
                    kind: 'callout',
                    emphatic: true,
                    text: 'ORANGECHECK CANNOT READ, RECOVER, OR RESET YOUR VAULT. IF YOU LOSE YOUR VAULT KEY AND ALL RECOVERY FACTORS, YOUR ENCRYPTED DATA IS PERMANENTLY UNRECOVERABLE — BY YOU AND BY US. THIS IS THE INTENDED SECURITY PROPERTY, NOT A DEFECT.',
                },
                {
                    kind: 'para',
                    text: 'You are solely responsible for safeguarding your vault key and any recovery material, for the lawfulness of what you store, and for maintaining your own independent backups of anything critical.',
                },
            ],
        },
        acceptableUse,
        intellectualProperty,
        {
            id: 'third-parties',
            heading: 'third parties',
            blocks: [
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'payment processing',
                            v: 'Bitcoin payments are processed via a self-hosted BTCPay Server; we do not guarantee the availability of the Bitcoin network or of any payment processor',
                        },
                        {
                            k: 'storage / hosting',
                            v: 'encrypted blobs are stored with third-party infrastructure providers; they receive ciphertext only',
                        },
                    ],
                },
            ],
        },
        {
            id: 'disclaimers',
            heading: 'disclaimers & warranties',
            hint: 'as-is · no warranty',
            blocks: [
                {
                    kind: 'callout',
                    emphatic: true,
                    text: 'THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE", WITH ALL FAULTS AND WITHOUT WARRANTY OF ANY KIND. TO THE MAXIMUM EXTENT PERMITTED BY LAW, ORANGECHECK DISCLAIMS ALL WARRANTIES, EXPRESS, IMPLIED, AND STATUTORY — INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND ACCURACY — AND DOES NOT WARRANT THAT THE SERVICE WILL BE UNINTERRUPTED OR THAT STORED DATA WILL BE FREE FROM LOSS.',
                },
                {
                    kind: 'para',
                    text: 'Maintain your own backups of anything critical. The encryption design that prevents OrangeCheck from reading your data also prevents OrangeCheck from recovering it.',
                },
            ],
        },
        limitationOfLiability,
        indemnification,
        eligibility,
        changesToTerms,
        disputeResolution,
        miscellaneous,
    ],
    summary:
        'summary: end-to-end encrypted; orangecheck stores ciphertext only and cannot recover your vault. pricing and refund terms are being finalized — see the marked sections.',
};

const privacy: DocSpec = {
    kind: 'privacy',
    eyebrow: 'privacy',
    title: 'Privacy policy',
    description:
        'How OC Vault handles data. End-to-end encrypted by design — OrangeCheck stores opaque ciphertext and cannot read your vault, item names, or item types.',
    metaTitle: 'Privacy Policy — OC Vault',
    metaDescription:
        'OC Vault privacy policy. End-to-end encrypted; OrangeCheck stores ciphertext only and cannot read your vault contents.',
    effective: '2026-05-15',
    updated: '2026-12-19',
    preamble: [
        {
            kind: 'callout',
            text: "**What changed, 8 October to 19 December 2026.** We corrected this policy where it did not say what is kept or who sees it, and on 19 December named the relays and block explorers the web app reads from in your browser when it checks who holds a key. Newest first; the [changelog](https://github.com/orangecheck/oc-packages/blob/main/legal/CHANGELOG.md) lists every change.",
        },
        {
            kind: 'bullets',
            items: [
                { k: "19 December", v: "where the web app checks who holds the key behind a signature, your browser reads Nostr relays and mempool.space or blockstream.info; each sees your IP address." },
                { k: "20 November", v: "page views are counted only by our own cookieless analytics at insights.ochk.io; no third-party analytics service counts them." },
                { k: "31 October", v: "an emailed team invite keeps the invitee's address on the invite and shows it to the team's managers, the email goes through our email provider (Resend), and its link carries the team key only sealed under a one-time code." },
                { k: "29 October", v: "the browser extension is described. Deleting your account removes the sealed vault key and the rest of your vault data, keeps payment records under a keyed id, and is refused while you own a team that still has other members." },
                { k: "8 October", v: "your vault is filed under your did:oc, and the vault key is stored on our server, sealed under your passphrase and your recovery code." },
            ],
        },
    ],
    sections: [
        {
            id: 'principles',
            heading: 'our principles',
            hint: 'zero-knowledge by design',
            blocks: [
                {
                    kind: 'para',
                    text: 'OC Vault is designed so that OrangeCheck cannot read your data. Encryption and decryption happen in your browser. What OrangeCheck stores is an opaque, double-encrypted blob with no readable item names, types, or contents.',
                },
            ],
        },
        {
            id: 'what-we-collect',
            heading: 'information we collect',
            blocks: [
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'account id',
                            v: 'the opaque did:oc of the OrangeCheck account you sign in with; your vault is filed under it',
                        },
                        {
                            k: 'sealed vault key',
                            v: 'your vault key, encrypted under your passphrase and under your recovery code, so a new device can unlock; OrangeCheck cannot open it without one of them',
                        },
                        {
                            k: 'team email (optional)',
                            v: 'if you choose to show teammates an email address in a team vault, that address',
                        },
                        {
                            k: 'emailed team invite',
                            v: "if a team manager emails you an invite: your email address, which is kept on the invite and shown to the team's managers, and sent with the invite link through our email provider (Resend). The link carries the team key only sealed under a one-time code the manager gives you themselves; OrangeCheck never sees the code or the key. The invite is deleted when a manager revokes it, with the team, or when the account that sent or claimed it is deleted",
                        },
                        {
                            k: 'payment records',
                            v: 'for paid tiers: the BTCPay invoice id, sats paid, tier, and entitlement expiry. No card number, no billing address',
                        },
                        {
                            k: 'encrypted blobs',
                            v: 'opaque ciphertext filed under your account id — OrangeCheck cannot decrypt it',
                        },
                        {
                            k: 'per-item metadata',
                            v: 'one row per stored item, carrying its opaque envelope id and a last-updated timestamp. That means we CAN see how many items you store and when each last changed — the count is what enforces the per-account item ceiling in the service limits, and the timestamp is what lets a second device know which items to re-sync. We cannot see what any item is: not its contents, not its name, not its type. This entry previously appeared on the "what we cannot see" list, which was wrong.',
                        },
                        {
                            k: 'access tokens',
                            v: 'for developer / CLI / CI access: an SHA-256 hash of each token, an optional label, the granted scope (read or read-write), creation / last-used / optional expiry timestamps. We never store the token itself — only its hash.',
                        },
                        {
                            k: 'technical data',
                            v: 'IP address and request metadata, for security and rate limiting',
                        },
                    ],
                },
            ],
        },
        {
            id: 'what-we-cannot-see',
            heading: 'what we cannot see',
            blocks: [
                {
                    kind: 'bullets',
                    items: [
                        'The contents of any vault item',
                        'The names, titles, or types of your items',
                        'Your vault key in usable form, your passphrase, or your recovery code — we hold the key only sealed under them',
                        'Your access tokens (only the SHA-256 hash is stored)',
                    ],
                },
            ],
        },
        {
            id: 'surfaces',
            heading: 'vault surfaces (web, extension, CLI, SDK)',
            hint: 'same vault, same zero-knowledge guarantee',
            blocks: [
                {
                    kind: 'para',
                    text: 'The same encrypted vault is reachable from the web app, the browser extension, and the CLI and SDK. The zero-knowledge guarantee — that OrangeCheck only ever holds ciphertext — applies to all of them.',
                },
                { kind: 'subhead', text: 'checking who holds a key (web app)' },
                {
                    kind: 'para',
                    text: "Where the web app checks who holds the key behind a signature (a device on your account, and an import from another vault), your browser reads the identity key records of that address and of orangecheck from the Nostr relays relay.ochk.io, nos.lol, relay.primal.net, nostr.mom and nostr-01.yakihonne.com, and the block headers that date them from mempool.space or blockstream.info. Each of these sees your IP address and when you asked, and each relay sees which address was checked. We send them nothing about you ourselves.",
                },
                { kind: 'subhead', text: 'browser extension (not in a store yet)' },
                {
                    kind: 'para',
                    text: 'The OC Vault browser extension is built for Chrome and Firefox but is not yet in either browser\'s store; its source is public at [github.com/orangecheck/oc-vault-extension](https://github.com/orangecheck/oc-vault-extension), and you can build and load it yourself. It fetches the same encrypted blobs the web app does, may cache them **as ciphertext** in extension storage, and decrypts in its service worker only after you unlock it. The vault key lives in memory and a RAM-only `storage.session` slot and is never written to disk in the clear; if you turn on passkey unlock, it is also stored sealed to your passkey. The content script that offers autofill receives only **one entry\'s username and password at fill time**; it never receives the vault key or the entry index. The extension talks only to vault.ochk.io, and to ochk.io for sign-in: no analytics, no telemetry, no remote code.',
                },
                { kind: 'subhead', text: 'developer platform — access tokens, CLI, SDK, GitHub Action' },
                {
                    kind: 'para',
                    text: 'For headless access (`oc-vault` CLI, the `@orangecheck/vault-core` SDK, CI / GitHub Actions), you may mint **access tokens** at [vault.ochk.io/vault/developer](https://vault.ochk.io/vault/developer). A token authorizes **transport only** — it lets the caller fetch your encrypted blobs and the passphrase-wrapped escrow, and (for tokens minted with a write scope) write new ciphertext. **A token carries no key material:** a leaked token yields only ciphertext, the same thing the server already holds. The passphrase still performs decryption in your local process and is never transmitted. We store only the SHA-256 hash of each token; tokens can be revoked at any time from the same page.',
                },
            ],
        },
        {
            id: 'cookies',
            heading: 'cookies & analytics',
            blocks: [
                {
                    kind: 'para',
                    text: 'No cookies of vault.ochk.io\'s own. The family sign-in cookie `oc_session` (set by ochk.io: HttpOnly; Secure; SameSite=None; Domain=.ochk.io; 30 days) and the appearance cookies `oc_theme`, `oc_skin`, `oc_motion` and `oc_logo` (your logo choice, set only when you open a page with `?logo=` in its address) apply here. Your vault data lives in your browser\'s IndexedDB, under your account. Page views are counted only by our own first-party, cookieless analytics at insights.ochk.io, which is sent the page\'s origin and path and nothing more of its address. No third-party analytics service counts them, and there are no advertising or tracking cookies.',
                },
            ],
        },
        {
            id: 'retention',
            heading: 'data retention',
            blocks: [
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'encrypted blobs',
                            v: 'kept while your account is active; you can delete the whole cloud copy at any time from settings',
                        },
                        {
                            k: 'sealed vault key',
                            v: 'kept so a new device can unlock; deleting the cloud copy does not remove it, and deleting your account does',
                        },
                        {
                            k: 'payment records',
                            v: 'retained as required for accounting and entitlement verification; when your account is deleted they stay under a keyed id, not your account id',
                        },
                        {
                            k: 'deleting your account',
                            v: 'removes your encrypted blobs, devices and grants, sealed vault key, access tokens, one-time shares, the teams you own alone, and your seats and invites in other teams. It is refused while you own a team that still has other members',
                        },
                        {
                            k: 'request logs',
                            v: 'held by our hosting provider (Vercel) for its own short retention window; rate-limit counters keyed by IP expire with their window',
                        },
                    ],
                },
            ],
        },
        {
            id: 'data-security',
            heading: 'data security',
            blocks: [
                {
                    kind: 'para',
                    text: 'Client-side AES-256-GCM encryption, HTTPS in transit, and a server that only ever holds ciphertext. No method of storage is perfectly secure — we use reasonable measures but do not warrant security; see the [Terms of Service](/terms). Because of the encryption design, a compromise of OrangeCheck infrastructure exposes ciphertext, not your secrets.',
                },
            ],
        },
        privacyRights,
        privacyTransfers,
        privacyRegional,
        privacyChildren,
        privacyChanges,
    ],
    summary:
        'summary: end-to-end encrypted; orangecheck stores ciphertext only and cannot read your vault contents.',
};

export const vaultProfile = { terms, privacy };
