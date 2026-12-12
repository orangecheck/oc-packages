# ochk.app · Quickstart

Two tracks. **Sign in** is free and stands on its own: five steps, and your app
signs people in and can keep bots out. **Pay your users** is optional, and you
can add it whenever you like: five steps, the last one going live. Nothing here
needs a sales call, and nothing is destructive. The words these steps use are in
[the glossary](https://ochk.io/docs/me/glossary#for-developers).

Building with a coding agent? Give it
[the orangecheck MCP server](https://ochk.io/docs/integration/mcp): it reads these steps for your
stack, and checks your deployed site against
[the checklist](https://ochk.io/docs/me/quickstart#check-it-before-real-people-sign-in).

## Sign in (free)

### 1 · create a project

Sign in at [ochk.app](https://ochk.app/me/projects/new) with the account you
already have. Your orangecheck account is your developer account. The new
project asks for your app's name and domain, how people sign in (choose
**orangecheck sign-in**), and when to pay your users. Leave that at **Off**; the
second track turns it on.

```text
name:    Your App
domain:  yourapp.example
→ project key: pk_test_a4f9k2x…
```

A new project starts in test mode, so its key starts `pk_test_`. It keeps that
key, prefix and all, once it goes live. Real people sign in through a test-mode
project with the popup, and through [Connect](https://ochk.io/docs/connect) (a site that keeps its
own login makes an orangecheck account for its users from its own backend), just
as through a live one. [Native sign-in](https://ochk.io/docs/integration/native-sign-in) (an app or
a game signing the player in through their own browser) signs in only you until
the project is live. Going live is for paying and native sign-in, so a project
that signs people in with the popup or Connect can stay in test mode. A project
that pays nobody goes live once its domain is verified.

Your server needs two values from the project, in its environment and never in a
browser:

- `OC_PROJECT_KEY`, the project key above.
- `OC_SIGNING_SECRET`, the project's **signing secret**, from its **Keys &
  webhooks** tab. It proves a request comes from your project: me-client signs
  its reads of your list of ended sessions with it, and your events if you pay.

Sign-in works before your domain is verified. Writes from signed-in people
don't, once your server holds both values: a request that changes something (any
method but `GET`, `HEAD` or `OPTIONS`) answers `503 revocations_unavailable`
until the domain is verified, while reads go on. The SDKs let a write through
only once they have read your **list of ended sessions** (the tokens people
ended at your site, and everyone who signed out everywhere), and me.ochk.io
serves that list only for your verified domain and its subdomains. If your own
session replaces the token, your exchange is such a write too. So verify the
domain ([step 5](https://ochk.io/docs/me/quickstart#5--verify-your-domain)) before you deploy. A host outside the
domain, such as a `*.vercel.app` preview, stays that way: test the whole flow on
a subdomain of your domain, or on localhost.

On `http://localhost` or `http://127.0.0.1`, writes answer the same `503` until
a test project names that address, port included, as its **development origin**:
on its **Sign-in** tab under **Local development**, or with
`PATCH /api/me/projects/[id]` and `{ dev_origin }`. Until then the list for it
answers `403 dev_origin_not_declared`
([while you build](https://ochk.io/docs/me/sdk#when-someone-ends-every-session)). A live project has
no development origin.

### 2 · add the sign-in button

```bash
npm install @orangecheck/me-client
```

If your own session replaces the token after sign-in, your server also needs
`@orangecheck/auth-core` 2.12.0 or later, for `integratorRevocationCheck`
([how](https://ochk.io/docs/me/sdk#if-your-own-session-replaces-the-token)).

The button opens orangecheck's sign-in popup. The person signs in there with
email, Google, GitHub or a Bitcoin wallet, and the popup hands your page a
**token** bound to your origin, its **audience**. Your page sends the token to
your own server, in the `Authorization` header and nowhere else:

```tsx
// pages/signin.tsx
import type { ReactElement } from 'react';

import { SignInWithOrangecheck } from '@orangecheck/me-client/react';

import '@orangecheck/me-client/button.css';

export default function SignIn(): ReactElement {
    return (
        <SignInWithOrangecheck
            className="btn" // your own button class
            onSignedIn={async ({ token }) => {
                const r = await fetch('/api/auth/session', {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${token}` },
                });
                if (r.ok) location.assign('/dashboard');
            }}
        />
    );
}
```

The button keeps your class and adds the orangecheck mark.
[The sign-in button](https://ochk.io/docs/integration/sign-in-button) has its props, the plain-HTML
version and the rules for its words.

Without React, [`signInWithOc()`](https://ochk.io/docs/sdk/me-client/popup/functions/signInWithOc)
opens the same popup from a button of your own. Call it inside a click handler,
or the browser blocks the popup:

```ts
import { signInWithOc } from '@orangecheck/me-client/popup';

document.querySelector('#signin')!.addEventListener('click', async () => {
    const result = await signInWithOc();
    if (!result) return; // closed, blocked, or failed
    const r = await fetch('/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${result.token}` },
    });
    if (r.ok) location.assign('/dashboard');
});
```

No bundler? `dist/popup.mjs` in the published package is a single ES module with
no imports of its own. Copy it from the version you install to your own origin,
say as `/js/oc-popup.mjs`, import `signInWithOc` from that path in a
`<script type="module">`, and copy it again when you upgrade.

A page served with `Cross-Origin-Opener-Policy: same-origin` never gets the
token back; send `same-origin-allow-popups`, or no such header. A page that must
stay cross-origin isolated (`same-origin` with `Cross-Origin-Embedder-Policy`,
for `SharedArrayBuffer`) can't relax it: open the sign-in from a page of your
own that isn't isolated, such as your account page, let it send the token to
your server, and send the person back once your session is set. Under a Content
Security Policy the popup needs no orangecheck origin in `connect-src` or
`frame-src`: it opens a window and takes one message from it. Only `script-src`
must allow wherever you serve the module.

Your server keeps the token in an httpOnly cookie, out of reach of your page's
scripts. The route reads the token only from the `Authorization` header, and
signs the person out on `DELETE`:

```ts
// Next.js Pages · pages/api/auth/session.ts
import type { NextApiRequest, NextApiResponse } from 'next';

