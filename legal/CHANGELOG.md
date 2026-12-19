# Changelog

All notable changes to **`@orangecheck/legal`** will be documented in this file.

These documents are the published, binding terms for the products that render
them. A change here changes what a customer has agreed to, so every entry says
plainly what was claimed before and what is claimed now.

## [Unreleased]

## [0.7.42] — 2026-12-19

### Changed — what ochk.io's Google user data section says about hashes, mail and removing an address

- **How we store it** gives the Google account id, the encrypted address and
  its one-way hashes in that order, and says there is one hash until the
  address is proven and two after: Google proves a Gmail or Google Workspace
  address, and a code we email proves any other.
- **How we use it** names what ochk.app's switchable emails are about: money
  on your account, projects you run there and a deletion you ask for.
- **How long we keep it** and **how to delete it** say an address added after
  sign-up, as when Google is linked to a wallet account, can be removed on its
  own, with its hashes.
- The claims test now also checks the own-sites sentence, the Google consent
  sentence and the switch for ochk.app's emails.

## [0.7.41] — 2026-12-19

### Changed — what ochk.io's Google user data section says about email and deletion

The `protocol` profile's Privacy policy.

- **Privacy.** The Google user data section lists every email we send to the address: it adds
  the identity key notices, ochk.app's emails about money (which you can turn off there) and
  vault.ochk.io's payment receipts. It says our own sites use the address as the section says,
  and only a site outside orangecheck needs you to share it.
- **Privacy.** It says the address you signed up with is the account's main identity, deleted
  only with the account, where it said the address could be removed on its own. It says that
  removing our access in your Google Account deletes nothing we hold, and that signing in with
  Google again asks for consent again. It counts the two hashes kept beside the address.

## [0.7.40] — 2026-12-19

### Added — a Google user data section in ochk.io's Privacy policy

The `protocol` profile's Privacy policy.

- **Privacy.** A section headed "Google user data" (`#google-user-data`) says what Google
  sign-in gives us for the two scopes ochk.io asks for, `openid` and `email`: the Google account
  id, the email address, whether Google verified it, and a Workspace account's domain, never a
  name or picture. It says how each is used, stored, shared, kept and deleted, that the access
  token is kept nowhere and no refresh token is asked for, and that our use of information
  received from Google APIs adheres to the Google API Services User Data Policy, including the
  Limited Use requirements. The dated note at its top says so.

### Changed — one relay for identity key records, and what pages read from your browser

The `protocol` and `vault` profiles' Privacy policies.

- **Privacy.** It said ochk.io publishes each binding, each takeover record and each record that
  retires a binding to relay.ochk.io, nos.lol, relay.primal.net, nostr.mom and nostr.oxtr.dev. It
  now names nostr-01.yakihonne.com in place of nostr.oxtr.dev; the other four are unchanged. The
  dated note at its top says so, and the policy's updated date is 19 December 2026.
- **Privacy.** Its list of what your browser sends to others named no block explorer or relay
  for the verb sites' pages. It now says that pages on attest, lock, vote, stamp, agent and
  pledge.ochk.io read block headers, the block height or an address's coins from mempool.space or
  blockstream.info in your browser, and, where they check who holds a key, the identity key
  records of that address and of orangecheck from the relays above, each of which sees your IP
  address and a relay which address was checked. The dated note says so too.
- **Vault privacy.** It named no relay or block explorer. It now says that where the web app
  checks who holds a key (a device on your account, an import from another vault), your browser
  reads those records from the five relays and block headers from mempool.space or
  blockstream.info, each of which sees your IP address. It has a 19 December dated note, and its
  updated date is 19 December 2026.

## [0.7.39] — 2026-12-07

### Changed — ochk.io holds an identity key for each account made without a Bitcoin wallet

The `protocol` profile's Terms and Privacy policy; one line in the `me` and `vault` Terms.

- **Terms.** They called the family non-custodial and said orangecheck does not take custody of
  private keys and cannot recover lost keys. From 7 December ochk.io makes an identity key for
  every account made without a Bitcoin wallet (email code, Google, GitHub, or a site that made
  the account), existing accounts included, and holds it. A new section, identity keys, says so:
  while orangecheck holds it, the key signs its own public binding and nothing else; it is not a
  wallet and is never paid to; it is sealed to a key on a separate machine that ochk.io's servers
  and database never hold; and it ends, with its sealed secret deleted (the copies in database
  backups are gone within 10 days) and, once its binding was published, a public retire record that
  names your did:oc and says why, when a wallet of the account's own is linked, the account is
  merged or deleted, or a binding made in error is withdrawn. The family is now described as never
  holding your money, not as non-custodial. A dated notice opens the Terms.
- **Privacy policy.** It said we never take custody of keys and never store a private key. It now
  lists what ochk.io keeps for an identity key (its address and Nostr key, two hashes of its public
  key, its secret only sealed, its binding and signatures, proofs and publication times, and its
  retire), says the copies in database backups are gone within 10 days, names the relays and
  OpenTimestamps calendars our server sends its records to (the package's test reads both lists
  from `@orangecheck/nostr-core` and `@orangecheck/stamp-ots`), and says the binding and retire,
  which says why the key ended, stay public after an account is deleted, with our copy kept until
  both are anchored.
- **Taking the key over.** Nothing said what a takeover does. The Terms now say it in words that
  hold before taking over opens for an account: when it is open, you can take the key over on
  ochk.app with a passkey saved for keys.ochk.app. The separate machine opens a sealed key only to
  hand it to you, sealed to a key your browser made, or to seal it again. ochk.io then deletes its
  sealed copy (the copies in database backups are gone within 10 days) and publishes a takeover
  record that shows your did:oc, names you as the holder and says the deletion cannot be proven.
  After that only you hold the key: ochk.io keeps only copies locked under your passkeys, and, once
  ochk.app offers it, one under your recovery phrase, which it cannot open, and it cannot recover
  the key. A takeover does not end the key, a key taken over is
  never retired, and deleting such an account deletes the locked copies. Only you can move anything
  sent to its address. The Privacy policy lists what a takeover keeps (the lock passkeys, their
  copies, each attempt and change, and each request to sign) and names takeover records among what
  ochk.io publishes.
