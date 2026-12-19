#!/usr/bin/env node
/*
 * What only a click or an effect shows, in a DOM (jsdom): a copy button puts
 * the exact bytes on the clipboard, a message's final newline included (a
 * wallet signs the bytes, and lock's binding statement ends in LF), toasts
 * take the page's mode from next-themes, a command runs on Enter, a prompt
 * asked twice refuses until the two match, a countdown says its seconds.
 * Run after `yarn build`.
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
for (const f of ['components', 'primitives', 'chrome', 'mdx', 'code', 'session']) {
    if (!existsSync(join(here, `../dist/${f}.js`))) {
        console.error(`✗ dom: dist/${f}.js is missing; run yarn build first`);
        process.exit(1);
    }
}

const dom = new JSDOM('<!doctype html><html data-oc-app="ochk"><body></body></html>', { url: 'https://example.test/', pretendToBeVisual: true });
const { window } = dom;
const copied = [];
Object.defineProperty(window.navigator, 'clipboard', {
    value: { writeText: async (t) => void copied.push(t), readText: async () => copied.at(-1) ?? '' },
});
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
// jsdom does no layout: scrolling into view is a no-op.
window.Element.prototype.scrollIntoView ??= function scrollIntoView() {};
window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};
// Node has its own Event and CustomEvent; a DOM node only takes jsdom's (Radix dispatches CustomEvents).
for (const key of ['window', 'self', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLFormElement', 'Element', 'Node', 'Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'FocusEvent', 'PointerEvent', 'NodeFilter', 'DocumentFragment', 'MutationObserver', 'ResizeObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'localStorage', 'matchMedia']) {
    Object.defineProperty(globalThis, key, { value: key === 'window' || key === 'self' ? window : window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const require = createRequire(import.meta.url);
const { act, createElement: h } = require('react');
const { createRoot } = require('react-dom/client');
const { ThemeProvider } = require('next-themes');
const { toast } = require('sonner');
const C = require(join(here, '../dist/components.js'));
const P = require(join(here, '../dist/primitives.js'));
const Ch = require(join(here, '../dist/chrome.js'));
const { mdxComponents } = require(join(here, '../dist/mdx.js'));
const { rehypeCode } = require(join(here, '../dist/code.js'));
const { SessionAccount } = require(join(here, '../dist/session.js'));
const { OcSessionProvider } = require('@orangecheck/auth-client');

let failures = 0;
let checks = 0;
const check = (ok, msg) => {
    checks++;
    if (!ok) {
        console.error(`✗ dom: ${msg}`);
        failures++;
    }
};
const show = (b) => JSON.stringify(b);

async function mount(el) {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(el));
    return { host, unmount: () => act(async () => root.unmount()).then(() => host.remove()) };
}

async function copyFrom(host) {
    const button = host.querySelector('button[aria-label="Copy code"]');
    if (!button) return null;
    copied.length = 0;
    await act(async () => button.click());
    return copied[0] ?? null;
}

// SignMessage: the copy is the message the wallet signs, byte for byte, its final LF included.
{
    const message = 'oc-lock binding v3\naddress: bc1q9h7gaw6m5x7dqcz0l4s3n2u4kq8r0vjz5e3w7t\nid: 86020d78db788237e9f0c1b2a3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a85eeb1c\n';
    const { host, unmount } = await mount(h(C.SignMessage, { address: 'bc1q9h7gaw6m5x7dqcz0l4s3n2u4kq8r0vjz5e3w7t', message, onSignature: () => {} }));
    const got = await copyFrom(host);
    check(got === message, `SignMessage: copied ${show(got?.slice(-12))}, not the message's exact bytes ${show(message.slice(-12))}`);
    await unmount();
}

// SignMessage takes one signature at a time: a second press, or a wallet's signature, waits for the first to settle.
{
    const address = 'bc1q9h7gaw6m5x7dqcz0l4s3n2u4kq8r0vjz5e3w7t';
    const calls = [];
    let settle;
    const onSignature = (sig) => {
        calls.push(sig);
        return new Promise((resolve, reject) => (settle = { resolve, reject }));
    };
    let take;
    const wallets = (t) => {
        take = t;
        return h('button', { type: 'button', onClick: () => t('wallet-sig') }, 'Sign with UniSat');
    };
    const { host, unmount } = await mount(h(C.SignMessage, { address, message: 'm', wallets, onSignature }));
    const area = host.querySelector('textarea');
    const form = host.querySelector('form');
    const submit = form.querySelector('button[type="submit"]');
    const wallet = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Sign with UniSat');
    await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(area, 'pasted-sig');
        area.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    check(typeof take === 'function', 'SignMessage: a function slot is not handed take');
    // Two presses before a render: the second must not reach the site.
    await act(async () => {
        form.requestSubmit();
        form.requestSubmit();
    });
    check(calls.length === 1, `SignMessage: two presses of the paste submit took ${calls.length} signatures`);
    check(submit.disabled && submit.getAttribute('aria-busy') === 'true', 'SignMessage: the paste submit is not held while the signature is checked');
    check(wallet()?.matches(':disabled') && host.querySelector('fieldset')?.parentElement?.classList.contains('opacity-50'), 'SignMessage: the wallet buttons are not held, and dimmed, while a pasted signature is checked');
    await act(async () => take?.('wallet-sig'));
    check(calls.length === 1, `SignMessage: a wallet's signature was taken while a pasted one was checked (${show(calls)})`);
    const notUsed = () => host.textContent.includes('so that signature was not used');
    check(notUsed(), 'SignMessage: a wallet signature that came during a check was dropped without a word');
    await act(async () => settle.resolve());
    check(!submit.disabled && !wallet()?.matches(':disabled') && !host.querySelector('fieldset')?.parentElement?.classList.contains('opacity-50'), 'SignMessage: still held, or dimmed, after the check settled');
    check(!notUsed(), 'SignMessage: still says a signature was not used after the one being checked settled');
    await act(async () => wallet()?.click());
    check(calls.length === 2 && calls[1] === 'wallet-sig', `SignMessage: the wallet's signature was not taken once the first settled (${show(calls)})`);
    check(!notUsed(), 'SignMessage: still says a signature was not used after one was taken');
    // A refusal releases too, and the site keeps its rejection.
    const unhandled = [];
    const note = (e) => unhandled.push(e);
    process.on('unhandledRejection', note);
    await act(async () => settle.reject(new Error('refused')));
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    process.off('unhandledRejection', note);
    check(!submit.disabled, 'SignMessage: still held after the check was refused');
    check(unhandled.length === 1 && unhandled[0]?.message === 'refused', `SignMessage: the site's rejection was ${unhandled.length ? 'changed' : 'swallowed'}`);
    await act(async () => form.requestSubmit());
    check(calls.length === 3, 'SignMessage: no signature taken after a refusal');
    await act(async () => settle.resolve());
    await unmount();
}

// SignMessage: a site that returns nothing is given every signature, as before; busy holds both ways in.
{
    const calls = [];
    const props = { address: 'bc1q', message: 'm', wallets: h('button', { type: 'button' }, 'Sign with UniSat'), onSignature: (sig) => void calls.push(sig) };
    const { host, unmount } = await mount(h(C.SignMessage, props));
    const area = host.querySelector('textarea');
    const form = host.querySelector('form');
    await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(area, 'sig');
        area.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    await act(async () => form.requestSubmit());
    await act(async () => form.requestSubmit());
    check(calls.length === 2, `SignMessage: a site that returns nothing got ${calls.length} of two signatures`);
    await unmount();
    const busy = await mount(h(C.SignMessage, { ...props, busy: true }));
    const slotButton = [...busy.host.querySelectorAll('button')].find((b) => b.textContent === 'Sign with UniSat');
    check(slotButton?.matches(':disabled'), 'SignMessage: busy does not hold the wallet buttons');
    await busy.unmount();
}

// SignMessage: while a wallet signs (its button aria-busy), the paste submit waits, with no spinner, and says why.
{
    const calls = [];
    const { host, unmount } = await mount(h(C.SignMessage, { address: 'bc1q', message: 'm', wallets: h('button', { type: 'button' }, 'Sign with UniSat'), onSignature: (sig) => void calls.push(sig) }));
    const area = host.querySelector('textarea');
    const form = host.querySelector('form');
    const submit = host.querySelector('button[type="submit"]');
    const wallet = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Sign with UniSat');
    await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(area, 'sig');
        area.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    const why = () => host.textContent.includes('A wallet is signing.');
    check(!submit.disabled && !why(), 'SignMessage: the paste submit is held with no wallet signing');
    await act(async () => wallet.setAttribute('aria-busy', 'true'));
    check(submit.disabled && submit.getAttribute('aria-busy') !== 'true' && why(), 'SignMessage: a pasted signature can be sent while a wallet signs, or the wait is not said');
    // A submit that skips the disabled button (requestSubmit, a site's own submit button) still waits.
    await act(async () => form.requestSubmit());
    check(calls.length === 0, `SignMessage: a form submit took a pasted signature while a wallet signs (${show(calls)})`);
    await act(async () => wallet.removeAttribute('aria-busy'));
    check(!submit.disabled && !why(), 'SignMessage: the paste submit stays held after the wallet stopped');
    await act(async () => form.requestSubmit());
    check(calls.length === 1 && calls[0] === 'sig', `SignMessage: the pasted signature was not taken once the wallet stopped (${show(calls)})`);
    await unmount();
}

// SignMessage: a wallet answers through the take of the render it was pressed in. Busy raised meanwhile
// still holds it, and the person who approved in the wallet is told it was not used until busy ends.
{
    const { useState } = require('react');
    const calls = [];
    let take;
    let setBusy;
    function Site() {
        const [busy, set] = useState(false);
        setBusy = set;
        return h(C.SignMessage, {
            address: 'bc1q',
            message: 'm',
            busy,
            wallets: (t) => {
                take = t;
                return h('button', { type: 'button' }, 'Sign with UniSat');
            },
            onSignature: (sig) => void calls.push(sig),
        });
    }
    const { host, unmount } = await mount(h(Site));
    const pressed = take;
    const notUsed = () =>
        [...host.querySelectorAll('[role="alert"]')].some((p) => p.textContent === 'Your wallet signed while the page was busy, so that signature was not used.');
    await act(async () => setBusy(true));
    await act(async () => pressed('late-sig'));
    check(calls.length === 0, `SignMessage: a wallet signature from before busy was raised was taken while busy (${show(calls)})`);
    check(notUsed(), 'SignMessage: a wallet signature that came while busy was dropped without a word');
    const wallet = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Sign with UniSat');
    await act(async () => wallet.setAttribute('aria-busy', 'true'));
    check(!notUsed(), 'SignMessage: still says a signature was not used once the wallet signs again');
    await act(async () => wallet.removeAttribute('aria-busy'));
    await act(async () => pressed('late-sig'));
    check(notUsed(), 'SignMessage: a second wallet signature that came while busy was dropped without a word');
    await act(async () => setBusy(false));
    check(!notUsed(), 'SignMessage: still says a signature was not used once the page stopped being busy');
    await act(async () => pressed('next-sig'));
    check(calls.length === 1 && calls[0] === 'next-sig', `SignMessage: no signature taken once busy cleared (${show(calls)})`);
    await unmount();
}

// SignMessage says a refusal under the way in that led to it: the wallet row after a wallet, the paste
// field after a paste. One already shown stays where it was said until it changes.
{
    const { useState } = require('react');
    let take;
    let setError;
    function Site({ slot = true }) {
        const [error, set] = useState(null);
        setError = set;
        return h(C.SignMessage, {
            address: 'bc1q',
            message: 'm',
            error,
            wallets: slot
                ? (t) => {
                      take = t;
                      return h('button', { type: 'button' }, 'Sign with UniSat');
                  }
                : undefined,
            onSignature: () => {},
        });
    }
    const { host, unmount } = await mount(h(Site));
    const area = host.querySelector('textarea');
    const form = host.querySelector('form');
    const wallet = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Sign with UniSat');
    const row = host.querySelector('fieldset').parentElement.parentElement;
    const byWallet = () => row.querySelector(':scope > p[role="alert"]')?.textContent ?? null;
    const byPaste = () => form.querySelector('p[role="alert"]')?.textContent ?? null;
    const invalid = () => area.getAttribute('aria-invalid') === 'true';
    const refused = 'not a signature over the message shown';
    await act(async () => take('wallet-sig'));
    await act(async () => setError(refused));
    check(byWallet() === refused && byPaste() === null && !invalid(), `SignMessage: a refusal after a wallet's signature is said by the wallet row ${show(byWallet())}, by the paste field ${show(byPaste())}, field invalid ${invalid()}`);
    await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(area, 'pasted-sig');
        area.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    // The same words for a pasted signature: the error is unchanged, and it moves to the paste field.
    await act(async () => form.requestSubmit());
    await act(async () => setError(refused));
    check(byPaste() === refused && byWallet() === null && invalid(), `SignMessage: a refusal after a pasted signature is said by the paste field ${show(byPaste())}, by the wallet row ${show(byWallet())}, field invalid ${invalid()}`);
    await act(async () => wallet.setAttribute('aria-busy', 'true'));
    check(byPaste() === refused && byWallet() === null, `SignMessage: a refusal already shown moved when a wallet began signing (wallet row ${show(byWallet())})`);
    // A wallet that fails without a signature (the site's onError sets error) is said by the wallet row too.
    await act(async () => wallet.removeAttribute('aria-busy'));
    await act(async () => setError('the wallet did not sign'));
    check(byWallet() === 'the wallet did not sign' && byPaste() === null, `SignMessage: a wallet's own failure is said by the wallet row ${show(byWallet())}, by the paste field ${show(byPaste())}`);
    await unmount();
    const bare = await mount(h(Site, { slot: false }));
    await act(async () => setError('no wallets here'));
    check(bare.host.querySelector('form p[role="alert"]')?.textContent === 'no wallets here', 'SignMessage: with no wallet row, a refusal is not said by the paste field');
    await bare.unmount();
}

// SignMessage waits on any thenable onSignature returns, not only a native Promise.
{
    const calls = [];
    let settle;
    const onSignature = (sig) => {
        calls.push(sig);
        return { then: (ok) => void (settle = ok) };
    };
    const { host, unmount } = await mount(h(C.SignMessage, { address: 'bc1q', message: 'm', onSignature }));
    const area = host.querySelector('textarea');
    const form = host.querySelector('form');
    const submit = form.querySelector('button[type="submit"]');
    await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(area, 'sig');
        area.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    await act(async () => form.requestSubmit());
    await act(async () => form.requestSubmit());
    check(calls.length === 1 && submit.disabled, `SignMessage: a thenable from onSignature did not hold the next signature (${show(calls)})`);
    await act(async () => settle());
    check(!submit.disabled, 'SignMessage: still held after the thenable settled');
    await unmount();
}

// SignMessage: a wallet that answers after the SignMessage it was pressed in has left the page gives nothing.
{
    const calls = [];
    let take;
    const props = {
        address: 'bc1q',
        message: 'm',
        wallets: (t) => {
            take = t;
            return h('button', { type: 'button' }, 'Sign with UniSat');
        },
        onSignature: (sig) => void calls.push(sig),
    };
    const { unmount } = await mount(h(C.SignMessage, props));
    await act(async () => take('first-sig'));
    check(calls.length === 1, `SignMessage: a mounted take gave nothing (${show(calls)})`);
    const pressed = take;
    await unmount();
    await act(async () => pressed('late-sig'));
    check(calls.length === 1, `SignMessage: a signature that came after it left the page was used (${show(calls)})`);
    const again = await mount(h(require('react').StrictMode, null, h(C.SignMessage, props)));
    await act(async () => take('strict-sig'));
    check(calls.length === 2 && calls[1] === 'strict-sig', `SignMessage: under StrictMode's second mount a take gave nothing (${show(calls)})`);
    await again.unmount();
}

// A fence highlighted at build time (rehypeCode → the MDX pre): the copy keeps the final newline.
{
    const source = '# Example charter v1 · canonical bytes\nversion: v1.0.0\n';
    const tree = {
        type: 'root',
        children: [{ type: 'element', tagName: 'pre', properties: {}, children: [{ type: 'element', tagName: 'code', properties: {}, children: [{ type: 'text', value: source }] }] }],
    };
    rehypeCode()(tree);
    const props = Object.fromEntries(Object.entries(tree.children[0].properties).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), v]));
    const { host, unmount } = await mount(h(mdxComponents.pre, props));
    const got = await copyFrom(host);
    check(got === source, `mdx pre: copied ${show(got?.slice(-12))}, not the fence's exact bytes ${show(source.slice(-12))}`);
    await unmount();
}

// A shell transcript still copies its commands, not the prompts or output.
{
    const { host, unmount } = await mount(h(C.CodeBlock, { code: '$ npm install x\nadded 1 package\n', lang: 'bash' }));
    check((await copyFrom(host)) === 'npm install x', 'CodeBlock: a shell transcript copies more than its commands');
    await unmount();
}

// Toasts follow the page's mode, with nothing passed.
for (const mode of ['dark', 'light']) {
    const { host, unmount } = await mount(
        h(ThemeProvider, { attribute: 'class', defaultTheme: mode, enableSystem: false }, h(P.Toaster))
    );
    await act(async () => {
        toast('Saved');
        await new Promise((r) => setTimeout(r, 50));
    });
    const list = host.querySelector('[data-sonner-toaster]');
    check(list?.getAttribute('data-sonner-theme') === mode, `Toaster: ${mode} mode draws ${list?.getAttribute('data-sonner-theme') ?? 'no toaster'}`);
    await act(async () => toast.dismiss());
    await unmount();
}

// CommandDialog: a list before anything is typed, an action that runs on Enter, a place that is a link.
{
    let ran = 0;
    const onQuery = (q) => [
        { label: 'Recent', results: q ? [] : [{ id: 'e1', href: '/vault/e1', title: 'github.com', meta: 'Login' }] },
        { label: 'Actions', results: [{ id: 'lock', title: 'Lock the vault', run: () => ran++ }].filter((r) => !q || /lock/i.test(q)) },
    ];
    const { unmount } = await mount(h(C.CommandDialog, { onQuery, open: true, onOpenChange: () => {}, debounceMs: 0 }));
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    const options = [...document.querySelectorAll('[role="option"]')];
    check(options.length === 2 && options[0].tagName === 'A' && options[1].tagName === 'DIV', `CommandDialog: browsing lists ${options.length} (want a link and an action)`);
    const input = document.querySelector('input[role="combobox"]');
    const key = (k) => act(async () => input.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true })));
    await key('ArrowDown');
    await key('Enter');
    check(ran === 1, 'CommandDialog: Enter on an action does not run it');
    await unmount();
}

// prompt with confirmField: refuses until the two match, then answers.
{
    const { unmount } = await mount(h(P.DialogHost));
    let answer;
    await act(async () => {
        P.prompt({ title: 'Backup passphrase', label: 'Passphrase', secret: true, confirmField: true }).then((v) => (answer = v));
    });
    const fields = () => [...document.querySelectorAll('input[type="password"]')];
    const type = (el, v) =>
        act(async () => {
            const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            set.call(el, v);
            el.dispatchEvent(new window.Event('input', { bubbles: true }));
        });
    const submit = () => act(async () => document.querySelector('form').requestSubmit());
    check(fields().length === 2, `prompt confirmField: ${fields().length} fields, not two`);
    await type(fields()[0], 'correct horse');
    await type(fields()[1], 'correct house');
    await submit();
    check(answer === undefined && document.body.textContent.includes('The two do not match.'), 'prompt confirmField: a mismatch is taken');
    await type(fields()[1], 'correct horse');
    await submit();
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    check(answer === 'correct horse', `prompt confirmField: answered ${show(answer)}`);
    await unmount();
}

// CountdownRing: the seconds left, read as a timer, red for the last few.
{
    const { host, unmount } = await mount(h(C.CountdownRing, { period: 30, remaining: 4 }));
    const t = host.querySelector('[role="timer"]');
    check(t?.getAttribute('aria-label') === '4 seconds left' && t.className.includes('text-destructive'), 'CountdownRing: 4s left is not red, or not said');
    await unmount();
    const clock = await mount(h(C.CountdownRing, { period: 30 }));
    const left = Number(clock.host.querySelector('[role="timer"]')?.getAttribute('aria-label')?.split(' ')[0]);
    const expect = 30 - (Math.floor(Date.now() / 1000) % 30);
    check(Math.abs(left - expect) <= 1, `CountdownRing: from the clock it says ${left}s, the TOTP window has ${expect}s`);
    await clock.unmount();
}

// Panel: full screen draws the body again, bigger; Escape brings it back.
{
    const { host, unmount } = await mount(
        h(C.Panel, { title: 'Price', expandable: true }, (expanded) => h('p', { 'data-size': expanded ? 'big' : 'small' }, 'chart'))
    );
    await act(async () => host.querySelector('button[aria-label="Open full screen"]').click());
    const dialog = document.querySelector('[role="dialog"]');
    check(dialog?.querySelector('[data-size="big"]') && dialog.textContent.includes('Price'), 'Panel: full screen does not draw the body expanded');
    await act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    check(!document.querySelector('[role="dialog"]'), 'Panel: Escape does not close full screen');
    await unmount();
}

// SourceNote: the button opens the source, named and linked.
{
    const { host, unmount } = await mount(h(C.SourceNote, { source: 'Bitnodes', href: 'https://bitnodes.io', detail: 'GET /api/v1/snapshots/latest/' }));
    await act(async () => {
        const b = host.querySelector('button');
        b.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, button: 0 }));
        b.click();
    });
    const pop = document.querySelector('[role="dialog"]');
    check(pop?.querySelector('a[href="https://bitnodes.io"]') && pop.textContent.includes('/api/v1/snapshots/latest/'), 'SourceNote: the popover does not name and link the source');
    await unmount();
}

// ChoiceGroup: a press chooses a card; the arrow keys move the choice, as radios do.
{
    const chosen = [];
    function Pick() {
        const [v, setV] = require('react').useState('a');
        return h(
            C.ChoiceGroup,
            { label: 'Who can post', value: v, onValueChange: (x) => (chosen.push(x), setV(x)) },
            ...['a', 'b', 'c'].map((x) => h(C.ChoiceCard, { key: x, value: x, title: x.toUpperCase() }))
        );
    }
    const { host, unmount } = await mount(h(Pick));
    const radios = () => [...host.querySelectorAll('[role="radio"]')];
    await act(async () => radios()[1].click());
    check(chosen.at(-1) === 'b' && radios()[1].getAttribute('aria-checked') === 'true' && radios()[0].getAttribute('aria-checked') === 'false', `ChoiceGroup: a press does not choose (${show(chosen)})`);
    await act(async () => {
        radios()[1].focus();
        radios()[1].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        // Radix moves focus on a timer, then checks the radio it lands on.
        await new Promise((r) => setTimeout(r, 30));
    });
    check(document.activeElement === radios()[2] && chosen.at(-1) === 'c', `ChoiceGroup: ArrowDown does not move the choice (${show(chosen)})`);
    await unmount();
}

// ChoiceGroup error: the group names its error, by id, and is marked invalid; without one, neither.
{
    const group = (error) => h(C.ChoiceGroup, { label: 'Posture', value: 'a', onValueChange: () => {}, error }, h(C.ChoiceCard, { value: 'a', title: 'A' }), h(C.ChoiceCard, { value: 'b', title: 'B' }));
    const { host, unmount } = await mount(group('Choose forming or bounded test.'));
    const g = host.querySelector('[role="radiogroup"]');
    const said = (g.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    check(said === 'Choose forming or bounded test.' && g.getAttribute('aria-invalid') === 'true', `ChoiceGroup: the group reads ${show(said)}, invalid ${g.getAttribute('aria-invalid')}`);
    await unmount();
    const ok = await mount(group(undefined));
    const g2 = ok.host.querySelector('[role="radiogroup"]');
    check(!g2.hasAttribute('aria-describedby') && !g2.hasAttribute('aria-invalid') && !ok.host.querySelector('[role="alert"]'), 'ChoiceGroup: a group with no error is described or marked invalid');
    await ok.unmount();
}

// Avatar: a picture that fails to load gives way to the initials.
{
    const { host, unmount } = await mount(h(C.Avatar, { seed: 'bc1q', name: 'Hal Finney', src: 'https://invalid.example/hal.png' }));
    check(host.querySelector('img'), 'Avatar: the picture is not tried first');
    await act(async () => host.querySelector('img').dispatchEvent(new window.Event('error')));
    check(!host.querySelector('img') && host.textContent === 'HF', `Avatar: a failed picture does not fall back to the initials (${host.innerHTML.slice(0, 60)})`);
    await unmount();
}

// ListRow: the row is the button; its actions are not part of it.
{
    let opened = 0;
    let acted = 0;
    const { host, unmount } = await mount(
        h('ul', null, h(C.ListRow, { title: 'Ada', onSelect: () => opened++, actions: h('button', { type: 'button', 'data-act': '', onClick: () => acted++ }, 'More') }))
    );
    await act(async () => host.querySelector('li button:not([data-act])').click());
    await act(async () => host.querySelector('[data-act]').click());
    check(opened === 1 && acted === 1, `ListRow: a press on the row or its actions reached the wrong one (row ${opened}, actions ${acted})`);
    await unmount();
}

// CopyButton: a refused clipboard is said, and handed to the page.
{
    const write = navigator.clipboard.writeText;
    navigator.clipboard.writeText = async () => {
        throw new window.DOMException('Write permission denied.', 'NotAllowedError');
    };
    const errors = [];
    const { host, unmount } = await mount(h(C.CopyButton, { value: 'x', onError: (e) => errors.push(e?.name) }));
    await act(async () => host.querySelector('button').click());
    navigator.clipboard.writeText = write;
    await act(() => new Promise((r) => setTimeout(r, 150)));
    const said = document.getElementById('oca-announcer')?.textContent;
    check(errors.join() === 'NotAllowedError' && said === 'Could not copy', `CopyButton: a refused copy is not reported (${errors.join()}, said ${show(said)})`);
    await unmount();
}

// CopyButton: every button speaks through the page's one polite region, there before the first press; the same words twice are said twice.
{
    const { host, unmount } = await mount(h('div', null, ...['a', 'b', 'c'].map((v) => h(C.CopyButton, { key: v, value: v, label: `Copy ${v}` }))));
    const regions = [...document.querySelectorAll('[aria-live]')];
    const region = document.getElementById('oca-announcer');
    check(regions.length === 1 && region && regions[0] === region && region.getAttribute('aria-live') === 'polite' && !host.contains(region), `CopyButton: ${regions.length} live regions for three buttons, not the page's one (${show(regions.map((r) => r.id || r.outerHTML.slice(0, 40)))})`);
    const press = async (i) => {
        await act(async () => host.querySelectorAll('button')[i].click());
        const now = region?.textContent;
        await act(() => new Promise((r) => setTimeout(r, 150)));
        return [now, region?.textContent];
    };
    const first = await press(0);
    const again = await press(1);
    check(first[1] === 'Copied' && again[0] === '' && again[1] === 'Copied', `CopyButton: the region read ${show(first)} then ${show(again)}, not "Copied" twice with a gap between`);
    await unmount();
    check(document.querySelectorAll('[aria-live]').length === 1, 'CopyButton: the region went with a button, or another was added');
}

// A dialog's and a sheet's dimmed layer take a class: a page with its own layers can set its z-index.
{
    for (const [Root, Content] of [
        [P.Dialog, P.DialogContent],
        [P.Sheet, P.SheetContent],
    ]) {
        const { unmount } = await mount(h(Root, { open: true }, h(Content, { overlayClassName: 'z-[60]', 'aria-describedby': undefined }, h(P.DialogTitle, null, 'Layers'))));
        const overlay = [...document.querySelectorAll('[data-state="open"]')].find((el) => el.getAttribute('role') !== 'dialog' && /fixed/.test(el.className));
        check(overlay?.className.includes('z-[60]'), `${Content.displayName ?? 'Content'}: overlayClassName did not reach the overlay`);
        await unmount();
    }
}

// SiteFooter: two links to one address are two links, not a clash React drops.
{
    const said = [];
    const error = console.error;
    console.error = (...a) => said.push(a.join(' '));
    const twice = [{ heading: 'Use it', links: [{ href: '/signin', label: 'Sign in' }, { href: '/signin', label: 'Get an account' }] }];
    const { host, unmount } = await mount(h(Ch.SiteFooter, { columns: twice, legal: [{ href: '/terms', label: 'Terms' }, { href: '/terms', label: 'Terms of use' }] }));
    console.error = error;
    check(!said.some((m) => /same key/.test(m)), `SiteFooter: links keyed by address clash (${said.find((m) => /same key/.test(m))?.slice(0, 80)})`);
    // The phone's folded groups and the desk's columns each hold both.
    check(host.querySelectorAll('details a[href="/signin"]').length === 2 && host.querySelectorAll('a[href="/signin"]').length === 4 && host.querySelectorAll('a[href="/terms"]').length === 2, 'SiteFooter: a link to a shared address went missing');
    await unmount();
}

// FilterChips: a press on a disabled chip chooses nothing.
{
    const chosen = [];
    const { host, unmount } = await mount(
        h(C.FilterChips, { label: 'State', value: 'all', onChange: (v) => chosen.push(v), options: [{ value: 'all', label: 'All' }, { value: 'held', label: 'Held', disabled: true }, { value: 'kept', label: 'Kept' }] })
    );
    const [, held, kept] = host.querySelectorAll('button');
    await act(async () => held.click());
    await act(async () => kept.click());
    check(chosen.join() === 'kept', `FilterChips: a disabled chip was chosen (${show(chosen)})`);
    await unmount();
}

// CopyButton showLabel: the words on the button, then "Copied", the exact text on the clipboard.
{
    const { host, unmount } = await mount(h(C.CopyButton, { value: '{"v":1}', label: 'Copy signed JSON', showLabel: true }));
    const b = host.querySelector('button');
    const before = b.textContent;
    copied.length = 0;
    await act(async () => b.click());
    check(before.includes('Copy signed JSON') && b.textContent.includes('Copied') && copied[0] === '{"v":1}', `CopyButton showLabel: read ${show(before)} then ${show(b.textContent)}, copied ${show(copied[0])}`);
    await unmount();
}

// hotkeyBlocked: a page shortcut stays out of fields, open layers and other modifiers; a mod shortcut does not.
{
    const host = document.createElement('div');
    host.innerHTML =
        '<button data-k="plain">x</button><input data-k="text"><input type="checkbox" data-k="box"><textarea data-k="area"></textarea>' +
        '<div role="textbox" tabindex="0" data-k="role"></div><div role="menu"><button data-k="menu">m</button></div>' +
        '<div role="dialog"><button data-k="dialog">d</button></div><div data-radix-popper-content-wrapper=""><button data-k="popper">p</button></div>' +
        '<button data-k="handled">h</button>';
    document.body.append(host);
    host.querySelector('[data-k="handled"]').addEventListener('keydown', (e) => e.preventDefault());
    const blocked = (k, init = {}, opts = {}) => {
        let out;
        const read = (e) => (out = P.hotkeyBlocked(e, opts));
        window.addEventListener('keydown', read);
        const el = k === 'body' ? document.body : host.querySelector(`[data-k="${k}"]`);
        el.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true, ...init }));
        window.removeEventListener('keydown', read);
        return out;
    };
    const cases = [
        ['a plain button', 'plain', {}, {}, false],
        ['a text field', 'text', {}, {}, true],
        ['a checkbox', 'box', {}, {}, false],
        ['a textarea', 'area', {}, {}, true],
        ['a role=textbox', 'role', {}, {}, true],
        ['an open menu', 'menu', {}, {}, true],
        ['an open dialog', 'dialog', {}, {}, true],
        ['a popover', 'popper', {}, {}, true],
        ['a handled key', 'handled', {}, {}, true],
        ['composing', 'plain', { isComposing: true }, {}, true],
        ['Ctrl held', 'plain', { ctrlKey: true }, {}, true],
        ['Shift held ("?")', 'plain', { shiftKey: true }, {}, false],
        ['⌘K in a field', 'text', { metaKey: true }, { mod: true }, false],
        ['⌘K in a dialog', 'dialog', { ctrlKey: true }, { mod: true }, false],
        ['a mod shortcut without ⌘ or Ctrl', 'plain', {}, { mod: true }, true],
        ['a mod shortcut with Alt', 'plain', { ctrlKey: true, altKey: true }, { mod: true }, true],
        ['the page, nothing open', 'body', {}, {}, false],
    ];
    for (const [what, k, init, opts, want] of cases) check(blocked(k, init, opts) === want, `hotkeyBlocked: ${what} gives ${!want}`);
    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    check(blocked('body') === true, 'hotkeyBlocked: focus on the page under an open modal still runs the shortcut');
    modal.remove();
    host.remove();
}

// useHotkey: runs on its key from the page, prevents the default, not from a menu; SearchDialog's "/" waits for an open menu.
{
    let ran = 0;
    function Keys() {
        P.useHotkey('/', () => ran++);
        return h('div', null, h('button', { 'data-k': 'page' }, 'page'), h('div', { role: 'menu' }, h('button', { 'data-k': 'item' }, 'item')));
    }
    const { host, unmount } = await mount(h(Keys));
    const press = (k) => {
        const e = new window.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true });
        host.querySelector(`[data-k="${k}"]`).dispatchEvent(e);
        return e.defaultPrevented;
    };
    const prevented = press('page');
    press('item');
    check(ran === 1 && prevented, `useHotkey: "/" ran ${ran} time(s) (want once, from the page only), default prevented ${prevented}`);
    await unmount();

    const search = await mount(h('div', null, h(C.SearchDialog, { onQuery: () => [] }), h('div', { role: 'menu' }, h('button', { 'data-k': 'item' }, 'item')), h('button', { 'data-k': 'page' }, 'page')));
    const open = () => Boolean(document.querySelector('[role="dialog"] input'));
    await act(async () => search.host.querySelector('[data-k="item"]').dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })));
    const overMenu = open();
    await act(async () => search.host.querySelector('[data-k="page"]').dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })));
    check(!overMenu && open(), `SearchDialog: "/" opened search over an open menu (${overMenu}), or not from the page (${open()})`);
    await search.unmount();
}

// useRefusals: a refused submit says so on its fields, marks them, puts the cursor on the first; typing clears it.
{
    function Form() {
        const { errors, control, refuse } = P.useRefusals();
        return h(
            'form',
            { onSubmit: (e) => (e.preventDefault(), refuse({ name: 'Add a name.', domain: 'Add the domain.', note: false })) },
            h(P.Field, { label: 'Name', error: errors.name }, h(P.Input, { 'data-k': 'name', ...control('name') })),
            h(P.Field, { label: 'Domain', error: errors.domain }, h(P.Input, { 'data-k': 'domain', ...control('domain') })),
            h('button', { type: 'submit' }, 'Next')
        );
    }
    const f = await mount(h(Form));
    const field = (k) => f.host.querySelector(`[data-k="${k}"]`);
    const said = (el) => (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    await act(async () => f.host.querySelector('form').requestSubmit());
    check(field('name').getAttribute('aria-invalid') === 'true' && said(field('name')).includes('Add a name.') && said(field('domain')).includes('Add the domain.'), `useRefusals: the fields read ${show(said(field('name')))} and ${show(said(field('domain')))}`);
    check(document.activeElement === field('name'), `useRefusals: the cursor is on ${show(document.activeElement?.dataset?.k)}, not the first refused field`);
    await act(async () => field('name').dispatchEvent(new window.Event('input', { bubbles: true })));
    check(field('name').getAttribute('aria-invalid') === null && field('domain').getAttribute('aria-invalid') === 'true', 'useRefusals: typing in a field clears its message, and only its message');
    await f.unmount();
}

// LoadError: the failure as a danger notice; Try again calls back, and with no callback there is no button.
{
    let tries = 0;
    const l = await mount(h(C.LoadError, { title: 'Webhooks did not load.', onRetry: () => tries++ }, 'The server could not read them.'));
    const note = l.host.querySelector('[role="alert"]');
    check(note?.textContent.includes('Webhooks did not load.') && note?.textContent.includes('The server could not read them.'), `LoadError: the notice reads ${show(note?.textContent)}`);
    const retry = [...l.host.querySelectorAll('button')].find((b) => b.textContent === 'Try again');
    await act(async () => retry?.click());
    check(tries === 1, `LoadError: Try again called back ${tries} times`);
    await l.unmount();
    const bare = await mount(h(C.LoadError, null, 'Trying again in a minute.'));
    check(bare.host.querySelectorAll('button').length === 0 && bare.host.textContent.includes('This did not load.'), 'LoadError: with no callback, no button and the default title');
    check(bare.host.firstElementChild?.getAttribute('role') === 'alert', 'LoadError: with no rows the notice is no longer the outermost element');
    await bare.unmount();
    // rows keeps the LoadingBlock's height around the notice; check-layout measures it in Chrome.
    const held = await mount(h(C.LoadError, { rows: 3 }, 'Trying again in a minute.'));
    const box = held.host.firstElementChild;
    check(box?.getAttribute('role') !== 'alert' && box?.firstElementChild?.getAttribute('role') === 'alert' && box.getAttribute('style')?.includes('min-height'), `LoadError rows: the notice is not held in a box with a min-height (${show(box?.outerHTML.slice(0, 80))})`);
    await held.unmount();
}

// LoadingBlock: past its deadline the rows become a notice that blames neither side, and Try again calls back.
{
    let tries = 0;
    const l = await mount(h(C.LoadingBlock, { timeoutMs: 10, onRetry: () => tries++ }));
    check(l.host.querySelector('[role="status"]') !== null, 'LoadingBlock: before its deadline there are no loading rows');
    await act(async () => new Promise((r) => setTimeout(r, 40)));
    const text = l.host.textContent;
    check(text.includes('This is taking longer than it should.') && text.includes('The server or the connection is slow. Try again in a moment.'), `LoadingBlock: past its deadline the notice reads ${show(text)}`);
    check(!text.includes('Check your connection'), 'LoadingBlock: a slow read is put on the reader\'s connection alone');
    const retry = [...l.host.querySelectorAll('button')].find((b) => b.textContent === 'Try again');
    await act(async () => retry?.click());
    check(tries === 1, `LoadingBlock: Try again called back ${tries} times`);
    await l.unmount();
}

// SessionAccount: a sign-out the auth host refuses keeps the account and says so; one it does ends the session quietly.
{
    const account = {
        id: 'acc-a',
        did_oc: 'did:oc:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        display_name: 'Alice',
        primary_btc: null,
        has_email: false,
        display_identity: { kind: 'did', value: 'did:oc:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    };
    const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));
    for (const logout of [503, 200]) {
        const realFetch = globalThis.fetch;
        globalThis.fetch = window.fetch = async (url) => {
            const u = String(url);
            if (u.includes('/api/auth/logout')) return new Response(JSON.stringify({ ok: logout === 200 }), { status: logout });
            if (u.endsWith('/api/auth/me')) return new Response(JSON.stringify({ account, roster: [] }), { status: 200 });
            return new Response('{}', { status: 404 });
        };
        const { host, unmount } = await mount(h(OcSessionProvider, null, h(SessionAccount, null)));
        let trigger = null;
        for (let i = 0; i < 50 && !trigger; i++) {
            await settle();
            trigger = host.querySelector('[aria-label="Alice, account menu"]');
        }
        check(trigger, `SessionAccount (${logout}): no signed-in menu`);
        await act(async () => {
            trigger?.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, button: 0 }));
        });
        const item = [...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.includes('Sign out'));
        check(item, `SessionAccount (${logout}): the menu has no Sign out`);
        await act(async () => item?.click());
        await settle();
        const alert = host.querySelector('[role="alert"]');
        if (logout === 503) {
            check(alert?.textContent === 'Couldn’t sign out. You’re still signed in; try again.', `SessionAccount: a refused sign-out says ${show(alert?.textContent)}`);
            check(host.querySelector('[aria-label="Alice, account menu"]'), 'SessionAccount: a refused sign-out dropped the account');
            // Opening the menu again drops the notice, as design's and ui's menus do.
            await act(async () => {
                host.querySelector('[aria-label="Alice, account menu"]')?.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, button: 0 }));
            });
            await settle();
            check(!host.querySelector('[role="alert"]'), 'SessionAccount: the refusal notice stays once the menu opens again');
        } else {
            check(!alert, 'SessionAccount: a sign-out that worked says it was refused');
            check(!host.querySelector('[aria-label="Alice, account menu"]') && host.textContent.includes('Sign in'), 'SessionAccount: a sign-out that worked still shows the account');
        }
        await unmount();
        globalThis.fetch = window.fetch = realFetch;
    }
}

// SessionAccount, read from auth-client: a session shown by its email puts the email on the trigger, over a chosen
// name, and its menu holds Account settings on ochk.app, Appearance and Sign out, never "Your account".
{
    const account = {
        id: 'acc-e',
        did_oc: 'did:oc:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        display_name: 'Ana',
        primary_btc: null,
        has_email: true,
        display_identity: { kind: 'email', value: 'ana@example.com' },
    };
    const realFetch = globalThis.fetch;
    globalThis.fetch = window.fetch = async (url) =>
        String(url).endsWith('/api/auth/me') ? new Response(JSON.stringify({ account, roster: [] }), { status: 200 }) : new Response('{}', { status: 404 });
    const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));
    const { host, unmount } = await mount(h(OcSessionProvider, null, h(SessionAccount, { items: [{ label: 'Your watch', href: '/watch' }] })));
    let trigger = null;
    for (let i = 0; i < 50 && !trigger; i++) {
        await settle();
        trigger = host.querySelector('[data-oca-account="in"]');
    }
    check(trigger?.getAttribute('aria-label') === 'ana@example.com, account menu' && trigger?.textContent.includes('ana@example.com'), `SessionAccount: an email session's trigger says ${show(trigger?.getAttribute('aria-label'))}`);
    check(host.querySelectorAll('[data-oca-account]').length === 1, `SessionAccount: ${host.querySelectorAll('[data-oca-account]').length} account controls signed in`);
    await act(async () => {
        trigger?.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    });
    const items = [...document.querySelectorAll('[role="menuitem"]')].map((e) => [e.textContent.trim(), e.getAttribute('href')]);
    check(
        JSON.stringify(items) === JSON.stringify([['Your watch', '/watch'], ['Account settings', 'https://ochk.app/me/account'], ['Appearance: System', null], ['Sign out', null]]),
        `SessionAccount: the menu holds ${JSON.stringify(items)}`
    );
    check(!/your account/i.test(document.body.textContent), 'SessionAccount: "Your account" is on the page');
    await unmount();
    globalThis.fetch = window.fetch = realFetch;
}

// A test DOM without matchMedia or IntersectionObserver (vitest's jsdom, as chat, vault and
// ochk.app run): the 2.0 footer mounts, and its wordmark is shown, not left waiting to rise.
{
    const kept = { mm: window.matchMedia, io: window.IntersectionObserver, gmm: globalThis.matchMedia, gio: globalThis.IntersectionObserver };
    delete window.matchMedia;
    delete globalThis.matchMedia;
    window.IntersectionObserver = undefined;
    globalThis.IntersectionObserver = undefined;
    let threw = null;
    let host = null;
    let unmount = async () => {};
    try {
        ({ host, unmount } = await mount(h(Ch.SiteFooter, { legal: true, columns: [{ heading: 'Product', links: [{ href: '/how', label: 'How it works' }] }] })));
    } catch (e) {
        threw = e;
    }
    check(!threw, `SiteFooter: mounting with no matchMedia or IntersectionObserver threw ${threw?.message}`);
    check(Boolean(host?.querySelector('[data-oca-wordmark]')) && !host?.querySelector('[data-reveal="pending"]'), 'SiteFooter: with no observers the wordmark waits hidden to rise');
    await unmount();
    // useInView's consumers (a Diagram, a Ticker) and the docs width reader, with no
    // IntersectionObserver or ResizeObserver either: a Diagram counts as in view and draws at
    // the width it reads once, and a Ticker shows its number.
    const keptRo = { w: window.ResizeObserver, g: globalThis.ResizeObserver };
    window.ResizeObserver = undefined;
    globalThis.ResizeObserver = undefined;
    let loads = 0;
    const mermaid = { initialize() {}, render: async () => ({ svg: '<svg viewBox="0 0 120 60" width="100%"><rect width="120" height="60"/></svg>' }) };
    const load = async () => (loads++, mermaid);
    threw = null;
    host = null;
    try {
        ({ host, unmount } = await mount(h('div', null, h(C.Diagram, { chart: 'graph TD; A-->B', load, caption: 'A to B' }), h(C.Ticker, { value: 21 }))));
        await act(async () => new Promise((r) => setTimeout(r, 0)));
    } catch (e) {
        threw = e;
    }
    check(!threw, `Diagram and Ticker: mounting with no IntersectionObserver or ResizeObserver threw ${threw?.message}`);
    check(loads === 1 && Boolean(host?.querySelector('[role="img"][aria-label="A to B"] svg')), `Diagram: with no observers it never drew (${loads} loads)`);
    check(/21/.test(host?.textContent ?? ''), 'Ticker: with no IntersectionObserver its number is not shown');
    await unmount();
    window.ResizeObserver = keptRo.w;
    globalThis.ResizeObserver = keptRo.g;
    window.matchMedia = kept.mm;
    globalThis.matchMedia = kept.gmm;
    window.IntersectionObserver = kept.io;
    globalThis.IntersectionObserver = kept.gio;
}

// SignInPage (./signin): the site copies' rules, moved into the package unchanged. The return target comes from the
// address and auth-client's familyReturnTarget; ?add=1 keeps a signed-in visitor on the form; anyone else signed in is
// sent on. jsdom navigates only within the page, so the redirect is read as a hash change to a default of /signin#done.
{
    const { SignInPage } = require(join(here, '../dist/signin.js'));
    const account = {
        id: 'acc-s',
        did_oc: 'did:oc:ssssssssssssssssssssssssssssssss',
        display_name: 'Sam',
        primary_btc: null,
        has_email: false,
        display_identity: { kind: 'did', value: 'did:oc:ssssssssssssssssssssssssssssssss' },
    };
    const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));
    const realFetch = globalThis.fetch;
    const answer = (signedIn) => {
        globalThis.fetch = window.fetch = async (url) => {
            const u = String(url);
            if (u.endsWith('/api/auth/me')) return signedIn ? new Response(JSON.stringify({ account, roster: [] }), { status: 200 }) : new Response('{}', { status: 401 });
            return new Response('{}', { status: 404 });
        };
    };
    const open = async (path, props, signedIn = false) => {
        window.history.replaceState(null, '', path);
        answer(signedIn);
        const m = await mount(h(OcSessionProvider, null, h(SignInPage, props)));
        for (let i = 0; i < 10; i++) await settle();
        return m;
    };
    const backHref = (host) => host.querySelector('main header a:last-of-type')?.getAttribute('href');
    const tool = { protocol: 'lock', defaultReturnTo: '/app' };

    // 1. The return target: a same-site path or a family https address is kept; anything else falls back to the default.
    for (const [query, want] of [
        ['?return_to=%2Fverify%3Fid%3D1', '/verify?id=1'],
        ['?return_to=https%3A%2F%2Fvote.ochk.io%2Fp%2Fx', 'https://vote.ochk.io/p/x'],
        ['?return_to=%2F%5Cevil.example', '/app'],
        ['?return_to=https%3A%2F%2Fevil.example%2F', '/app'],
        ['?return_to=%2Ffirst&return_to=%2Fsecond', '/first'],
        ['', '/app'],
    ]) {
        const { host, unmount } = await open(`/signin${query}`, tool);
        check(backHref(host) === want, `SignInPage: with ${show(query)} Go back goes to ${show(backHref(host))}, not ${show(want)}`);
        await unmount();
    }

    // 2. Signed in: sent to the return target once, with the notice and not the form.
    {
        const { host, unmount } = await open('/signin', { protocol: 'lock', defaultReturnTo: '/signin#done' }, true);
        check(window.location.hash === '#done', `SignInPage: a signed-in visitor was not sent to the return target (${show(window.location.href)})`);
        check(host.textContent.includes("You're already signed in") && host.textContent.includes('Heading back to /signin#done') && !host.querySelector('[data-oc-signin-panel]'), 'SignInPage: a signed-in visitor sees the form, or not the notice');
        await unmount();
    }
    // ?add=1: a second account, so the form stays and nothing navigates.
    {
        const { host, unmount } = await open('/signin?add=1', { protocol: 'lock', defaultReturnTo: '/signin?add=1#done' }, true);
        check(window.location.hash === '' && host.querySelector('[data-oc-signin-panel]') && !host.textContent.includes("You're already signed in"), `SignInPage: with ?add=1 a signed-in visitor was sent on or lost the form (${show(window.location.href)})`);
        await unmount();
    }
    // Only a lone add=1 is add mode, as the copies' router.query.add === '1' read it: add=0 and a repeated add are not.
    for (const query of ['?add=0', '?add=1&add=2']) {
        window.history.replaceState(null, '', '/');
        const { unmount } = await open(`/signin${query}`, { protocol: 'lock', defaultReturnTo: `/signin${query}#done` }, true);
        check(window.location.hash === '#done', `SignInPage: with ${query} a signed-in visitor was kept for a second account (${show(window.location.href)})`);
        await unmount();
    }
    // A site's own notice in place of the package's.
    {
        const { host, unmount } = await open('/signin', { protocol: 'lock', defaultReturnTo: '/signin#done2', alreadySignedIn: (to) => h('p', { 'data-own': '' }, `Taking you to ${to}`) }, true);
        check(host.querySelector('[data-own]')?.textContent === 'Taking you to /signin#done2', 'SignInPage: alreadySignedIn is not drawn in place of the notice');
        await unmount();
    }

    // 3. The audience OcSignIn is given: the protocol's tool origin by default, the site's own when it passes one.
    const ocSignInProps = (host) => {
        const node = host.querySelector('[data-oc-signin-panel]');
        let f = node && node[Object.keys(node).find((k) => k.startsWith('__reactFiber$'))];
        while (f && f.type?.name !== 'OcSignIn') f = f.return;
        return f?.memoizedProps ?? null;
    };
    {
        const { host, unmount } = await open('/signin?return_to=%2Fverify', tool);
        const p = ocSignInProps(host);
        check(p?.audience === 'https://lock.ochk.io' && p.returnTo === '/verify', `SignInPage: OcSignIn is given ${show({ audience: p?.audience, returnTo: p?.returnTo })}`);
        await unmount();
    }
    {
        const { host, unmount } = await open('/signin', { product: 'cosign', home: '/', audience: 'https://cosign.ochk.io', defaultReturnTo: '/start', back: 'home', signIn: { providersFirst: true, initialPath: 'email' } });
        const p = ocSignInProps(host);
        check(p?.audience === 'https://cosign.ochk.io' && p.providersFirst === true && p.initialPath === 'email' && p.returnTo === '/start', `SignInPage: a product site's audience or OcSignIn options are not passed (${show(p && { audience: p.audience, providersFirst: p.providersFirst, initialPath: p.initialPath })})`);
        check(backHref(host) === '/' && host.querySelector('main header a:last-of-type')?.textContent === 'Back to home', 'SignInPage: back="home" is not the frame\'s Back to home');
        await unmount();
    }
    // 4. A provider sign-in goes through ochk.io, so it carries this site's own address back, not a bare path that
    // would resolve against ochk.io: a site's own copy prefixed its origin for that, and OcSignIn does it for the page.
    {
        const signedOut = globalThis.fetch;
        globalThis.fetch = window.fetch = async (url) =>
            String(url).endsWith('/api/auth/providers') ? new Response(JSON.stringify({ providers: [{ id: 'google', label: 'Google' }] }), { status: 200 }) : signedOut(url);
        for (const [query, want] of [
            ['', `${window.location.origin}/start`],
            ['?return_to=%2Fdeals%3Fid%3D7', `${window.location.origin}/deals?id=7`],
            ['?return_to=https%3A%2F%2Fvote.ochk.io%2Fp%2Fx', 'https://vote.ochk.io/p/x'],
        ]) {
            window.history.replaceState(null, '', `/signin${query}`);
            const m = await mount(h(OcSessionProvider, null, h(SignInPage, { product: 'cosign', home: '/', audience: 'https://cosign.ochk.io', defaultReturnTo: '/start', back: 'home', signIn: { providersFirst: true } })));
            for (let i = 0; i < 10; i++) await settle();
            const href = m.host.querySelector('[data-oc-signin-provider="google"]')?.getAttribute('href') ?? null;
            const back = href && new URL(href).searchParams.get('return_to');
            check(href?.startsWith('https://ochk.io/api/auth/google/start?') && back === want, `SignInPage: with ${show(query)} the Google sign-in returns to ${show(back)}, not ${show(want)} (${show(href)})`);
            await m.unmount();
        }
    }
    globalThis.fetch = window.fetch = realFetch;
    window.history.replaceState(null, '', '/');
}

// CodeTabs: each tab's value is its index, so a press must map back to the label it shows and stores.
{
    const items = [
        { label: 'First, then act', lang: 'sh', code: 'echo one' },
        { label: 'Second', lang: 'sh', code: 'echo two' },
    ];
    window.localStorage.removeItem('oca-code-tab:dom-tabs');
    const { host, unmount } = await mount(h(C.CodeTabs, { items, syncKey: 'dom-tabs' }));
    const tabs = () => [...host.querySelectorAll('[role="tab"]')];
    await act(async () => tabs()[1].dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 })));
    const chosen = tabs()[1];
    const panel = document.getElementById(chosen.getAttribute('aria-controls') ?? '');
    check(
        chosen.getAttribute('aria-selected') === 'true' && !!panel && !panel.hidden && /echo two/.test(panel.textContent ?? '') && !/echo one/.test(panel.textContent ?? ''),
        `CodeTabs: a press on the second tab does not show its panel (${show(chosen.getAttribute('aria-selected'))}, ${show(panel?.textContent?.slice(0, 40))})`
    );
    check(window.localStorage.getItem('oca-code-tab:dom-tabs') === 'Second', `CodeTabs: the press stores ${show(window.localStorage.getItem('oca-code-tab:dom-tabs'))}, not its label`);
    await unmount();
}

if (failures) {
    console.error(`\n${failures} dom failure(s)`);
    process.exit(1);
}
console.log(`✓ dom: ${checks} checks; exact copies, one signature at a time, toasts in the mode, commands, a twice-typed prompt, a countdown, full screen, a source, a choice, a footer's shared address, an avatar's fallback, a row and its actions, a refused copy, one live region for every copy, a group's error, an overlay's class, a disabled chip, a labelled copy, page shortcuts kept out of fields and layers, refusals on their fields, a failed read, a slow read, a refused sign-out, observer-free mounts`);
process.exit(0);