import { checkOcToken, revokeToken } from '@orangecheck/me-client/server';

const ATTRS = 'Path=/; HttpOnly; Secure; SameSite=Lax';

export default async function session(
    req: NextApiRequest,
    res: NextApiResponse
) {
    if (req.method === 'DELETE') {
        // Sign-out: clear the cookie, then end the token at orangecheck too.
        const token = req.cookies.oc_session;
        res.setHeader('Set-Cookie', `oc_session=; ${ATTRS}; Max-Age=0`);
        try {
            if (token) await revokeToken(token);
        } catch {
            // Signed out here either way; the token still expires on its own.
        }
        return res.status(204).end();
    }
    if (req.method !== 'POST') return res.status(405).end();
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const checked = await checkOcToken(token, {
        audience: 'https://yourapp.example',
    });
    // ochk.io's keys can't be read right now: the page can try again.
    if (checked.status === 'unavailable') {
        return res.status(503).json({ ok: false, reason: checked.reason });
    }
    // 'audience': a genuine token made for another site. Check `audience` above.
    if (checked.status !== 'valid') {
        return res.status(401).json({ ok: false, reason: checked.reason });
    }
    const maxAge = (checked.session.exp ?? 0) - Math.floor(Date.now() / 1000);
    res.setHeader(
        'Set-Cookie',
        `oc_session=${token}; ${ATTRS}; Max-Age=${maxAge}`
    );
    res.status(200).json({ ok: true });
}
```

The Next.js App Router, Express and Hono make the same three moves: read the
token from the header, check it with `checkOcToken`, set the cookie.

```ts
// Next.js App Router · app/api/auth/session/route.ts
import { checkOcToken } from '@orangecheck/me-client/server';
import { NextResponse } from 'next/server';

export async function POST(req: Request) {
    const auth = req.headers.get('authorization') ?? '';
    const token = auth.replace(/^Bearer\s+/i, '');
    const checked = await checkOcToken(token, {
        audience: 'https://yourapp.example',
    });
    if (checked.status === 'unavailable') {
        return NextResponse.json(
            { ok: false, reason: checked.reason },
            { status: 503 }
        );
    }
    if (checked.status !== 'valid') {
        return NextResponse.json(
            { ok: false, reason: checked.reason },
            { status: 401 }
        );
    }
    const maxAge = (checked.session.exp ?? 0) - Math.floor(Date.now() / 1000);
    const res = NextResponse.json({ ok: true });
    res.cookies.set('oc_session', token, {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        maxAge,
    });
    return res;
}
```

```ts
// Express
import { checkOcToken } from '@orangecheck/me-client/server';
import express from 'express';