- **ochk.app and OC Vault Terms.** They called the protocol sites non-custodial; they no longer do.
  ochk.app's custody section names the identity key and the takeover, and links to ochk.io's Terms.

What is kept and who sees it changed, so ochk.io's privacy policy gets a 7 December note and date,
and the three Terms are dated 2026-12-07.

## [0.7.38] — 2026-12-07

### Changed — ochk.io's privacy policy names blockstream.info for a backing coin

The `protocol` profile's Privacy policy.

- **A coin backing your account.** It said we read the coin from mempool.space.
  Since 6 December ochk.io's server checks the coin, when you register it and
  each time it re-checks it, at blockstream.info, and still lists an address's
  coins at mempool.space. It now names both, and says each sees the coin our
  server asks about, not your IP address.

Who sees a backing coin changed, so the policy's dated note names it under 7
December, and the policy is dated 2026-12-07.

### Fixed — ochk.app's Terms show the custody page link

The `me` profile's Terms. The sentence that says where the paying rail's live
status is published held its link and `/api/federations` inside bold, which
renders them as raw text. The bold now ends before them, so they render as a
link and code. The words are unchanged, and a test renders every document and
fails on raw link, bold or code markup.

## [0.7.37] — 2026-11-20

### Changed — ochk.app's privacy policy says what a charter publishes about a guardian

The `me` profile's Privacy policy.

- **How a charter names you.** It said a federation charter lists the operator
  key of each seated guardian, and nothing else. A guardian can now set a handle
  and one public contact channel (a Nostr npub, an https:// address or an email
  address) on ochk.app's operator page, and each charter that names their seat
  publishes both beside the key, to anyone. Every guardian there signs that
  text, so a charter already signed keeps them as signed; they leave our records
  when the key is unbound or the account deleted. The note is dated 20 November.

### Changed — the privacy policies name no third-party analytics

orangecheck no longer uses Plausible, so the Privacy policies of ochk.io (the
`protocol` profile), ochk.app (the `me` profile) and OC Vault no longer name
it. The Terms render exactly as before.

- **Page analytics.** ochk.io's policy said we use Plausible Analytics
  alongside our own cookieless analytics (oc insights). OC Vault's said its
  page analytics use Plausible. ochk.app's said me.ochk.io's pages are counted
  by Plausible and the orangecheck counter ochk.app uses. Each now says page
  views are counted only by orangecheck's own counter at insights.ochk.io, and
  that no third-party analytics service counts them. ochk.app's own two
  counters are as before.

Who sees a page view changed, so each policy's dated note names it under 20
November, and ochk.io's and OC Vault's policies are dated 2026-11-20.

## [0.7.36] — 2026-11-11

### Changed — ochk.app's privacy policy says what ochk.app keeps in your browser outside cookies

The `me` profile's Privacy policy.

- **Browser storage.** It said your light/dark choice stays in your browser's
  local storage. It now lists what ochk.app keeps in your browser outside
  cookies, as ochk.app's /trust page does. In local storage: your light or
  dark choice, the code tab you last picked, your alert switches and when and
  where to suggest moving your balance, the setup steps you ticked, and which
  areas each account signed in here could open when last checked. In each tab,
  until it closes: what a sign-in, a Google or GitHub link, a sign-out, a
  claim, a check or a write in progress needs. In IndexedDB, only if you make,
  restore or import an operator key: the key pair, its operator id, when it
  was added here, whether it was made in a browser or imported from the kit,
  and the version of the record, in `oc-operator-key`, filed under that
  account's id. Unlike cookies, your browser attaches none of this to its
  requests; ochk.app's scripts send a piece of it only in the request that
  uses it, and no request carries the private key. The 11 November note names
  it.

## [0.7.35] — 2026-11-11

### Changed — ochk.app's privacy policy names what is published, shared and kept that it left out

The `me` profile's Privacy policy, its Terms (integrators) and their
descriptions.

- **Guardian applications.** It said a federation charter publishes the
  operator key of each seated guardian and nothing else from an application is
  published. It now also names the operator registry at
  me.ochk.io/api/operator/registry, which lists, to anyone, the operator key of
  every accepted application, the operator id made from it and when it was
  accepted, seated or not.
- **What sites get.** The Terms and the Privacy policy said a site receives your
  Bitcoin address, email or attestation tier only if you grant that scope, and
  the Privacy policy that no scope releases cross-site data. The attestation
  tier is no longer offered. Both now list what a site can ask you to share:
  your Bitcoin address, your email, six single numbers about your activity
  across apps, four numbers about statements other apps made about you, and the
  statements you choose. The Privacy policy says no share gives a site your
  balance, your site sign-ins or your events on other sites, and both say that
  signing in with a backed account tells a site what backs it (the Privacy
  policy: the coin's amount and age floors, when it was checked, and a per-site
  number), never the coin. The Privacy policy's summary at a glance says the
  same.
- **What orangecheck stores.** It said the list is what an auditor would find,
  that every item is metadata, and that none of it lets orangecheck sign for
  you. It now says these are records orangecheck keeps, that none is a private
  key, and that the keys orangecheck holds are named under custody in the
  Terms. It adds what the list left out: passkeys, a coin backing your account,
  the Google or GitHub id, the keyed and the unkeyed hash kept beside an email,
  a session's id and the roster id shared by sessions in one browser, the site
  you first signed up through, and OC Chat device vouches and revocations. Its
  description and summary no longer claim an account of every record.
- **Drop manifests.** It said they name no one. It now says a manifest names
  the site's project, the drop's label and window, its counts and amounts, and
  no person.
- **Cookies.** It said ochk.app sets up to three cookies of its own. It now
  lists each: `__Host-oc_session`, `__Host-oc_also_0` to `_2` (other accounts'
  sign-in tokens), `__Host-oc_active` (the active did:oc, which ochk.app's page
  script reads), `__Host-oc_oauth`, the three sign-in handoff cookies, and
  `oc_logo`. It said me.ochk.io has five cookies and Plausible analytics. It now
  says those are cookies ochk.io's sites share across the domain, that
  me.ochk.io itself sets only `oc_logo`, and that its pages also run
  orangecheck's own counter.
