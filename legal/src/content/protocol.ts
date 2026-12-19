/**
 * @orangecheck/legal — `protocol` profile.
 *
 * The protocol family: the ochk.io umbrella, the six verb sites
 * (attest, lock, vote, stamp, agent, pledge), the docs at ochk.io/docs, and
 * analytics.ochk.io. Free, no money movement, no custody of funds; ochk.io holds
 * one key per wallet-less account, its identity key, which holds no money, until
 * its user takes it over. This is a refresh of the long-standing ochk.io
 * documents — narrowed so it no longer purports to govern the commercial
 * products, which now carry their own Terms.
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

const COMMERCIAL_SCOPE_NOTE =
    'These Terms govern the OrangeCheck protocol family, which never holds your money: [ochk.io](https://ochk.io), including its documentation at [ochk.io/docs](https://ochk.io/docs); the verb sites — OC Attest, OC Lock, OC Vote, OC Stamp, OC Agent, OC Pledge; and [chat.ochk.io](https://chat.ochk.io), [cosign.ochk.io](https://cosign.ochk.io), [btc.ochk.io](https://btc.ochk.io) and [globe.ochk.io](https://globe.ochk.io). The commercial products **ochk.app** and **vault.ochk.io** each publish their own Terms; these Terms do not govern your use of those products.';

const terms: DocSpec = {
    kind: 'terms',
    eyebrow: 'terms',
    title: 'Terms of service',
    description:
        'These Terms govern your access to and use of the OrangeCheck website, protocol reference sites, and documentation. By using OrangeCheck, you agree to be bound by these Terms.',
    metaTitle: 'Terms of Service — OrangeCheck',
    metaDescription:
        'The terms and conditions for using OrangeCheck. Provided as-is, and never holds your money. You are responsible for your wallet and private keys.',
    effective: '2025-09-30',
    updated: '2026-12-07',
    preamble: [
        {
            kind: 'callout',
            text: '**What changed, 7 December 2026.** ochk.io now makes and holds an identity key for each account made without a Bitcoin wallet. While we hold it, the key signs one public record and nothing else, and it holds no money. [identity keys](#identity-keys) says how we keep it, how a takeover works, and when it ends.',
        },
        {
            kind: 'callout',
            emphatic: true,
            text: 'By accessing or using OrangeCheck, you agree to be bound by these Terms. If you do not agree, do not use the Service. These Terms contain a binding-arbitration, class-action, and jury-trial waiver, important limitations on liability, and specific acknowledgements about the public, permanent, and irrevocable nature of anything you publish.',
        },
        { kind: 'callout', text: COMMERCIAL_SCOPE_NOTE },
    ],
    sections: [
        {
            id: 'overview',
            heading: 'overview',
            hint: 'what orangecheck does / does not',
            blocks: [
                { kind: 'subhead', text: 'what orangecheck does' },
                {
                    kind: 'para',
                    text: 'OrangeCheck is a family of protocols and reference tools that let you create cryptographic proof-of-stake artifacts using Bitcoin message signatures (BIP-322), bind self-asserted handles to them, optionally publish them to decentralized Nostr relays, and discover and verify artifacts created by others.',
                },
                {
                    kind: 'para',
                    text: 'OrangeCheck also runs **chat.ochk.io**, an end-to-end-encrypted messenger; **cosign.ochk.io**, where builders post projects and others join or back them, with any payment going directly from one person to another; **btc.ochk.io**, a read-only Bitcoin market desk; and **globe.ochk.io**, a read-only view of the Bitcoin network.',
                },
                { kind: 'subhead', text: 'what orangecheck does not' },
                {
                    kind: 'bullets',
                    items: [
                        'Take custody of your Bitcoin, or of your wallet’s private keys or credentials (the identity key below is not a wallet)',
                        'Broadcast Bitcoin transactions on your behalf',
                        'Provide financial, investment, or legal advice',
                        'Guarantee the accuracy of blockchain data from third-party sources',
                    ],
                },
                { kind: 'subhead', text: 'your wallet and keys' },
                {
                    kind: 'para',
                    text: '**You are solely responsible for** your wallet, keys, device security, and what you sign. We cannot recover your wallet’s keys, reverse signatures, or access your funds. The one key we hold is described under [identity keys](#identity-keys).',
                },
            ],
        },
        {
            id: 'publication-risks',
            heading: 'publication risks · your acknowledgement',
            hint: 'public, permanent, irrevocable',
            blocks: [
                {
                    kind: 'callout',
                    emphatic: true,
                    text: 'AN ORANGECHECK ENVELOPE IS A SIGNED, PUBLIC ARTIFACT THAT PERMANENTLY LINKS A BITCOIN ADDRESS TO EVERY HANDLE YOU ASSERT. BY CREATING OR PUBLISHING ONE, YOU EXPRESSLY ACCEPT THE RISKS BELOW. WE ARE NOT RESPONSIBLE FOR THE CONSEQUENCES OF YOUR DECISION TO PUBLISH.',
                },
                { kind: 'subhead', text: 'specific risks you accept' },
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'deanonymization',
                            v: 'an envelope binds your address to your handles; chain analysis can then link your other addresses, counterparties, and spending patterns. you cannot un-bind once published.',
                        },
                        {
                            k: 'wealth advertisement',
                            v: 'public sat values combined with real-name handles may make you a target for phishing, theft, or coercion. we recommend pseudonymous handles and modest bonds. your personal safety is your responsibility.',
                        },
                        {
                            k: 'irrevocability',
                            v: 'envelopes published to Nostr relays are replicated across independent operators. OrangeCheck cannot delete, edit, or revoke Nostr events.',
                        },
                        {
                            k: 'handle spoofing',
                            v: 'identity bindings are self-asserted; any user can claim any string. relying parties must verify ownership out-of-band.',
                        },
                    ],
                },
            ],
        },
        eligibility,
        {
            id: 'account',
            heading: 'account & sign-in',
            hint: 'sign-in optional',
            blocks: [
                {
                    kind: 'para',
                    text: 'Most of the Service works without registration. Optional sign-in proves one of: a Bitcoin address (a BIP-322 signature), an email inbox (a one-time code), or a Google or GitHub account. No password is ever created. A session is a server-side row plus an `HttpOnly; Secure; SameSite=None` cookie on `.ochk.io`, revoked when you sign out or the cookie expires.',
                },
                {
                    kind: 'para',
                    text: 'If you use sign-in, you are responsible for the security of the device and wallet you sign with. Anyone with your keys can open a session in your name.',
                },
                {
                    kind: 'para',
                    text: 'An account made without a Bitcoin wallet also gets an identity key, which orangecheck holds: see [identity keys](#identity-keys).',
                },
            ],
        },
        {
            id: 'identity-keys',
            heading: 'identity keys',
            hint: 'held by orangecheck · signs one record · holds no money',
            blocks: [
                {
                    kind: 'para',
                    text: "When ochk.io makes an account without a Bitcoin wallet, from an email code, Google or GitHub, or because a site made the account for you, it also makes an **identity key** for that account: a Bitcoin key and a Nostr key, both from one secret. Accounts like that made before 7 December 2026 get one too, with no step from you. **orangecheck holds that key** unless you take it over (below). That is custody of a key, and we say so here and in a public record.",
                },
                {
                    kind: 'para',
                    text: "**While we hold it, it signs one record and nothing else.** When the key is made, it signs its **binding**: a record that ties the key's Bitcoin address and Nostr key to your account's `did:oc`, names orangecheck as the key's holder, and says the key signs nothing else, so no signature by it before a takeover is yours. ochk.io signs the binding too. We sign nothing else with the key: no sign-in, message, transaction or record of any other kind. Nothing about how you sign in changes.",
                },
                {
                    kind: 'para',
                    text: '**It is not a wallet.** orangecheck never pays money to its address. Do not send money to it: we sign no transaction with the key, so we will not move anything sent there. After you take the key over, you hold it, so only you can.',
                },
                {
                    kind: 'para',
                    text: "**How we keep it.** The secret is sealed the moment the key is made, to a key that lives on a separate machine of ours and never on the servers or in the database that run ochk.io, so nothing there can open it. That machine opens a sealed key only to hand it to you when you take it over, or to seal it again to a newer key of ours. When it hands the key to you, it seals it to a key your browser made for that takeover, so ochk.io cannot open it on the way.",
                },
                {
                    kind: 'para',
                    text: "**Its records are public and permanent.** ochk.io publishes the binding to Nostr relays, ours and others', and timestamps it on Bitcoin through OpenTimestamps calendars (the [Privacy policy](/privacy) names them). Anyone can read it. It shows your `did:oc` beside the key's address and Nostr key, and a Bitcoin block it was made after, which says roughly when. We cannot take it back or delete it from those relays.",
                },
                {
                    kind: 'para',
                    text: "**Taking it over.** When taking over is open for your account, you can take the key over on ochk.app with a passkey; ochk.app says whether it is open for yours. You sign in again first. The steps that touch the key then run in your browser on keys.ochk.app, our site for this key, and the passkey is saved for that site. Your browser receives the key, locks it under the passkey together with a new wallet key that we never see, and signs a **takeover record** with it. We then delete our sealed copy of the key and publish the takeover record, which is public and permanent like the binding, shows your `did:oc`, and names you as the key's holder. The copy of the sealed secret in our database backups is gone within 10 days. We cannot prove that we deleted our copy, and the record says so. The address, the binding and your account's history stay the same.",
                },
                {
                    kind: 'para',
                    text: "**After a takeover, only you hold the key.** It signs only in your browser, after you open it with one of your passkeys (or, once ochk.app offers it, your recovery phrase), and we never sign with it. We keep copies of it locked under each of your passkeys. Once ochk.app offers it, you can also choose to have us keep one locked under your recovery phrase, the 24 words of your wallet key. We cannot open any of these copies. **We cannot recover a key you took over.** Whoever can use one of your passkeys can use the key, so it is as safe as wherever your passkeys are kept, such as your Apple or Google account or your password manager. Add a passkey on another device, or, once ochk.app offers it, store the copy under your recovery phrase and keep the phrase, so that losing one passkey does not lose the key.",
                },
                {
                    kind: 'para',
                    text: "**When it ends.** We end the key and delete its sealed secret when you link a Bitcoin wallet of your own to the account (the wallet becomes your identity), when the account is merged into another or deleted, or when we withdraw a binding we made in error. The copy of the sealed secret in our database backups is gone within 10 days. If its binding was published, we also publish a record that retires it, which is public and permanent like the binding, names your `did:oc` too, and says why the key ended: a wallet of your own, a merge, the account's deletion, or a withdrawal. The address is never used again. **A takeover is not an end.** The key goes on with the same binding, and the takeover record names you as its holder; we never retire a key you took over. If you delete an account whose key you took over, the locked copies we keep are deleted with it, and nothing we offer can open the key after that.",
                },
            ],
        },
        acceptableUse,
        intellectualProperty,
        {
            id: 'third-parties',
            heading: 'third parties',
            hint: 'blockchain · nostr · wallets · relying parties',
            blocks: [
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'blockchain data',
                            v: 'verification relies on third-party APIs (mempool.space, Esplora, or your own node). we do not guarantee accuracy or availability.',
                        },
                        {
                            k: 'opentimestamps calendars',
                            v: "when you claim an OC Chat @handle, your browser sends the claim's fingerprint (a SHA-256 hash) to the OpenTimestamps calendars at alice.btc.calendar.opentimestamps.org, bob.btc.calendar.opentimestamps.org and finney.calendar.eternitywall.com, and reads your address's coins and block headers from mempool.space; each of these sees your IP address and when you asked.",
                        },
                        {
                            k: 'payments between people',
                            v: "postage on chat.ochk.io, and backing, zaps and bounties on cosign.ochk.io, are Lightning payments you make directly to the other person's wallet. OrangeCheck never holds them, cannot reverse them, and is not a party to them.",
                        },
                        {
                            k: 'nostr network',
                            v: 'decentralized relays operated by third parties. published data is replicated outside our control and may persist indefinitely.',
                        },
                        {
                            k: 'wallet software',
                            v: 'browser, mobile, desktop, and hardware wallets are third-party software we do not audit or endorse. a malicious wallet could sign something other than what is displayed.',
                        },
                        {
                            k: 'relying parties',
                            v: 'platforms, relays, and integrators independently decide whether to trust any OrangeCheck artifact. OrangeCheck is not a party to, and accepts no liability for, those decisions.',
                        },
                        {
                            k: 'api / sdk consumers',
                            v: 'calling a hosted endpoint or using an `@orangecheck/*` package is use of the Service and subject to these Terms; the packages are separately MIT-licensed.',
                        },
                    ],
                },
            ],
        },
        {
            id: 'fees',
            heading: 'fees',
            hint: 'free',
            blocks: [
                {
                    kind: 'para',
                    text: 'The protocol sites, the documentation, cosign.ochk.io, btc.ochk.io and globe.ochk.io are free to use, and so is chat.ochk.io. chat.ochk.io also lists an optional paid plan, Personal: when its checkout is open, you pay the price shown before you pay, in advance, for a fixed period, and it does not renew on its own. You are responsible for Bitcoin network fees on any transactions you initiate and for your own ISP and wallet-provider costs. Other paid functionality, if introduced, will be announced with advance notice; the commercial products **ochk.app** and **vault.ochk.io** carry their own pricing and Terms.',
                },
            ],
        },
        {
            id: 'disclaimers',
            heading: 'disclaimers & warranties',
            hint: 'as-is · no warranty of any kind',
            blocks: [
                {
                    kind: 'callout',
                    emphatic: true,
                    text: 'THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE", WITH ALL FAULTS AND WITHOUT WARRANTY OF ANY KIND. TO THE MAXIMUM EXTENT PERMITTED BY LAW, ORANGECHECK DISCLAIMS ALL WARRANTIES, EXPRESS, IMPLIED, AND STATUTORY — INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NON-INFRINGEMENT, AND ACCURACY.',
                },
                { kind: 'subhead', text: 'not financial, legal, or compliance advice' },
                {
                    kind: 'para',
                    text: "Nothing OrangeCheck provides — artifacts, metrics, scores, identity bindings, btc.ochk.io's market data, charts and written market commentary (some of it written by an AI model), or other output — is financial, investment, legal, tax, KYC, AML, sanctions, or regulatory-compliance advice. Obtain independent professional advice before relying on the Service for any decision.",
                },
                { kind: 'subhead', text: 'regulatory status · not a money services business' },
                {
                    kind: 'para',
                    text: 'The protocol sites do not transmit, transfer, exchange, convert, issue, redeem, or custody any virtual currency, fiat currency, security, or other asset. They sign and verify cryptographic messages; they do not move value. An identity key that ochk.io holds signs one public record and is never used to hold or move value. Accordingly, with respect to the protocol sites, OrangeCheck does not hold itself out as a Money Services Business or money transmitter under the U.S. Bank Secrecy Act, a Virtual Asset Service Provider under the FATF Recommendations, a Crypto-Asset Service Provider under the EU MiCA Regulation, a broker-dealer, a payment or e-money institution, a bank, or a regulated identity provider.',
                },
                { kind: 'subhead', text: 'use at your own risk' },
                {
                    kind: 'para',
                    text: 'YOU ASSUME ALL RISK from your use of the Service. Verify anything load-bearing independently. Features labelled "beta", "experimental", or "preview" carry even fewer guarantees and may change or be removed at any time.',
                },
            ],
        },
        limitationOfLiability,
        indemnification,
        {
            id: 'termination',
            heading: 'termination',
            blocks: [
                {
                    kind: 'para',
                    text: '**Your right:** stop using the Service at any time. **Our right:** suspend or terminate access with or without cause or notice. On termination, your right to use the Service ceases; artifacts you created may remain publicly accessible and data published to Nostr cannot be deleted by OrangeCheck. The intellectual-property, disclaimer, liability, indemnification, governing-law, and dispute provisions survive.',
                },
            ],
        },
        changesToTerms,
        disputeResolution,
        miscellaneous,
    ],
    summary:
        'summary: provided as-is, and never holds your money. for an account made without a bitcoin wallet, orangecheck holds an identity key that signs one public record and nothing else, unless you take it over. you are responsible for your wallet and private keys. disputes resolved via binding arbitration. commercial products have their own terms.',
};

const privacy: DocSpec = {
    kind: 'privacy',
    eyebrow: 'privacy',
    title: 'Privacy policy',
    description:
        'How OrangeCheck handles data and privacy across the protocol family. Holds no money, minimal collection, no account required.',
    metaTitle: 'Privacy Policy — OrangeCheck',
    metaDescription:
        'How OrangeCheck handles data and privacy. Holds no money, minimal data collection, no account required, privacy-preserving analytics only.',
    effective: '2025-09-30',
    updated: '2026-12-19',
    preamble: [
        {
            kind: 'callout',
            text: "**What changed, 8 October to 19 December 2026.** We corrected this policy where it did not say what is kept or who sees it, on 7 December added the identity key we hold for an account made without a Bitcoin wallet, and what we keep if you take it over, and on 19 December changed one of the relays its records go to, named the block explorers and relays our pages read from in your browser, and set out in its own section what Google sign-in gives us and what we do with it. Newest first; the [changelog](https://github.com/orangecheck/oc-packages/blob/main/legal/CHANGELOG.md) lists every change.",
        },
        {
            kind: 'bullets',
            items: [
                { k: "19 December", v: "a Google user data section says what Google sign-in gives us (your Google account id, your email address, whether Google verified it, and a Workspace account's domain; never your name or picture), and how we use, store, share, keep and delete it." },
                { k: "19 December", v: "ochk.io publishes identity key records to nostr-01.yakihonne.com in place of nostr.oxtr.dev." },
                { k: "19 December", v: "pages on attest, lock, vote, stamp, agent and pledge.ochk.io read Bitcoin data from mempool.space or blockstream.info in your browser, and Nostr relays when they check who holds a key; each sees your IP address." },
                { k: "7 December", v: "an account made without a Bitcoin wallet gets an identity key that ochk.io makes and holds, only ever sealed. Its binding, which shows your did:oc beside the key's address and Nostr key, is published to Nostr relays and timestamped on Bitcoin, and stays public after your account is deleted, with a record that retires it and says why, or one that records your takeover. If you take the key over, we keep only copies locked under your passkeys or recovery phrase, which we cannot open." },
                { k: "7 December", v: "our server reads a coin that backs your account from blockstream.info as well as mempool.space; each sees the coin it asks about, not your IP address." },
                { k: "20 November", v: "page views are counted only by our own cookieless analytics at insights.ochk.io; no third-party analytics service counts them." },
                { k: "31 October", v: "the owner consoles, analytics.ochk.io and vault.ochk.io's, show every email address masked, refuse an email as a search or action subject, and show a whole address only after a written reason is recorded." },
                { k: "29 October", v: "an account also keeps its Google or GitHub id, the roster id that links accounts signed in from one browser, the site you signed up through, a coin that backs it (its address, outpoint and amount, and the message you signed), and OC Chat device vouches and revocations, which are also published to Nostr relays. relay.ochk.io keeps each record with a pseudonym of the sender's IP address, replaced each UTC day, and never the address itself. Our operators' first-sign-in email names only your did:oc and the kind of sign-in. The policy says what chat, cosign, btc and globe keep, who completes a deletion, and what stays." },
                { k: "26 October", v: "a session row keeps no IP address, and the sign-in log keeps it for 90 days. relay.ochk.io is named, and our host's connection logs for it hold your IP address and connection times for 7 days. Claiming an OC Chat handle sends its fingerprint to three OpenTimestamps calendars and reads mempool.space, and each sees your IP address." },
                { k: "8 and 9 October", v: "the email is stored, encrypted. Each session and the sign-in log keep the full user-agent. Our operators get an email when a new account first signs in." },
            ],
        },
        {
            kind: 'callout',
            text: 'This policy covers the OrangeCheck protocol family — [ochk.io](https://ochk.io), including its documentation at [ochk.io/docs](https://ochk.io/docs), the six verb sites, and [chat.ochk.io](https://chat.ochk.io), [cosign.ochk.io](https://cosign.ochk.io), [btc.ochk.io](https://btc.ochk.io) and [globe.ochk.io](https://globe.ochk.io). The commercial products ochk.app and vault.ochk.io publish their own privacy policies covering the additional data their products handle.',
        },
    ],
    sections: [
        {
            id: 'principles',
            heading: 'our principles',
            hint: 'no money held, minimal, transparent',
            blocks: [
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'no money held',
                            v: 'we never take custody of your Bitcoin or your wallet’s keys; your wallet signs in your wallet or browser. The one key we hold is the identity key of an account made without a wallet, unless you take it over; while we hold it, it signs one public record, and it holds no money',
                        },
                        {
                            k: 'minimal collection',
                            v: 'only what is necessary to provide the Service; no user profiles, no cross-web tracking',
                        },
                        {
                            k: 'optional account',
                            v: 'most of the Service needs no sign-in; optional sign-in uses a Bitcoin signature, an email code, or Google/GitHub — never a password',
                        },
                        {
                            k: 'transparency',
                            v: 'plain-language policy; ask us anything at [[PRIVACY_CONTACT]]',
                        },
                    ],
                },
            ],
        },
        {
            id: 'what-we-dont-do',
            heading: "what we don't do",
            blocks: [
                {
                    kind: 'bullets',
                    items: [
                        'No custody of funds, and no access to your wallet’s private keys',
                        'No account required for the core service',
                        'No selling or renting of personal information, ever',
                        'No targeted advertising and no cross-site tracking',
                        'No third-party analytics trackers — privacy-preserving analytics only',
                    ],
                },
            ],
        },
        {
            id: 'google-user-data',
            heading: 'Google user data',
            hint: 'what Google sign-in gives us, and what we do with it',
            blocks: [
                {
                    kind: 'para',
                    text: "This section covers what we receive when you sign in with Google, or link Google to your account, on ochk.io or on ochk.app (which signs you in through ochk.io). We ask Google for two scopes only, `openid` and `email`. We never ask for your name, your profile picture, your contacts or any other data in your Google account, so Google does not send them.",
                },
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'what we receive',
                            v: "an ID token signed by Google, holding your Google account id (the number Google uses for your account), your email address, whether Google has verified it, and, for a Google Workspace account, its domain. Google also returns an access token: we call no Google API with it and keep it nowhere. We ask for no refresh token, so we cannot reach your Google account once you are signed in",
                        },
                        {
                            k: 'how we use it',
                            v: "only to sign you in and run your account. The Google id finds your account, so a changed email address still reaches it. The email address finds an account you made earlier with the same address, when Google holds that mailbox (Gmail or Google Workspace); our own sites show it to you as your account's label unless you pick another. We email it: the codes you ask for; a notice when a passkey or a way to sign in is added to, moved from or removed from your account, or when your identity key is taken over or its lock changes; notice of a change to our Terms; if you use ochk.app, its emails about money on your account, projects you run there and a deletion you ask for, which you can turn off on your account page there; and if you pay for vault.ochk.io, its payment receipts. Google must say the address is verified, or the sign-in is refused. The domain is read during sign-in and not stored. We do not use Google user data for advertising, to build a profile of you, or to develop, improve or train AI or machine-learning models",
                        },
                        {
                            k: 'how we store it',
                            v: "in ochk.io's database, hosted by our provider Supabase: your Google account id; your email address, encrypted (AES-256-GCM, under a key kept outside the database); and one-way hashes of it so we can find your account, one until the address is proven and two after. Google proves a Gmail or Google Workspace address, and a code we email you proves any other. It travels only over HTTPS",
                        },
                        {
                            k: 'whether we share it',
                            v: "we never sell it, rent it or share it for advertising. Our own sites (ochk.io and its subdomains, such as vault.ochk.io, and ochk.app) use it only as this section says. A site outside orangecheck that you sign in to with orangecheck gets your orangecheck id (`did:oc`) and learns that you used Google and when, never your Google id; it gets your email address only if you choose to share it with that site, and you can stop sharing at any time from your account on ochk.app. Our providers handle it only to run ochk.io for us: Supabase stores it, Vercel runs the servers that read it, and Resend delivers the emails above. Our operators see it masked, and a whole address only after recording a written reason, to help you, keep the Service secure or meet a legal duty. We disclose it otherwise only where the law requires",
                        },
                        {
                            k: 'how long we keep it',
                            v: "while your account has it. Removing Google from your account deletes the Google id. An address added after you signed up, as when you link Google to an account you made with a wallet, is deleted with its hashes when you remove it. The address you signed up with is your account's main identity: it is deleted, with its hashes, only when your account is deleted, and deleting your account deletes the Google id too. What a deletion keeps is listed under data retention below: for an account first signed in up to and including 29 October 2026 (UTC), it includes the email our operators received naming your address",
                        },
                        {
                            k: 'how to delete it',
                            v: "on [your account page on ochk.app](https://ochk.app/me/account), remove Google from the ways you sign in (one has to stay), remove an address you added after signing up, or delete your account, which deletes the address you signed up with; or ask at [[PRIVACY_CONTACT]]. A person completes a deletion, and we aim to do that within 48 hours. You can also remove our access in your Google Account at [myaccount.google.com/connections](https://myaccount.google.com/connections). That withdraws the consent you gave Google, but deletes nothing we hold: signing in with Google again asks for it again and reaches the same account",
                        },
                    ],
                },
                {
                    kind: 'para',
                    text: "OrangeCheck's use and transfer to any other app of information received from Google APIs will adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.",
                },
            ],
        },
        {
            id: 'information-we-collect',
            heading: 'information we collect',
            hint: 'scoped, minimal',
            blocks: [
                { kind: 'subhead', text: 'information you provide' },
                {
                    kind: 'para',
                    text: '**Bitcoin addresses and signatures** are processed client-side to generate a cryptographic proof; this data is public by design. **Identity bindings** you add are included in the signed message and are public. **Messages you send us** — through the contact form or by email — reach our inbox through our email provider (Resend) and are kept only as long as we need them to reply.',
                },
                { kind: 'subhead', text: 'if you sign in' },
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'account',
                            v: 'an opaque `did:oc` identifier, an optional display name and Nostr npub, and when the account was created and last signed in',
                        },
                        {
                            k: 'how you sign in',
                            v: 'a Bitcoin address you prove with a signature (stored as is — it is public on-chain anyway); or, for an email code, Google or GitHub, the verified email address — encrypted at rest, plus a one-way hash of it so we can find your account. For Google or GitHub we also store that provider\'s id for your account, unencrypted, so a changed email still reaches the same account',
                        },
                        {
                            k: 'identity key',
                            v: "if your account was made without a Bitcoin wallet (see the [Terms](/terms#identity-keys)): the key's Bitcoin address and Nostr public key; two hashes of its public key, so its address is refused as a wallet in every form; its secret, sealed to a key held on a separate machine of ours at our hosting provider Fly.io, a key that is never on ochk.io's servers; its binding and the three signatures on it; and each record's OpenTimestamps proof, and when it was published and anchored. Once it ends: why, and the record that retires it, which says why in public. While a job to seal it again to a newer key waits, the job holds a copy of the sealed secret. If you take it over: when, and the takeover record; the sealed secret is deleted then, and the key is kept only as the next row says. Once the sealed secret is deleted, at its end or at a takeover, the copy in our database backups is gone within 10 days",
                        },
                        {
                            k: 'a key you took over',
                            v: "if you take your identity key over, or start to (see the [Terms](/terms#identity-keys)): the passkeys that open it, each with its public key, the transports it reported, the kind of authenticator it reported (its AAGUID), whether it is or can be backed up, whether it is built into a device, and when it was added, last used and removed; a random id for your account that those passkeys hold in place of your `did:oc`; copies of the key and of the wallet key made with it, locked under each passkey, and a copy of the key locked under your recovery phrase if you store one, none of which we can open; each takeover attempt and each change to those passkeys, the steps it went through and when; and each time a site asks the key to sign (to confirm your account on ochk.app, or to add or remove a device on OC Chat or OC Vault), what for, which site asked and when. While a takeover attempt runs, it also holds the key on its way to you, sealed to a key your browser made, and the copy your browser locked, until the attempt ends. A sign-in with one of those passkeys keeps its one-time challenges, which name no account, until it is used or expires",
                        },
                        {
                            k: 'passkeys',
                            v: 'for each passkey you register: its public key, a label, the transports it reported, and when it was added and last used',
                        },
                        {
                            k: 'each session',
                            v: 'a hash of the session token, the full user-agent string of the device that opened it, and timestamps',
                        },
                        {
                            k: 'sign-in log',
                            v: 'each sign-in and each identity you link or remove, with the IP address and user-agent at the time — kept for security; the IP address is cleared after 90 days',
                        },
                        {
                            k: 'accounts in one browser',
                            v: 'sessions opened in the same browser share a roster id, so we can tell which of your accounts were signed in from it; and which of our sites you first signed up through',
                        },
                        {
                            k: 'a coin backing your account',
                            v: "if you back your account with a coin: its address, outpoint and amount, the backing message you signed, and when we last found it unspent, or saw it released or spent. Our server reads the coin from mempool.space and blockstream.info, which see the coin it asks about but not your IP address. Earlier backings stay with your account. Sites you sign in to get only amount and age floors and a number that differs from site to site (all *.ochk.io sites share one), never the coin",
                        },
                        {
                            k: 'OC Chat devices',
                            v: "for each chat.ochk.io device we vouch for: its device and Nostr public keys, when we vouched, and the sign-in that asked; for a device you revoke, the signed revocation, which we also publish to Nostr relays",
                        },
                        {
                            k: 'btc.ochk.io alerts',
                            v: 'the market thresholds you save on btc.ochk.io (up to 25), stored with your account',
                        },
                        {
                            k: 'when you first sign in',
                            v: 'OrangeCheck’s operators get an email, sent through our email provider (Resend), naming your `did:oc` and the kind of sign-in you used (a Bitcoin wallet, an email code, Google or GitHub). Notices sent up to and including 29 October 2026 (UTC) also named the identity itself: your Bitcoin address or your email address',
                        },
                        { k: 'never', v: 'a password, a seed phrase, or a private key we can open without you; an identity key’s secret is kept only sealed, and once you take it over, only in copies locked under your passkeys or recovery phrase, which we cannot open' },
                    ],
                },
                { kind: 'subhead', text: 'who at OrangeCheck can see it' },
                {
                    kind: 'para',
                    text: "OrangeCheck's operators can see your account in owner-only consoles: analytics.ochk.io and, for a vault account, vault.ochk.io's. Their account lists show each email address masked: the first character of the part before the @ when that part has three or more characters, and none of it otherwise. Their account searches and actions refuse an email address: an account is found by email only through a lookup. Revealing one address, or looking up one account, asks for a written reason, which is recorded before your email address is shown. A lookup's record has its details about you cleared after 90 days; the reason stays.",
                },
                { kind: 'subhead', text: 'automatically collected' },
                {
                    kind: 'bullets',
                    items: [
                        { k: 'ip address', v: 'security, rate limiting, service delivery' },
                        { k: 'browser/device', v: 'compatibility and UX optimization' },
                        { k: 'pages visited', v: 'aggregate, to improve the Service' },
                    ],
                },
                { kind: 'subhead', text: 'sent from your browser to others' },
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'an OC Chat @handle claim',
                            v: "your browser sends the claim's fingerprint (a SHA-256 hash) to the OpenTimestamps calendars at alice.btc.calendar.opentimestamps.org, bob.btc.calendar.opentimestamps.org and finney.calendar.eternitywall.com, and reads your address's coins and block headers from mempool.space; each of these sees your IP address and when you asked. We send them nothing about you ourselves.",
                        },
                        {
                            k: 'Bitcoin data and key checks',
                            v: "pages on attest.ochk.io, lock.ochk.io, vote.ochk.io, stamp.ochk.io, agent.ochk.io and pledge.ochk.io check what they show against Bitcoin from your browser: as each needs, your browser reads block headers, the current block height or an address's coins from mempool.space or blockstream.info. Where a page checks who holds the key behind a signature, your browser also reads the identity key records of that address and of orangecheck from the Nostr relays ochk.io publishes them to (below), and each relay sees which address was checked. Each of these sees your IP address and when you asked. We send them nothing about you ourselves.",
                        },
                        {
                            k: 'relay.ochk.io',
                            v: "the Nostr relay we run (strfry on Fly.io, in Frankfurt). Your browser connects to it to read and publish signed records; our sites also publish the same records to public relays run by others (see the Terms). It keeps each record it accepts until the same key replaces it with a newer version or the record's own expiry passes: records are public, copied each day to a public archive on GitHub (where earlier versions stay), and otherwise deleted only after a lawful takedown request, which does not remove the copies elsewhere. Each record is stored with a pseudonym of the IP address it came from, made with a key that is kept only in memory and replaced each UTC day, so the relay can limit how much one source writes; your IP address itself is never stored, and the pseudonym is never served or archived. Our hosting provider (Fly.io) carries each connection to it and handles your IP address to do so, for its own short retention window; we keep no separate copy. Our host's connection logs for the relay can hold your IP address and connection times; they are kept for 7 days.",
                        },
                    ],
                },
                { kind: 'subhead', text: 'sent from our servers to others' },
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'identity key records',
                            v: 'ochk.io publishes each binding, each takeover record and each record that retires a binding to the Nostr relays relay.ochk.io, nos.lol, relay.primal.net, nostr.mom and nostr-01.yakihonne.com, where anyone can read them, and sends each record’s fingerprint (a SHA-256 hash) to the OpenTimestamps calendars at alice.btc.calendar.opentimestamps.org, bob.btc.calendar.opentimestamps.org and finney.calendar.eternitywall.com, which see the hash and our server’s address, never yours.',
                        },
                    ],
                },
                { kind: 'subhead', text: 'cookies & analytics' },
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'oc_session',
                            v: 'your sign-in, set by ochk.io for every `*.ochk.io` site: HttpOnly; Secure; SameSite=None; Domain=.ochk.io; 30 days',
                        },
                        {
                            k: 'oc_oauth_state',
                            v: 'only during a Google or GitHub sign-in: HttpOnly; SameSite=Lax; 10 minutes; deleted when the sign-in completes',
                        },
                        {
                            k: 'oc_theme · oc_skin · oc_motion · oc_logo',
                            v: 'your light/dark, appearance, reduced-motion and logo choices (Domain=.ochk.io); not used to identify you. `oc_logo` is set only when you open a page with `?logo=` in its address, and is kept for a year; `?logo=classic` deletes it',
                        },
                    ],
                },
                {
                    kind: 'para',
                    text: 'A browser tab may also keep its own copy of a sign-in token in session storage, cleared when the tab closes. Page views are counted only by our own first-party, cookieless analytics (oc insights, at insights.ochk.io): no cookies, no cross-site identity, your IP address is hashed and immediately discarded (never stored), and Do-Not-Track / Global Privacy Control signals are honored. No third-party analytics service counts them, and there are no advertising or tracking cookies.',
                },
            ],
        },
        {
            id: 'chat-cosign-btc-globe',
            heading: 'chat, cosign, btc and globe',
            hint: 'what each of these sites keeps',
            blocks: [
                { kind: 'subhead', text: 'chat.ochk.io' },
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'messages',
                            v: 'end-to-end encrypted. Our server holds a message only as ciphertext, under a per-conversation id that names neither person, until the recipient picks it up: for up to 14 days, or 365 days on the Personal plan. A delivered message is deleted 24 hours after the recipient confirms it. We cannot read message content',
                        },
                        {
                            k: 'on your device',
                            v: 'your messages, contacts and settings are kept in your browser. Lock this device with a passphrase to encrypt your device key and messages there',
                        },
                        {
                            k: 'sending limits',
                            v: 'a count of messages sent per hour, under a keyed id made from your account, dropped after a day. chat.ochk.io stores no IP address',
                        },
                        {
                            k: 'the Personal plan',
                            v: 'if you buy it: your account id, the plan, when you paid and until when, the amount and the invoice id. The invoice our payment processor (BTCPay) holds says what was sold, not who bought it',
                        },
                        {
                            k: 'published to Nostr',
                            v: 'your device records, public channel posts (which are not encrypted), and a directory listing if you choose to be listed are public and stay on the relays. Direct messages travel encrypted',
                        },
                        {
                            k: 'sent from your browser',
                            v: 'chain data from mempool.space and blockstream.info, the drand network for messages that open at a future block, the OpenTimestamps calendars named above for a handle claim, and the Nostr relays you use; each sees your IP address',
                        },
                        {
                            k: 'analytics',
                            v: 'none',
                        },
                        {
                            k: 'deletion',
                            v: 'deleting your account deletes chat.ochk.io\'s other records of you; Personal plan payment records stay for accounting under a keyed id, not your account id. Messages waiting for pickup expire on their own, and what is on Nostr relays stays',
                        },
                    ],
                },
                { kind: 'subhead', text: 'cosign.ochk.io' },
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'what you post',
                            v: 'your profile, projects, updates, cosigns and vouches are public on cosign.ochk.io',
                        },
                        {
                            k: 'messages',
                            v: "**not end-to-end encrypted.** They are stored on our servers, and OrangeCheck's operators can read them",
                        },
                        {
                            k: 'reports and notifications',
                            v: 'a report you file keeps you as its reporter, the subject and your reason. Notifications are shown in the app only; a read one is deleted after 30 days and any after 90',
                        },
                        {
                            k: 'payments between people',
                            v: 'we record each Lightning payment for display (amount, time, status and the receiving Lightning address); the money goes directly between people and cosign never holds it',
                        },
                        {
                            k: 'abuse limits',
                            v: 'counts of writes per account, per IP address and per network, under keyed ids, dropped after 2 days; and your account\'s counts for the last ten minutes, kept with your account. No IP address is stored',
                        },
                        {
                            k: 'deletion',
                            v: 'deleting your account deletes your profile, projects and the rest, except that your messages in conversations with other people, the reports you filed, and payment records stay, with your account taken off them',
                        },
                    ],
                },
                { kind: 'subhead', text: 'btc.ochk.io' },
                {
                    kind: 'para',
                    text: 'btc.ochk.io keeps only the alert thresholds you save, with your account, and deletes them when your account is deleted. Its planner and paper desk stay in your browser. Its market commentary is written each hour by an AI model provider (Anthropic) from market data and the web searches it runs; nothing about you is sent.',
                },
                { kind: 'subhead', text: 'globe.ochk.io' },
                {
                    kind: 'para',
                    text: 'globe.ochk.io stores nothing about you. Your browser fetches live network data directly from mempool.space, which sees your IP address.',
                },
                {
                    kind: 'para',
                    text: 'cosign.ochk.io, btc.ochk.io and globe.ochk.io use the cookie-free analytics described above.',
                },
            ],
        },
        {
            id: 'how-we-use',
            heading: 'how we use information',
            blocks: [
                {
                    kind: 'bullets',
                    items: [
                        'Generate and verify cryptographic proofs and serve verification pages',
                        'Detect and prevent abuse, spam, and denial-of-service attacks',
                        'Fix bugs, optimize performance, and improve the Service',
                        'Provide technical support',
                    ],
                },
            ],
        },
        {
            id: 'retention',
            heading: 'data retention',
            hint: 'scheduled and on-write deletion · permanent public artifacts',
            blocks: [
                {
                    kind: 'bullets',
                    items: [
                        {
                            k: 'public artifacts',
                            v: 'permanent and publicly shareable; data published to Nostr cannot be deleted by OrangeCheck',
                        },
                        {
                            k: 'request logs',
                            v: 'held by our hosting provider (Vercel) for its own short retention window; we keep no separate copy',
                        },
                        {
                            k: 'relay.ochk.io connections',
                            v: 'handled by our hosting provider (Fly.io) for its own short retention window; its connection logs for the relay can hold your IP address and connection times for 7 days, and we keep no separate copy',
                        },
                        {
                            k: 'sessions',
                            v: 'deleted when you sign out; a session that expires after 30 days is deleted the next time anyone signs in',
                        },
                        {
                            k: 'IP addresses in the sign-in log',
                            v: 'cleared after 90 days; the entries themselves stay until your account is deleted',
                        },
                        {
                            k: 'email sign-in codes',
                            v: 'the code itself is never stored and expires after 10 minutes; the record that lets it be used once is deleted when it is spent, or with the next code anyone asks for after it expires; per-address and per-network send counts, kept as keyed hashes, are dropped after a day',
                        },
                        {
                            k: 'account, sign-in identities, passkeys, identity key and its locked copies, sign-in log, coin backings, OC Chat device records and btc.ochk.io alerts',
                            v: 'deleted when your account-deletion request completes. File one in [your account on ochk.app](https://ochk.app/me/account), or ask at [[PRIVACY_CONTACT]]. A person completes the request, and we aim to do that within 48 hours. Nothing is erased while a blocker remains: sats you are owed or payouts still pending on ochk.app, live guardian-operator duties, developer projects or an OC Connect app you own, or a vault team you own that still has other members. What stays: the email our operators received when you first signed in, which names your `did:oc` and the kind of sign-in you used, and, if it was sent up to and including 29 October 2026 (UTC), the identity itself; a revocation already published to Nostr relays, and anything else you published there or anchored to Bitcoin; your identity key’s binding and either the record that retires it, which says why it ended, or the one that records your takeover, all public and naming your `did:oc`, and, until both read back anchored on Bitcoin, usually within a few hours, our copy of them; a marker under a hash of your account id that refuses your old sessions until they would have expired, about 30 days; and, if a site made an account for you, a hashed record of it, so that site is told the account was deleted instead of making a new one',
                        },
                        {
                            k: 'support emails',
                            v: 'retained as long as necessary; deleted on request',
                        },
                    ],
                },
            ],
        },
        {
            id: 'data-security',
            heading: 'data security',
            hint: 'reasonable safeguards · no warranty',
            blocks: [
                {
                    kind: 'bullets',
                    items: [
                        'HTTPS encryption for all data in transit',
                        'Secure hosting with regular security updates',
                        'Rate limiting and abuse monitoring',
                        'Identity keys kept only sealed, to a key held on a separate machine, and once taken over, only locked under your passkeys',
                    ],
                },
                {
                    kind: 'para',
                    text: 'No method of transmission or storage is 100% secure. We use reasonable measures but **do not warrant the security of your data and are not liable for unauthorized access, loss, or theft** — see the [Terms of Service](/terms). If we become aware of a breach of personal data we hold, we will notify affected users and any competent supervisory authority as required by applicable law, including the 72-hour window under Article 33 of the UK & EU GDPR.',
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
        'summary: minimal data, privacy-preserving analytics, never custody of funds, user control of information.',
};

export const protocolProfile = { terms, privacy };