const app = express();

app.post('/api/auth/session', async (req, res) => {
    const token = (req.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    const checked = await checkOcToken(token, {
        audience: 'https://yourapp.example',
    });
    if (checked.status === 'unavailable') {
        return res.status(503).json({ ok: false, reason: checked.reason });
    }
    if (checked.status !== 'valid') {
        return res.status(401).json({ ok: false, reason: checked.reason });
    }
    const maxAge = (checked.session.exp ?? 0) - Math.floor(Date.now() / 1000);
    res.cookie('oc_session', token, {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        maxAge: maxAge * 1000, // Express counts milliseconds
    });
    res.json({ ok: true });
});
```

```ts
// Hono, Bun, Deno
import { checkOcToken } from '@orangecheck/me-client/server';
import { Hono } from 'hono';
import { setCookie } from 'hono/cookie';

const app = new Hono();

app.post('/api/auth/session', async (c) => {
    const token = (c.req.header('authorization') ?? '').replace(
        /^Bearer\s+/i,
        ''
    );
    const checked = await checkOcToken(token, {
        audience: 'https://yourapp.example',
    });
    if (checked.status === 'unavailable') {
        return c.json({ ok: false, reason: checked.reason }, 503);
    }
    if (checked.status !== 'valid') {
        return c.json({ ok: false, reason: checked.reason }, 401);
    }
    const maxAge = (checked.session.exp ?? 0) - Math.floor(Date.now() / 1000);
    setCookie(c, 'oc_session', token, {
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
        path: '/',
        maxAge,
    });
    return c.json({ ok: true });
});
```

Another site can't send a token to this route: a request from another origin
that carries an `Authorization` header needs a CORS grant you never give. A 503
means ochk.io's keys could not be read, not a bad token, so the page can try
again. A 401 with `reason: 'audience'` (me-client 0.63.0 or later) means the
token is genuine but was made for another site: set `audience` to your site's
origin exactly, `https://` and any port included. `checkOcToken` checks the
token, not who can sign in (step 4): step 3 applies that on every request that
reads the cookie. If your own session replaces the token, run the exchange
inside the wrapper instead
([if your own session replaces the token](https://ochk.io/docs/me/sdk#if-your-own-session-replaces-the-token)).
A Python backend uses the `orangecheck` package:
[a sign-in route in FastAPI](https://ochk.io/docs/sdk/python#sign-in-fastapi). A backend in another
language checks the token itself: see
[verify without the SDK](https://ochk.io/docs/me/sdk#verify-without-the-sdk).

The token lasts as long as the person's ochk.io session, 30 days at most, and is
never refreshed: when it expires, they sign in again. To sign someone out, send
`fetch('/api/auth/session', { method: 'DELETE' })`. The route clears the cookie,
which signs them out of your site, then ends the token with
[`revokeToken`](https://ochk.io/docs/me/sdk#ending-a-session), so orangecheck refuses it too. The
cookie clears at once even when ending the token fails, and a token orangecheck
did not end stays valid until it expires, 30 days at most. On the App Router,
Express or Hono it is the same: read the `oc_session` cookie, clear it, then end
that token. Signing out of ochk.io does not sign them out of your site. Once
your server has your project key and signing secret, its list of ended sessions
carries each token ended at your origin and every session someone ended
everywhere, and your server refuses either within about two minutes while it can
read that list (see
[when someone ends every session](https://ochk.io/docs/me/sdk#when-someone-ends-every-session)).

`@orangecheck/auth-client` is for orangecheck's own sites; integrators use
me-client. Its `<OcSignIn>` and `<OcSessionProvider>` work only on `*.ochk.io`
and ochk.app, which share orangecheck's session. On your site, use the button or
the popup, and read your own session in React as [React](https://ochk.io/docs/me/sdk#react) shows.

### 3 · check the session on your server

The wrapper, [`withOcAuth`](https://ochk.io/docs/sdk/me-client/server/functions/withOcAuth), reads
the `oc_session` cookie from step 2. It needs both values from step 1 in your
server's environment: `OC_PROJECT_KEY`, passed as `projectKey`, and
`OC_SIGNING_SECRET`, which it reads itself to fetch your list of ended sessions.
Have your server refuse to start without either.

```ts
// Next.js Pages · pages/api/auth/me.ts
import { withOcAuth } from '@orangecheck/me-client/server';

export default withOcAuth(
    async (req, res) => {
        if (!req.ocSession) return res.status(401).json({ ok: false });
        res.status(200).json({
            ok: true,
            account: {
                id: req.ocSession.sub,
                did_oc: req.ocSession.did_oc,
            },
        });
    },
    {
        audience: 'https://yourapp.example',
        projectKey: process.env.OC_PROJECT_KEY!,
    }
);
```

The Next.js App Router has no wrapper. There,
[`checkOcSession`](https://ochk.io/docs/sdk/me-client/server/functions/checkOcSession) reads the
cookie, [`checkSignInRule`](https://ochk.io/docs/sdk/me-client/server/functions/checkSignInRule)
applies who can sign in, and the route sets the cache headers the wrappers set:

```ts
// Next.js App Router · app/api/auth/me/route.ts
import { checkOcSession, checkSignInRule } from '@orangecheck/me-client/server';
import { NextResponse } from 'next/server';

const headers = {
    'Cache-Control': 'no-store, private',
    Vary: 'Cookie, Authorization',
};

export async function GET(req: Request) {
    const checked = await checkOcSession(req.headers, {
        audience: 'https://yourapp.example',
        method: req.method,
    });
    if (checked.status === 'unavailable') {
        return NextResponse.json(
            { ok: false, reason: checked.reason },
            { status: 503, headers }
        );
    }
    if (checked.status !== 'signed_in') {
        return NextResponse.json({ ok: false }, { status: 401, headers });
    }
    const rule = await checkSignInRule(checked.session, {
        projectKey: process.env.OC_PROJECT_KEY!,
    });
    if (!rule.ok) {
        return NextResponse.json(rule.body, { status: rule.status, headers });
    }
    const { sub, did_oc } = checked.session;
    return NextResponse.json(
        { ok: true, account: { id: sub, did_oc } },
        { headers }
    );
}
```

Express:

```ts
import { ocAuthExpress } from '@orangecheck/me-client/server';
import express from 'express';

const app = express();
app.use(
    ocAuthExpress({
        audience: 'https://yourapp.example',
        projectKey: process.env.OC_PROJECT_KEY!,
    })
);

app.get('/api/auth/me', (req, res) => {
    if (!req.ocSession) return res.status(401).json({ ok: false });
    res.json({
        ok: true,
        account: { id: req.ocSession.sub, did_oc: req.ocSession.did_oc },
    });
});
```

Hono, Bun, Deno:

```ts
import type { OcHonoEnv } from '@orangecheck/me-client/server';

import { ocAuthHono } from '@orangecheck/me-client/server';
import { Hono } from 'hono';

const app = new Hono<OcHonoEnv>();
app.use(
    '*',
    ocAuthHono({
        audience: 'https://yourapp.example',
        projectKey: process.env.OC_PROJECT_KEY!,
    })
);

app.get('/api/auth/me', (c) => {
    const session = c.get('ocSession');
    if (!session) return c.json({ ok: false }, 401);
    return c.json({
        ok: true,
        account: { id: session.sub, did_oc: session.did_oc },
    });
});
```

Every `/api/auth/me` here answers `{ ok: true, account: { id, did_oc } }`, the
shape [React](https://ochk.io/docs/me/sdk#react)'s `SessionProvider` reads.

`audience` is the origin of the page that opened the popup, exactly: your site's
origin, or `http://localhost:5173` while you develop, never your API's origin. A
token issued to any other origin is refused. `projectKey` makes the wrapper
enforce who can sign in (step 4) from your project's settings; a key that names
no project answers `500 unknown_project_key`. The wrapper fetches and caches
orangecheck's keys itself, so there are no JWKs to handle. `did_oc` is the
person's account id, the same in every app.

### 4 · choose who can sign in

On your project's **Sign-in** tab, under **Who can sign in**:

| Choice                 | Who gets in                                                              |
| ---------------------- | ------------------------------------------------------------------------ |
| **Everyone** (default) | every orangecheck account                                                |
| **Backed by bitcoin**  | accounts backed by one coin of **at least N sats, held at least D days** |

The coin stays in the person's wallet, and you never see it. A change is read by
your server within a minute. If it can't read the rule, the last one read stands
for up to ten minutes, and after that signed-in requests are refused until it
can. An account below the bar gets `403 bond_required` with a `back_url`, where
the person can back their account. Details, and how to keep one account per
coin: [Who can sign in](https://ochk.io/docs/me/require-bond).

That is sign-in. It costs nothing, in test mode or live.

### 5 · verify your domain

Verify the domain you named in step 1. Until it is **verified**, the list of
ended sessions isn't served for it, so once your server holds both values from
step 1, writes from signed-in people answer `503 revocations_unavailable`. Your
project shows the token to use. To verify your domain, add either record, then
check it from your project:

```text
# DNS TXT at yourapp.example (apex)
oc-verify=<token>

# OR a meta tag in <head> at https://yourapp.example/
<meta name="oc-domain-verify" content="<token>" />
```

The check reads the HTML your server sends for `https://yourapp.example/`. A
single-page app must put the tag in its static `index.html`: one added by
JavaScript after load is never seen.

Once it is verified, your list of ended sessions is served for the domain and
every subdomain of it, so "sign out everywhere" reaches your site, and writes go
on. For a project that only signs people in, verifying changes nothing else: no
events, no charges, and sign-in works the same before and after.

Going live is for paying your users and for native sign-in. A project that pays
nobody can go live once its domain is verified, from the **Test or live** card
on its Overview. A project that pays goes live as the last step of paying your
users ([go live](https://ochk.io/docs/me/quickstart#5--go-live)).

### check it before real people sign in

Each line is a way an integration has gone wrong, with why it matters. The first
group is for every site. The others are for a site whose own session replaces
the token, and for one that keeps its own accounts.

**Every site**

- [ ] No script ever holds the token: not in `localStorage`, not in
      `sessionStorage`. _Any script on the page could read it._
- [ ] Your page sends the token to your server only in the `Authorization`
      header, and your session route reads it only from there. _Another site
      can't send that header to your route without a CORS grant you never give._
- [ ] Your server verifies it with your exact origin as `audience`. _A token
      made for another site must not sign anyone in here._
- [ ] If your site answers at both `www` and the apex, those are two audiences:
      `audience` lists both origins, or one host redirects to the other before
      anyone signs in. _A token made at `www` is refused at the apex, and the
      other way round._
- [ ] Unless your own session replaces it, the token is kept in an httpOnly
      cookie, as in step 2. _No script can read it there._
- [ ] Signing out clears your session and, where the token is your session,
      [ends the token](https://ochk.io/docs/me/sdk#ending-a-session). _Otherwise orangecheck goes on
      accepting the token until it expires; once ended, your own server refuses
      it within about two minutes too, while it can read the list._
- [ ] Your server has `OC_PROJECT_KEY` and `OC_SIGNING_SECRET`, refuses to start
      without either, and your domain is verified (step 5). _Without them, "sign
      out everywhere" never reaches your site; with them and no verified domain,
      your writes wait._
- [ ] A session someone ended everywhere is refused within about two minutes
      while your server can read the list, and a token without `rh` is refused:
      me-client 0.40.0 and `orangecheck` 3.0.0 do this unless you pass
      `requireHandle: false` (`require_handle=False`). _Nothing could ever end
      it._
- [ ] Anything you mint while someone is signed in (your session, a provider
      session, API keys, OAuth grants, refresh tokens) ends when their session
      ends everywhere. _Otherwise sign-out ends the cookie and leaves a key
      working._
- [ ] While the list can't be read, writes wait for those grants and tokens too,
      not only for web sessions; reads go on. If your own table of handles
      breaks, only orangecheck sessions are affected. _A failure on our side or
      yours must not lock out your other logins, or let ended sessions write._

**If your own session replaces the token**
([how](https://ochk.io/docs/me/sdk#if-your-own-session-replaces-the-token))

Your site has its own sessions (yours, or a provider's such as Supabase or
Auth0), so the token is spent once and never stored.

- [ ] The token's `jti` is spent in a store all your servers share, until `exp`
      (`spendOnce` / `spend_once`). _A token replayed to another instance must
      not sign in twice._
- [ ] Its `rh`, `aud` and `iat` go with your session on the server, before you
      hand the session out, never in a second call from the browser. _The
      browser could bind another token's handle, or none._
- [ ] The exchange applies who can sign in (inside `withOcAuth`, or with the
      rule read as [who can sign in](https://ochk.io/docs/me/require-bond) says) and waits while the
      list of ended sessions can't be read. _`verifyOcToken` alone lets in an
      account below your floor._
- [ ] The token is ended right after the exchange. _You don't keep it, so
      sign-out can't end it later. A stored token is a 30-day credential you
      didn't need to keep._
- [ ] Each later check of that session asks the list with its `rh`, `aud` and
      `iat` only, never the `jti` or `sub`. _Ending the token put its `jti` on
      your list, so a check that names it ends your own session._

**If you keep your own accounts**
([your own accounts](https://ochk.io/docs/me/sdk#your-own-accounts))

- [ ] A first sign-in creates a new user with a random id and a row keyed by
      `did_oc`; nothing finds a user by an identifier derived from the did.
      _Anyone can compute it from the did and register that account first._
- [ ] Outsiders can't pre-register the address or username a first sign-in
      creates in your identity provider: public signup is off, or users are
      created only through an admin API that refuses an existing one. A provider
      session minted for anyone but the expected user is refused. _Otherwise the
      first sign-in walks into an account someone prepared._
- [ ] A first sign-in that loses a race leaves no orphan account. _A stray user
      with no did is an account nobody can reach or clean up._
- [ ] One did per account, enforced by the database. _Code checks race; a unique
      key doesn't._

**If you link orangecheck to accounts with their own login**
([linking](https://ochk.io/docs/me/sdk#your-own-accounts))

- [ ] Link and unlink each ask for a sign-in with your own login from the last
      five minutes, never one the did itself started, on accounts that have
      their own login. _A stolen orangecheck session must not attach or detach
      itself._
- [ ] A did another user already has is refused. _One person, one account._
- [ ] The account's own email address is told on link and unlink. _The owner
      learns of a change they didn't make._
- [ ] Unlink ends the sessions the unlinked did started, and the grants it
      approved. _Otherwise unlinking leaves it signed in._
- [ ] The account page shows the link, with an unlink button. _People can see
      and undo it._

## Pay your users (optional)

### 1 · when you pay

On your project's **Paying** tab, under **Pay your users**: **Off** (the
default), **Always**, or **Promos**, each a named stretch with a start and an
end. Outside a pay period an event earns nothing, costs nothing and leaves no
record, so on a live project sending events from code that runs all the time is
safe. A test project is stricter: it records events only for you, its owner. An
event for anyone else rejects with a `MeClientError` carrying `status` 403 and
`errorCode` `earner_not_project_owner`, paying or not, and records nothing, so
try events signed in as yourself, or catch that error, until you go live.
Details: [Paying your users](https://ochk.io/docs/me/paying-users).

### 2 · what each event earns

For each event, set what your user earns: a fixed number of sats, or a share of
a payment. You pay that plus the fee: 20% of the price, rounded to a whole sat
and at least 1 sat, so your user gets about 80%. Earns 100, you pay 125. The
smallest earning is 1 sat, and you pay 2. The **Paying** tab shows the exact
price for each earning you set.

| Event                   | Group       | Your user earns     | You pay             |
| ----------------------- | ----------- | ------------------- | ------------------- |
| `account_creation`      | One-time    | 800 sats            | 1,000 sats          |
| `payment_authorization` | Per action  | 0.4% of the payment | 0.5% of the payment |
| `session_creation`      | Per session | 40 sats             | 50 sats             |

Add your own events too, on the **Paying** tab under "What each event earns":
**Add your own event** takes a key (`lesson_completed`, say: up to 64 letters,
digits and `_ . : -`), the name ochk.app lists it under where people find apps
that pay (up to 80 characters, none of orangecheck's own names), how often it
pays, and what your user earns. Nothing is kept until you press Save. An event
your project doesn't have is refused `event_not_enabled`, whether or not you are
paying yet. To name what happened on each person's activity, send `action_label`
with the event (step 3). Try numbers first in the
[sandbox](https://ochk.app/integrate/sandbox). In the config
(`IntegratorPriceConfig`) a price is `site_pays`, and your user earns
`user_share_pct` of it, which is `0.8`. A config sent with a lower share is
saved at `0.8`, with the lower price that earns your user the same, unless that
price is outside the platform's price bounds (`422 config_invalid`).

### 3 · send events from your server

```ts
import { oc } from '@orangecheck/me-client';

declare const didOc: string; // who earns: req.ocSession.did_oc from step 3 of sign-in

const res = await oc.event.fire({
    project_key: process.env.OC_PROJECT_KEY!,
    subtype: 'account_creation',
    signingSecret: process.env.OC_SIGNING_SECRET,
    accountId: didOc,
});
if (!res.earned) {
    // res.reason 'not_paying': not paying now, so no event was recorded or charged.
    // 'not_billed': recorded, and it paid nobody. A test project's event never earns.
}
```

Your own events, and per-action ones, take `action_label`: up to 280 characters
of plain text naming what happened ("Connected Claude to their Studio"). It is
signed into the receipt, and the person sees it on their activity and the
receipt's page; without one, they see orangecheck's name for a built-in event,
or your own event's key.

Send from your backend, never the browser. The signing secret, on your project's
**Keys & webhooks** tab, proves the call comes from your project; showing or
replacing it asks you to confirm it's you. From Python, or without the SDK, see
[signing an event](https://ochk.io/docs/me/api#signing-an-event). Every event a live project is
billed for gets a receipt anyone can check offline: its signature against
orangecheck's published key, and, once a calendar commits it, an OpenTimestamps
proof against Bitcoin. [An example receipt](https://ochk.app/verify/example)
shows the signature check; it records no real event, so it has no timestamp.

### 4 · send a test event

On your project, **Send a test event** sends a sample event under your project
key through the same pipeline as a real one. It is stored with your project's
events, delivered to your [webhooks](https://ochk.io/docs/me/webhooks), and gets a receipt you can
open. It records whether or not you are paying now. Nobody is paid.

### 5 · go live

Live mode needs your domain verified ([sign-in step 5](https://ochk.io/docs/me/quickstart#5--verify-your-domain)
says how). A project that pays also needs its balance funded and settlement
open. Your project shows each one:

```text
✓ domain verified
✓ balance funded      (only when paying)
· settlement open     (only when paying)
```

The switch is the **Test or live** card. A project that pays nobody has it on
its Overview, right after **Sign people in**; a project that pays has it as the
last step of **Pay your users**. The **Paying** tab shows it too. Going live
keeps your project key and secrets the same, and you can return to test mode at
any time.

Paying is in testing: settlement is not open for any project yet, so no real
sats move. A project that pays nobody can go live now, and a live project starts
paying people once settlement opens. Until it opens, no event is signed or
timestamped: orangecheck signs and timestamps only an event that paid, and never
a test event. Your project's page shows when that changes.

## See it working

[Run the whole funnel yourself](https://ochk.io/docs/integration/reference): open example sites in
Node and Python that follow this page, with tests for each item on the
checklist. They run offline with no account.

[me-demo.ochk.io](https://me-demo.ochk.io) is an integration we built ourselves:
a fictional newsletter site (Lumen Notes), styled deliberately unlike
orangecheck. Its sign-in button is the `signInWithOc()` popup from step 2. It
runs on an `ochk.io` subdomain, so it gets orangecheck's own session rather than
a token bound to its origin, and it sends no events: your site's path is the one
on this page.

## Next

- [SDK reference](https://ochk.io/docs/me/sdk): every export, with types
- [Integrations](https://ochk.io/docs/me/integrations): the sign-in button beside your other
  providers, example prices, errors
- [Webhooks](https://ochk.io/docs/me/webhooks): receiving events, delivery and retries
- [HTTP API](https://ochk.io/docs/me/api): every `me.ochk.io/api/*` endpoint
- [Glossary](https://ochk.io/docs/me/glossary): the words the product uses