- **Page analytics on ochk.app.** It named one counter, orangecheck's own at
  insights.ochk.io. It now names the second ochk.app loads, overlook.technology,
  what that one keeps (a page's path, where you came from, campaign tags, your
  country, region and city, your device, browser and operating system), that it
  stores neither your IP address nor your browser string, and how to opt out
  with `?ov_ignore=1`.
- **Retention and security.** Event and rebind envelopes are kept until your
  account is deleted, and a deletion also removes coin backings and chat device
  records, as the deletion section already said. "Emails encrypted at rest"
  now points to the hashes kept beside them.

Its "What changed" note's 11 November entry names all of this, and the Terms
are dated 2026-11-11.

## [0.7.34] — 2026-11-11

### Changed — ochk.app's privacy policy says what a charter publishes from a guardian application

The `me` profile's Privacy policy (guardian applications) said the
questionnaire's handle, name, jurisdiction, contact channel and fingerprint are
published in the federation charter, because guardians are named trust anchors.
A federation charter lists the operator key of each seated guardian, so it now
says: the answers are held for the review, a federation charter publishes the
operator key of each seated guardian, and nothing else from an application is
published yet. Whether a charter should also name its operators is an open
decision; a change to what a charter publishes will be its own entry here.

Its "What changed" note gains an entry for 11 November, its 27 and 28 October
entry now says only that an application holds the questionnaire's answers, and
the policy is dated 2026-11-11. The Terms render exactly as before.

## [0.7.33] — 2026-11-08

### Changed — ochk.app's deletion page is called by its name

The `me` profile's Terms (termination) and Privacy policy (its summary and
identity & account deletion) sent a person to "your settings" to delete their
account. ochk.app calls that page Account, and the link already went there, so
all three now say "your Account page". No claim changes.

## [0.7.32] — 2026-11-08

### Changed — ochk.app says how a balance is settled before deletion

The `me` profile's Terms (termination) told a person with a balance above zero
to bind a payout destination and instruct a cash-out before deleting, or to
contact us. Its Privacy policy (identity & account deletion) said to settle a
non-zero balance first. While payouts are in testing there is no cash-out to
start yourself, so both now say: if your balance is above zero, contact us
before you delete, and we settle it by hand first. The Privacy policy's "What
changed" note gains an entry for 8 November, and both documents are dated
2026-11-08.

Both documents also use the words ochk.app uses elsewhere: "while ochk.app is
in testing" where they said "during bring-up", "what you earn" where they said
"cashback", and "an opaque account id (did:oc)" where the Privacy policy said
"opaque did_oc". No other claim changes.

## [0.7.31] — 2026-11-07

### Changed — ochk.app's links name the pages that hold them

The `me` profile linked three ochk.app addresses that now redirect. The
Terms' "your settings" (deleting your identity) and the Privacy policy's
"your settings" (deleting your account) pointed at `/me/settings`; both now
point at `/me/account#delete`, the section that deletes an account. The
Privacy policy's "the privacy comparison" pointed at `/privacy-compare`; it now
points at `/trust#privacy`. The words are unchanged, and so is every claim.

## [0.7.30] — 2026-11-06

### Changed — every Privacy policy lists the logo cookie

`@orangecheck/app-design` 2.5.0 draws a second logo, which a reader chooses by
opening a page with `?logo=pixel` in its address. The choice is kept in a
cookie, `oc_logo`, like the other appearance choices, and the Privacy
policies of ochk.io, ochk.app and OC Vault now name it. The Terms render
exactly as before.

- **ochk.io** (the `protocol` profile). The cookie list named `oc_theme ·
  oc_skin · oc_motion` as your light/dark, appearance and reduced-motion
  choices. It now names `oc_logo` with them, and says it is set only when you
  open a page with `?logo=` in its address, is kept for a year, and is deleted
  by `?logo=classic`.
- **ochk.app** (the `me` profile). It said ochk.app sets two cookies of its
  own; it now says up to three and names `oc_logo`, set for ochk.app alone. It
  said me.ochk.io has four cookies; it now says five, with `oc_logo` among the
  preference cookies.
- **OC Vault**. The appearance cookies that apply on vault.ochk.io now include
  `oc_logo`.

Each Privacy policy is dated 2026-11-06. Their dated notes stay as they were:
a logo choice says nothing about you, and nothing kept about you changed.

## [0.7.29] — 2026-11-03

### Changed — ochk.app's Terms and Privacy policy say what is true today

Five corrections to ochk.app's documents (the `me` profile), ruled together.
ochk.io's and OC Vault's documents render exactly as before.

- **Every way to sign in.** Section 02 of the Terms said an identity is made
  two ways, a Bitcoin wallet or an email code. It now names email, Google,
  GitHub and a Bitcoin wallet, and the custody lines that say who holds a key
  name email, Google and GitHub together.
- **Paying, in the future tense.** Both documents said ochk.app pays you in
  sats and that a share of each fee flows back to you. No app pays real sats
  yet, so they now say ochk.app will.
- **Custody destinations, as far as they are built.** The Terms promised
  federation custody and self-custody graduation as the destination, a
  federation run without orangecheck, and graduation to self-custody at any
  time; the summary said federations would take the balance over; the Privacy
  policy listed a record of each federation to self-custody move. The planned
  stage keeps orangecheck's executor holding each claim until it is paid to a
  Lightning wallet you choose, and both documents now say only that. The
  custody section is headed "custody & payouts", not "custody & graduation", the
  custody disclosure still to come no longer lists graduation, the Termination
  section no longer mentions a sweep to self-custody, and orangecheck is the
  party that will move the money once payouts open. The custody record entry
  says none is made while the system is in testing.
- **What checks offline, and what backing ties.** The Terms' overview said your
  identity is anchored in Bitcoin and verifiable offline. An account that is not
  backed is tied to no bitcoin. What checks offline is a receipt's signature,
  given the public key we publish, and only a paid event has a signed receipt; a
  timestamp checks against Bitcoin only once it is anchored. The overview now
  says each of those, and that backing ties your account to bitcoin you hold.
- **orangecheck, lowercase.** Both documents now write the brand lowercase, as
  ochk.app's pages do. While no entity is registered the party of record goes
  by the brand, so these documents define it as "orangecheck". A new `BRAND`
  token carries the site's spelling into the shared clauses; a site sets it
  with `brand` in the registry. The clauses set in capitals keep ORANGECHECK.

Both documents are dated 2026-11-03. Nothing here changes what is kept or who
sees it, so the Privacy policy's dated note of what changed stays as it was.

## [0.7.28] — 2026-10-31

### Added — a dated note of what changed, at the top of each Privacy policy

Each Privacy policy promises prominent notice of material changes, and the
corrections from 8 to 31 October were material, but they were listed only
here. ochk.io's, ochk.app's and OC Vault's Privacy policies now open with
"What changed, 8 to 31 October 2026": a line linking this changelog, then a
dated list, newest first, of every change to what is kept or who sees it.
Corrections that only removed a claim are left to this changelog. ochk.app's Privacy policy is dated 2026-10-31; its date
had stayed at 2026-10-28 when 0.7.25 added the contact form.

## [0.7.27] — 2026-10-31

### Changed — vault's owner console

ochk.io's Privacy policy named one owner console. It now names two:
analytics.ochk.io and, for a vault account, vault.ochk.io's. Both list each
email address masked, and the policy now says how: the first character of the
part before the @ when that part has three or more characters, and none of it
otherwise. Their account searches and actions refuse an email address, so the
policy again says an account is found by email only through a lookup. 0.7.26
dropped that clause because vault's actions still took an email; they no longer
do.

### Added — emailed team invites in the vault Privacy policy

The vault policy never mentioned emailed invites. It now says a manager's
emailed invite keeps your email address on the invite, shows it to the team's
managers, and sends it with the link through Resend. It also says the link
carries the team key only sealed under a one-time code the manager gives you,
which OrangeCheck never sees, and when the invite is deleted.

## [0.7.26] — 2026-10-31

### Changed — the console's search, and the notice date's time zone

ochk.io's Privacy policy said the owner console shows each email masked and
that a reveal or lookup asks for a recorded reason. It now also says the
console's account search refuses an email address. The first-sign-in notice's boundary, "up to and
including 29 October 2026", now says it is a UTC date, in both places it
appears.

## [0.7.25] — 2026-10-29

### Changed — who can see an email in the owner console

ochk.io's Privacy policy said the owner console's account list shows each
account's email and that a lookup asks for a written reason. The list now
shows each email masked; revealing one, or looking up one account, asks for a
written reason that is recorded before the email is shown.

### Changed — what the first-sign-in notice names

The Privacy policy said the operators' first-sign-in email names your `did:oc`
and your Bitcoin address or email address. It now names your `did:oc` and the
kind of sign-in only; notices sent up to and including 29 October 2026 also
named the identity. The deletion section's "what stays" says the same.

### Added — ochk.app's contact form

ochk.app's Privacy policy did not mention its contact form. It now says the
form sends your email address, an optional name, the topic and your message to
our inbox through our email provider (Resend), kept only as long as we need
them to reply.

### Changed — a payout waits 24 hours after a destination change

ochk.app's Terms listed when a payout is held but not the hold after you change
your payout destination. They now say a payout waits for 24 hours after that
change and then goes out on its own.

## [0.7.24] — 2026-10-29

### Changed — ochk.io's Terms and Privacy cover chat, cosign, btc and globe

chat.ochk.io, cosign.ochk.io, btc.ochk.io and globe.ochk.io link to ochk.io's
Terms and Privacy policy, which named only ochk.io, its docs and the six verb
sites. Both now name all four. The Terms say what each site is, that cosign,
btc and globe are free and that chat's optional Personal plan is prepaid for a
fixed period and does not renew, that payments between people on chat and
cosign go directly between them, and that btc.ochk.io's market data and
commentary, some of it written by an AI model, are not advice. The Privacy
policy has a section on what each of the four keeps: chat holds only
encrypted messages awaiting pickup (14 days, or 365 on Personal) and no IP
address; cosign's messages are not end-to-end encrypted and its operators can
read them; btc keeps only the alert thresholds you save, and its hourly commentary uses
market data and web searches, nothing about you; globe keeps nothing.

### Changed — what ochk.io stores, and who can read it

The list of what signing in stores left out several things ochk.io keeps. It
now also names a Google or GitHub account id (stored unencrypted), the roster
id that links accounts signed in from one browser and the site you signed up
through, a coin that backs your account (address, outpoint, amount, the signed
message, and earlier backings), OC Chat device vouches and revocations
(revocations are also published to Nostr relays), and btc.ochk.io alert
thresholds. It also says that OrangeCheck's operators can see an account's
decrypted email in an owner-only console, and that a lookup of one account
asks for a written reason.

### Changed — the relay and retention clauses

The Privacy policy said relay.ochk.io stores each record with the address of
its host's proxy. It now says each record is stored with a pseudonym of the
sender's IP address, keyed in memory and replaced each UTC day, used for write
limits, and that the IP address itself is never stored. It said an expired
session "is not yet deleted automatically"; it now says one is deleted the
next time anyone signs in. It adds what email sign-in codes keep, and that
coin backings, OC Chat device records and btc alerts are deleted with the
account. Terms and Privacy are dated 2026-10-29.

### Added — when ochk.app holds a payout

ochk.app's Terms said nothing about held payouts. A new paragraph under
"fees, payouts & taxes" says when a payout is held (an earlier attempt may
have gone through; payouts are paused, limited or not yet open to you; the
paying node cannot cover what is owed or its fee limit is unknown; the
destination is invalid; or the records disagree), what releases each hold,
that an uncertain payout is never retried on its own, and that a hold does
not cancel what you are owed. ochk.app's Terms are dated 2026-10-29.

### Changed — who completes an ochk.io deletion, what blocks it, what stays

ochk.io's Privacy policy said account data is deleted when your
account-deletion request completes. It now says a person completes the
request, aiming for 48 hours; that nothing is erased while sats are owed or
payouts are pending on ochk.app, guardian-operator duties are live, you own
developer projects or an OC Connect app, or you own a vault team that still
has other members; and what stays: the first-sign-in email our operators
received, anything published to Nostr or anchored to Bitcoin, a hashed
marker that refuses old sessions for about 30 days, and a hashed record of
an account a site made for you.

### Changed — OC Vault's Privacy policy on the extension and on deletion

vault.ochk.io's Privacy policy said there is no OC Vault browser extension
yet and that the sealed vault key stays until you ask us to remove it. It now
says the extension is built for Chrome and Firefox, is not yet in a store, and
has public source, and describes it in the present tense: ciphertext cache,
key in RAM only except an opt-in passkey seal, a fill that carries only a
username and password, and network access to vault.ochk.io and ochk.io only.
Deleting your account removes the sealed key and the rest of your vault data,
is refused while you own a team that still has other members, and keeps
payment records under a keyed id. vault's Privacy policy is dated 2026-10-29.

### Added

- `PROTOCOL_LINKED_SITES` includes chat, cosign, btc and globe.

## [0.7.23] — 2026-10-28

### Changed — what a deletion keeps

ochk.app's Privacy policy said completing a deletion erases your data on
ochk.io, me.ochk.io, vault, chat and cosign, with payment receipts kept for
accounting, and that a person reviews the request within 48 hours. It now says
which records stay: payment records keep their amounts and times for
accounting; the audit log and the deletion request stay, without the reason
you gave; each keeps the account only as a keyed id, or not at all; and on
cosign, your messages in conversations with other people and the reports you
filed stay, with your account taken off them. It says a person completes the
request and that we aim to do that within 48 hours, with an alert when one has
waited a day. The "at a glance" line on deletion now points to that section. The erasure
email and ochk.app's deletion page say the same. The Privacy policy is dated
2026-10-28.

## [0.7.22] — 2026-10-27

### Changed — what ochk.app asks of a guardian operator

ochk.app's Terms said it "does not require your legal name, government ID, or
physical address", and its Privacy policy said it "never collects your legal
name, government ID, or physical address", with no limit. Both now say this of
people who sign in, use apps or get paid, which is true on every path. The
Privacy policy's list of what orangecheck stores gains "guardian applications":
an application to run a guardian, through ochk.app or by email to
apply@ochk.io, holds the answers to the operator questionnaire, which asks,
among other things, for a public handle, the name of the person or organisation
that will run the guardian, its jurisdiction, a public contact channel, a key
fingerprint and two references. Through ochk.app it can also hold an optional
handle and email address that only the reviewer sees, for the decision. The
questionnaire's handle, name, jurisdiction, contact channel and fingerprint are
published in the federation charter, as the questionnaire (A1, E1) and the
charter format say, because guardians are named trust anchors; nothing is
checked against an ID and nothing else is published. Both documents are dated
2026-10-27.

The owner may still decide that operators are not named. In that case this
item and the questionnaire's question come out together.

### Changed — how long a deleted account's copies last

The Privacy policy's deletion section said backups roll off within 30 days. It
now adds that copies cached by our CDN expire within a day: ochk.app's cache
holds some me.ochk.io answers for up to a day. The erasure email and ochk.app's
deletion page say the same.

## [0.7.21] — 2026-10-26

### Added — what relay.ochk.io keeps

The ochk.io Privacy policy did not mention relays at all, though every family
site reads and publishes signed records through relay.ochk.io, which
orangecheck runs. Its "sent from your browser to others" list now names
relay.ochk.io: the records it keeps (public, archived daily, replaced by a
newer version from the same key or removed at their own expiry, otherwise
deleted only on a lawful takedown), that each is stored with our host's proxy address rather
than the visitor's and that this is never served, that Fly.io carries each
connection for its own short retention window, and that our host's connection
logs for the relay can hold the visitor's IP address and connection times for
7 days. The retention list says the same. Third-party relays stay covered by
the Terms.

## [0.7.20] — 2026-10-26

### Changed — a session no longer keeps an IP address

ochk.io stopped writing the IP address to a session's row; the sign-in log
still records it for each sign-in and each identity linked or removed, and
clears it after 90 days. The ochk.io Privacy policy's "each session" line and
the ochk.app Privacy policy's "session record" line no longer name an IP
address; both sign-in log lines and both retention lists say the IP is cleared
after 90 days, and the ochk.app list now names the sign-in log as the ochk.io
list does. Both Privacy policies' updated dates move to 2026-10-26.

### Added — the calendars an OC Chat handle claim reaches

Neither the ochk.io Terms nor its Privacy policy said that claiming an OC
Chat @handle sends anything outside orangecheck. The Terms' third-party list,
and a new "sent from your browser to others" list in the Privacy policy, now
name the three OpenTimestamps calendars the browser sends the claim's SHA-256
fingerprint to, and mempool.space, which it reads the address's coins and
block headers from, and say each sees the visitor's IP address and when they
asked. The Privacy policy has no single list of recipients, so the line sits
in both. Both documents' updated dates move to 2026-10-26.

## [0.7.19] — 2026-10-25

### Added — the record of which sites you sign in to

The ochk.app Privacy policy's list of what orangecheck stores did not mention
that me.ochk.io records which live sites a person signed in to or shared data
with, and when. It now does: a site can name the person as the one who earned
for an event only once that record exists, no site sees it, and it is erased
with the account or with that site's project. The sentence on what
integrators never receive called the same record "your connected-sites list";
it now uses the one name, "your site sign-ins". The Privacy policy's updated
date moves to 2026-10-25.

## [0.7.18] — 2026-10-24

### Changed — what sites learn when you sign in

The ochk.app Terms and Privacy policy said the id a site gets for you is
unlinkable across sites, so two sites could not correlate you. They now say
each site gets its own subject id for the events it reports, but signing in
gives every site the same orangecheck id (did:oc), so sites that compare ids
can tell it is you. The policies' short descriptions no longer list a
"per-integrator scoped identity", and the Terms' updated date moves to
2026-10-24.

## [0.7.17] — 2026-10-24

### Changed — the record a deletion keeps is under a keyed id

The ochk.app Privacy policy said the record of a deleted account is kept under
the account's id, and that payment receipts are kept under an id that no
longer leads to the person. It now says both are kept under a keyed id, so the
record by itself doesn't say whose account it was: me.ochk.io, vault, chat and
cosign each keep them under a keyed hash of the account's id, and none of them
looks a deleted account up by its own id any more. orangecheck holds the key,
so it does not claim the record can never be linked back. The policy's updated
date moves to 2026-10-24.

## [0.7.16] — 2026-10-24

### Added — deleting an account that runs a guardian

The ochk.app Privacy policy's deletion section did not mention guardian
operators. It now says an operator can delete once their operator key holds
no seat or hosted guardian, has finished any exit, created no federation that
still exists, and is owed nothing. It says that charter signatures, incidents
and amendment proposals the key signed stay public under the key, with what
the operator wrote in them, and that exit records and machine reports stay
visible to that federation's guardians and to orangecheck.

### Added — the record a deletion keeps

The same section now says that a record of the deletion is kept under the
account's id, out of public view, so sessions the account already had stop
working and the deletion can be shown.

## [0.7.15] — 2026-10-23

### Added — an account a site made for you

The ochk.app Privacy policy said nothing about accounts a site makes through
OrangeCheck Connect. It now says what is kept for one (a hash of the id the
site gave you, a keyed hash of your email if the site sent one, when it was
made, whether you agreed to earn, and what it earned), that it keeps no
sign-in times, that it earns nothing until you agree, and how it ends: you
claim it and delete your own account, or the site deletes it unless it holds
earnings, after which only a hash remains so it cannot be made again without
you.

## [0.7.14] — 2026-10-20

### Changed — the docs address

The protocol Terms and Privacy policy named `docs.ochk.io` as a covered site. The
docs now live at `ochk.io/docs` and the old host redirects there, so both
documents say "ochk.io, including its documentation at ochk.io/docs". What is
covered is unchanged.

## [0.7.13] — 2026-10-20

### Changed — one contact address

General and privacy questions went to hello@ochk.io while the sites' contact pages
said contact@ochk.io. Both now say contact@ochk.io. Security reports still go to
security@ochk.io.

## [0.7.12] — 2026-10-20

### Changed — no PGP key is claimed

The security block said a PGP fingerprint and key were published; none was. It now
offers email or a private GitHub security advisory.

### Changed — one reply target for security reports

- **`SecurityDisclosure`, was:** "acknowledgement within 72 hours of receipt"
  and "triage within 7 days — whether we agree it is a vulnerability, the
  severity assigned, and a target fix date". **Now:** "we aim to reply to every
  report within 30 days" and "we can't promise a time to a fix yet". Every
  OrangeCheck repository and page now states the same target.

## [0.7.11] — 2026-10-19

### Changed — the Service is ochk.app; me.ochk.io is its API

me.ochk.io's pages are retiring into ochk.app. me.ochk.io stays, serving the
API. No fact about custody, money, data or cookies changed; only which address
the documents call the Service.

- **me terms, who the Service is, was:** "me.ochk.io is a commercial product
  operated by OrangeCheck … The same Service is also served at ochk.app … and
  'me.ochk.io' in them means both." **Now:** "ochk.app is a commercial product
  operated by OrangeCheck … Its API is served at me.ochk.io, from the same
  accounts and records: these Terms govern the Service at either address, and
  'ochk.app' in them means both."
- **me terms, acceptance, was:** "By accessing or using me.ochk.io, you agree
  …". **Now:** "By accessing or using ochk.app or its API at me.ochk.io, you
  agree …".
- **me terms, every sentence whose subject was the product** (overview, not a
  bank, earning, no KYC, abuse limits, disclaimers, regulatory status,
  termination) now says ochk.app where it said me.ochk.io. Integrators "integrate
  ochk.app through its API at me.ochk.io".
- **me privacy, scope, was:** "both of its addresses, me.ochk.io and ochk.app
  … 'me.ochk.io' below means both". **Now:** "both of its addresses, ochk.app
  and its API at me.ochk.io … 'ochk.app' below means both." "never collects
  your legal name" now has ochk.app as its subject. The cookie paragraphs swap
  order, so ochk.app's comes first; both say what they said before.
- **me.ochk.io is still named** where the address itself is the fact: the
  cross-site linkage sits in storage on me.ochk.io infrastructure, the cookies
  set on me.ochk.io, the data a deletion erases there, and its own anchors.
- **Titles:** "Terms of Service — ochk.app" and "Privacy Policy — ochk.app"
  (were "— me.ochk.io"). The `me` site's `host`, `product` and
  `productShort` are `ochk.app`; its slug stays `me`.
- **ochk.io terms and privacy, was:** "the commercial products me.ochk.io and
  vault.ochk.io" publish their own Terms, pricing and privacy policies.
  **Now:** "ochk.app and vault.ochk.io".

`test/claims.test.mjs` now fails if me.ochk.io is the subject of a claim about
the Service, or is named as a commercial product.

## [0.7.10] — 2026-10-17

### Changed — deleting an account deletes it

Account deletion now completes across the family: erasing a person's data on
me.ochk.io, vault, chat and cosign, then closing their sign-in on ochk.io.

- **me.ochk.io, "deletable":** was "you can permanently revoke your identity
  in your settings", while completing a request left the sign-in account in
  place. Now: "you can delete your account in your settings: your data is
  erased and your sign-in closes".
- **me.ochk.io, retention of the account row:** was "deleted on request via
  the account-deletion flow", which never touched it. Now: deleted, with
  sign-in identities, passkeys and sessions, when the request completes;
  anchored and published data cannot be deleted by anyone.
- **me.ochk.io, "identity & account deletion":** now says a person reviews the
  request within 48 hours; completing it erases data on ochk.io, me.ochk.io,
  vault, chat and cosign and closes the sign-in; payment receipts are kept
  for accounting under an id that no longer leads to the person; backups roll
  off within 30 days; Nostr and Bitcoin records cannot be removed, and the
  attestations, polls, pledges, stamps and chat listing a person published
  carry their Bitcoin address. It no longer says "no federation is bound
  during bring-up" or that published records name no one.
- **ochk.io, account and sign-in records:** was "kept until you ask us to
  delete them … there is no automatic deletion yet". Now: deleted when the
  account-deletion request completes.

## [0.7.9] — 2026-10-16

### Changed — the last two places that tied held earnings to email sign-in

- **me.ochk.io terms, accounts, was:** email-OTP users hold no key, "so
  OrangeCheck holds what you accrue during bring-up". **Now:** OrangeCheck
  holds an email user's signing key, and either way, during bring-up, holds
  the cashback every user accrues.
- **me.ochk.io terms, custody, was:** "for email users, during this period,
  OrangeCheck is a custodian". **Now:** a custodian of email users' signing
  keys and of every user's accrued cashback. 0.7.8 corrected the same claim in
  three other places.

## [0.7.8] — 2026-10-16

### Changed — a wallet user's earnings are held by OrangeCheck too

- **me.ochk.io terms, custody, was:** "If you sign in with BIP-322 … it
  cannot move your funds", with nothing on what such a user earns. **Now:**
  adds that cashback a user accrues is a balance OrangeCheck owes until it is
  paid out, and that during bring-up OrangeCheck holds those sats for every
  user, however they sign in. This is what /custody has computed all along.
- **me.ochk.io terms, regulatory status, was:** OrangeCheck custodies "the
  funds it pays to email-identity users"; "Self-custody (BIP-322) users are
  unaffected: OrangeCheck never holds their keys or their funds." **Now:** it
  custodies the cashback it pays to every user; BIP-322 users keep their
  keys, and their accrued cashback is held by OrangeCheck until paid out.
- **me.ochk.io terms, summary, was:** "if you sign in with your own bitcoin
  wallet, orangecheck holds no keys and no funds." **Now:** a wallet user
  keeps their keys; either way, during bring-up OrangeCheck holds what you
  have earned until it is paid out or federations take it over.

### Fixed

- The two clauses set in capitals now name the entity in capitals too
  ("IN NO EVENT SHALL ORANGECHECK"), via a new `ENTITY_UPPER` token.
- Links read as words ("your settings", "the security page") instead of raw
  paths. Same destinations.

## [0.7.7] — 2026-10-15

### Changed — wording only, no change to what is claimed

- **All terms, entity of record, was:** 'operated as the unincorporated
  project "OrangeCheck (OCHK), an unincorporated project"', which said it
  twice. **Now:** 'the party of record is OrangeCheck (OCHK), an
  unincorporated project'. The successor clause is unchanged.
- **me.ochk.io terms and privacy, summary line, was:** named me.ochk.io.
  **Now:** names me.ochk.io and ochk.app, as both documents' first callout
  already did.

## [0.7.6] — 2026-10-15

### Changed — the Service has a second address

- **me.ochk.io terms and privacy, was:** named only me.ochk.io. **Now:** say
  once that the same Service is also served at ochk.app, from the same accounts
  and records, and that both documents govern it at either address.
- **me.ochk.io privacy, cookies, was:** listed the four `.ochk.io` cookies.
  **Now:** also lists ochk.app's two (`__Host-oc_session`, bound to ochk.app;
  `__Host-oc_oauth`, at most ten minutes during a Google or GitHub sign-in) and
  that ochk.app's page analytics are orangecheck's own cookie-free counter.

## [0.7.5] — 2026-10-09

### Added — the signup email to operators

- **ochk.io privacy, was:** silent on it. **Now:** when a new account first
  signs in, OrangeCheck's operators get an email through Resend naming its
  `did:oc` and the identity it signed in with, a Bitcoin address or an email
  address. oc-www has sent that email since the owner notifications shipped.

## [0.7.4] — 2026-10-09

### Fixed — me.ochk.io does not publish envelopes

- **me.ochk.io terms and privacy, was:** "Nostr-published envelopes" and
  "Nostr-published event roots" are immutable public records of fee flows.
  **Now:** each envelope's hash is anchored to Bitcoin and a salted commitment
  to it goes to Nostr. Neither names the user, the site or the amount; the
  envelope is served only to whoever holds its id. Drop manifests, which name
  no one, are published in full. me.ochk.io changed what it publishes on
  2026-10-09, before any envelope reached a relay.

## [0.7.3] — 2026-10-08

### Fixed — the policies now say what the code stores

Each passage below was compared with the code that does the storing (oc-www
`lib/auth/*`, oc-vault-web `lib/vault-key.ts`, `lib/backup.ts`, `lib/export.ts`),
and where they disagreed the text was rewritten from the code. A test
(`test/claims.test.mjs`, now in CI) renders every Terms and Privacy document
and fails on each phrase that was live and false.

- **ochk.io privacy, was:** sign-in is "Sign in with Bitcoin … no password, no
  email"; session rows hold "a user-agent hash"; the cookie is `SameSite=Lax`;
  server logs "retained 90 days, then auto-deleted". **Now:** sign-in is a
  Bitcoin signature, an email code, Google or GitHub; the verified email is
  stored encrypted, with a one-way hash for lookup; each session stores the
  token's hash, the IP address and the full user-agent string; sign-ins and
  identity changes are logged with IP and user-agent; passkeys store a public
  key and label; every cookie is listed with its real attributes
  (`oc_session` HttpOnly; Secure; SameSite=None; 30 days); request logs live
  only in the hosting provider's own window; nothing is deleted on a timer
  yet, and the policy says so.
- **ochk.io terms, was:** the same Bitcoin-only, `SameSite=Lax` account
  paragraph. **Now:** matches the privacy policy.
- **Was:** "idle accounts with no session activity for 24 months are deleted
  automatically". No such job runs. **Now:** kept until you ask.
- **vault privacy and terms, was:** "the Bitcoin address you sign in with … no
  email, no name"; the vault key "never leaves your control"; "we cannot see
  your vault key or any recovery material"; the export "works offline with
  vault-core"; a released browser extension; logs kept 90 days. **Now:** data
  is filed under the did:oc; the vault key is stored sealed under the
  passphrase and the recovery code, and stays after the cloud copy is
  deleted unless you ask; the encrypted backup (key plus entries) is the
  self-sufficient file, the plain export is not; the extension is marked
  unreleased.
- **me privacy, was:** "you sign up with a Bitcoin signature or an email/phone
  one-time code"; session records without device or IP; two cookies; logs
  kept 90 days. **Now:** no phone sign-in exists and an email is personal
  data; session records include IP and user-agent; four cookies; request logs
  as above.

## [0.7.0] — 2026-09-18

### Fixed — four passages still denied the custody that §custody admits

0.5.0 corrected the custody clause to say plainly that during bring-up
OrangeCheck holds the key that pays email-identity users. Four other passages in
the same document were left asserting the destination as the present, including
the one a regulator reads:

- "OrangeCheck does not hold your funds" (what this is) → now states that during
  bring-up OrangeCheck operates every role, custody included, and points at the
  custody section.
- "OrangeCheck does not itself custody, transmit, or take possession of user
  funds" (regulatory) → now states that the federations do not exist yet, that
  OrangeCheck itself custodies and transmits for email users during bring-up and
  why, and that BIP-322 users are unaffected. The pending counsel analysis now
  covers both the bring-up posture and the end state.
- "orangecheck holds no keys and no funds" (summary) → now splits by sign-in
  method, which is the only honest one-line answer.
- Both meta descriptions said "federation-custodied by default" → now
  "OrangeCheck-custodied during bring-up, federation custody and self-custody
  graduation as the destination".

This matters beyond accuracy: `me.ochk.io`'s rail-posture store refuses to arm a
bounded mainnet test until the Terms are marked corrected. With the document
contradicting itself, that gate could be satisfied over a live falsehood.

Custody is staged by design — OrangeCheck plays every role during bring-up to
prove the system works, and hands each one to independent operators as they
arrive. The documents now say that, in one voice.

## [0.5.0] — 2026-09-04

### Fixed — the me.ochk.io custody clause asserted three things that are not true

The clause read:

> me.ochk.io is **non-custodial with respect to OrangeCheck**: OrangeCheck holds
> no private keys and no federation key shares, and cannot move your funds. […]
> For email-OTP users, a Fedimint **federation** — run by independent guardian
> operators, never OrangeCheck — holds funds under a threshold scheme.

Three claims, all false as of today:

1. **"OrangeCheck holds no private keys."** OrangeCheck operates the paying
   rail's Lightning signing key.
2. **"cannot move your funds."** It can, and for an email user it is the only
   thing that can.
3. **"a federation … never OrangeCheck — holds funds."** There are no
   independent guardians. No federation holds anything.

This was not a future-tense problem awaiting a rail decision — it was already
wrong, describing the destination as though it were the present.

The clause now separates the two cases honestly. BIP-322 self-custody is real
today and says so without qualification. For email sign-in it states plainly
that OrangeCheck currently holds the key that pays you and is therefore a
custodian and the party that moves the money, that the federation is the design
rather than the state, and that graduation remains available.

It then points at **live, computed surfaces** — `/custody` and
`/api/federations` — for which posture is in force, what bounds it, and what has
settled. A legal document cannot fetch, so the durable pattern is for it to
describe the *mechanism* and name where the current state is published. Those
surfaces are derived from the system, so they cannot drift from this document
the way a fixed sentence did.

**This release is a prerequisite for the mainnet bounded test, enforced in
code.** `oc-me-web`'s `validateRailConfig` refuses to activate the
`bounded-test` posture unless `terms_corrected_at` is set — so the rail cannot
carry a real satoshi while this clause is uncorrected. That is deliberate: a
false custody claim while money moves is the most damaging failure available to
this product, and "we meant to update the Terms" is not a defence.

## [0.4.0] — 2026-09-03

### Fixed

- **OC Vault's Privacy Policy claimed something untrue about what OrangeCheck
  can see.** Under "what we cannot see" it listed *"How many items you store or
  how often you use them"*. Both halves are visible:

  - `countBlobs()` runs `select('envelope_id', { count: 'exact', head: true })`
    and `/api/blobs/[id]` refuses a write once that count reaches
    `MAX_BLOBS_PER_IDENTITY` (5,000). The exact item count is not merely
    visible, it is *load-bearing* — it enforces the published service limit.
  - `vault_blobs` holds one row per item with an `updated_at` column and an
    index on `(identity_address, updated_at desc)`, and `GET /api/blobs`
    returns `[{ envelope_id, updated_at }]`. That is per-item write cadence.

  The claim is removed from "cannot see" and the truth added to "what we
  collect" as a `per-item metadata` entry, which says what is visible, why
  (the count enforces the ceiling; the timestamp tells a second device what to
  re-sync), and what is still true — that no item's contents, name or type is
  visible. The strong claim survives; the overstated one does not.

  A privacy policy is the binding document, and this is the kind of clause a
  reader would rely on. `oc-vault-web/src/pages/security.tsx` carried the same
  sentence and is corrected in that repo.

## [0.3.0] — 2026-09-03

### Fixed — OC Vault terms and privacy stated commercial terms the product does not offer

`vault.ochk.io/terms` renders from this package. It published, as binding
terms:

- **A "vault Cloud Lifetime" tier at 210,000 sats one-time**, with its own
  `lifetime entitlements` section granting "cloud sync for the operational life
  of OC Vault". No such tier exists. It was retired by
  `oc-vault-web/db/migrations/0015_drop_lifetime_tier.sql`, `VaultTier` omits
  it, `SELLABLE_TIERS` is `['monthly','annual','family']`, and the product's own
  `/pricing` page carries a panel headed **"why no lifetime?"** arguing that a
  one-time lifetime price is "the promise that gets quietly broken later". The
  Terms sold one anyway — so a customer who paid and then read the Terms had a
  documented claim to a perpetual entitlement OC has engineered itself not to
  grant. Section removed; the export/continuity guarantee it also carried is
  kept, under `continuity & export`, where it does not depend on a paid tier.

- **An annual price of 21,000 sats/year.** The real annual tier is 70,000 sats
  for 365 days (`src/lib/billing/plans.ts`), and the monthly (7,000/30d) and
  family (200,000/365d) tiers were not mentioned at all. Prices are no longer
  restated here: the document now points at
  [vault.ochk.io/pricing](https://vault.ochk.io/pricing) as the authoritative
  price list, so it cannot drift out of agreement with it again. What the Terms
  DO now state is the structure, which is the part that belongs in terms: every
  paid tier is a prepaid period that expires and does not auto-renew, and no
  perpetual tier is sold.

- **Lightning as the payment rail**, in five places — the plans section, the
  section hint, the SEO description, the third-parties list and the
  data-collected list. `POST /api/checkout` hard-codes
  `paymentMethods: ['BTC-CHAIN']`, and Lightning is off family-wide. All five
  now say on-chain Bitcoin, and the third-parties entry no longer disclaims
  "the availability of the Lightning Network" for a network it does not use.

## [Unreleased]

- _(no pending changes)_

