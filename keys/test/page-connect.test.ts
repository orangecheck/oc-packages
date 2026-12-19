// The page's side of the handshake with the key page (README §11), as ochk.app has run it since the takeover:
// these are its tests, moved with the code.
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    connectFrame,
    isFrameReady,
    KEYS_PROTOCOL,
    openKeysWindow,
    readFrameMessage,
    signRequest,
    watchClosed,
    type FrameHost,
} from '../src/page';

const ADDR = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';

describe('isFrameReady', () => {
    const win = {};
    const ready = { oc_keys: 1, type: 'ready' };
    const O = 'https://keys.ochk.app';

    it('takes ready from the frame window at the frame origin, at version 1', () => {
        expect(KEYS_PROTOCOL).toBe(1);
        expect(isFrameReady({ origin: O, source: win, data: ready }, O, win)).toBe(true);
    });

    it('refuses any other origin, window, protocol or type', () => {
        expect(isFrameReady({ origin: 'https://ochk.app', source: win, data: ready }, O, win)).toBe(false);
        expect(isFrameReady({ origin: O, source: {}, data: ready }, O, win)).toBe(false);
        expect(isFrameReady({ origin: O, source: null, data: ready }, O, null)).toBe(false);
        expect(isFrameReady({ origin: O, source: win, data: { oc_keys: 2, type: 'ready' } }, O, win)).toBe(false);
        expect(isFrameReady({ origin: O, source: win, data: { oc_keys: 1, type: 'connect' } }, O, win)).toBe(false);
        expect(isFrameReady({ origin: O, source: win, data: null }, O, win)).toBe(false);
    });
});

describe('readFrameMessage', () => {
    it('keeps a resize within what a page can hold', () => {
        expect(readFrameMessage({ event: 'resize', height: 312.2 }, 'a')).toEqual({ kind: 'resize', height: 313 });
        expect(readFrameMessage({ event: 'resize', height: 1 }, 'a')).toEqual({ kind: 'resize', height: 96 });
        expect(readFrameMessage({ event: 'resize', height: 1e9 }, 'a')).toEqual({ kind: 'resize', height: 1600 });
        expect(readFrameMessage({ event: 'resize', height: NaN }, 'a')).toBeNull();
    });

    it("reads progress and the answer only for this request's id", () => {
        expect(readFrameMessage({ id: 'a', progress: 'unlock' }, 'a')).toEqual({ kind: 'progress', step: 'unlock' });
        expect(readFrameMessage({ id: 'a', ok: false, reason: 'busy' }, 'a')).toEqual({
            kind: 'answer',
            answer: { id: 'a', ok: false, reason: 'busy' },
        });
        expect(readFrameMessage({ id: 'b', progress: 'unlock' }, 'a')).toBeNull();
        expect(readFrameMessage({ id: 'b', ok: true }, 'a')).toBeNull();
        expect(readFrameMessage({ id: 'a' }, 'a')).toBeNull();
        expect(readFrameMessage([{ id: 'a', ok: true }], 'a')).toBeNull();
        expect(readFrameMessage(null, 'a')).toBeNull();
    });
});

describe('openKeysWindow', () => {
    it('opens the key page top-level by one name, keeping the opener, and says when it was blocked', () => {
        const calls: string[][] = [];
        const win = {} as Window;
        const w = { open: (...a: string[]) => (calls.push(a), win) };
        expect(openKeysWindow(w, 'https://oc-keys-test.vercel.app')).toBe(win);
        expect(calls).toEqual([['https://oc-keys-test.vercel.app/', 'oc-keys', 'popup,width=480,height=680']]);
        expect(calls[0]![2]).not.toMatch(/noopener|noreferrer/);
        expect(openKeysWindow({ open: () => null }, 'https://keys.ochk.app')).toBeNull();
    });

    it('centres the window over the opener, on whichever monitor it is on', () => {
        const features: string[] = [];
        const open = (_url: string, _target: string, f: string) => (features.push(f), null);
        const origin = 'https://keys.ochk.app';
        openKeysWindow({ open, screenX: 1920, screenY: 0, outerWidth: 1200, outerHeight: 900 }, origin);
        openKeysWindow({ open, screenX: -1600, screenY: -200, outerWidth: 1600, outerHeight: 1000 }, origin);
        openKeysWindow({ open, screenX: 0, screenY: 0, outerWidth: 0, outerHeight: 0 }, origin);
        expect(features).toEqual([
            'popup,width=480,height=680,left=2280,top=110',
            'popup,width=480,height=680,left=-1040,top=-40',
            'popup,width=480,height=680',
        ]);
    });
});

describe('watchClosed', () => {
    afterEach(() => vi.useRealTimers());

    it('calls once, after the window has closed, and never after its stop', () => {
        vi.useFakeTimers();
        const win = { closed: false };
        let calls = 0;
        watchClosed(win, () => calls++, 500);
        vi.advanceTimersByTime(2000);
        expect(calls).toBe(0);
        win.closed = true;
        vi.advanceTimersByTime(499);
        expect(calls).toBe(0);
        vi.advanceTimersByTime(1);
        expect(calls).toBe(1);
        vi.advanceTimersByTime(5000);
        expect(calls).toBe(1);

        const other = { closed: false };
        let late = 0;
        const stop = watchClosed(other, () => late++, 500);
        stop();
        other.closed = true;
        vi.advanceTimersByTime(5000);
        expect(late).toBe(0);
    });
});

/** A window that can be sent message events by hand. */
function fakeHost(): FrameHost & { send: (e: Partial<MessageEvent>) => void; listeners: number } {
    const fs = new Set<(e: MessageEvent) => void>();
    return {
        addEventListener: (_t, f) => void fs.add(f),
        removeEventListener: (_t, f) => void fs.delete(f),
        send: (e) => {
            for (const f of [...fs]) f(e as MessageEvent);
        },
        get listeners() {
            return fs.size;
        },
    };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('connectFrame', () => {
    const O = 'https://keys.ochk.app';
    const request = { op: 'takeover', ticket: 'TICKET-0123456789', expect: { did_oc: 'd', address: ADDR } };

    function setup(req: FrameRunRequest = request) {
        const host = fakeHost();
        const posted: Array<{ message: unknown; origin: string; transfer: Transferable[] }> = [];
        const frameWin = {
            postMessage: (message: unknown, origin: string, transfer: Transferable[]) =>
                posted.push({ message, origin, transfer }),
        };
        const got = { steps: [] as string[], answers: [] as unknown[], heights: [] as number[] };
        const link = connectFrame({
            host,
            frame: () => frameWin,
            origin: O,
            request: req,
            theme: () => 'dark',
            id: 'req-1',
            on: {
                resize: (h) => got.heights.push(h),
                step: (s) => got.steps.push(s),
                answer: (a) => got.answers.push(a),
            },
        });
        /** The key page's side of the port, once connected; what it receives. */
        const frameSide = () => {
            const port = posted[0]!.transfer[0] as MessagePort;
            const inbox: unknown[] = [];
            port.onmessage = (m) => inbox.push(m.data);
            return { port, inbox };
        };
        return { host, frameWin, posted, got, stop: link.stop, link, frameSide };
    }
    type FrameRunRequest = Readonly<Record<string, unknown>> & { op: string };

    it('connects only on ready from the frame window at the frame origin', async () => {
        const { host, frameWin, posted, stop } = setup();
        const ready = { oc_keys: 1, type: 'ready' };
        host.send({ origin: 'https://ochk.app', source: frameWin as never, data: ready });
        host.send({ origin: O, source: {} as never, data: ready });
        host.send({ origin: O, source: frameWin as never, data: { oc_keys: 1, type: 'hello' } });
        expect(posted).toHaveLength(0);
        host.send({ origin: O, source: frameWin as never, data: ready });
        expect(posted).toHaveLength(1);
        expect(posted[0]!.message).toEqual({ oc_keys: 1, type: 'connect', theme: 'dark' });
        expect(posted[0]!.origin).toBe(O);
        expect(posted[0]!.transfer).toHaveLength(1);
        // A second ready never makes a second channel.
        host.send({ origin: O, source: frameWin as never, data: ready });
        expect(posted).toHaveLength(1);
        stop();
    });

    it('sends the request over the port with its id, and routes progress and one answer back', async () => {
        const { host, frameWin, got, stop, frameSide } = setup();
        host.send({ origin: O, source: frameWin as never, data: { oc_keys: 1, type: 'ready' } });
        const { port, inbox } = frameSide();
        await tick();
        expect(inbox).toEqual([{ ...request, id: 'req-1' }]);
        port.postMessage({ id: 'other', progress: 'unlock' });
        port.postMessage({ id: 'req-1', progress: 'make_passkey' });
        port.postMessage({ id: 'req-1', ok: true, address: ADDR });
        port.postMessage({ id: 'req-1', ok: false, reason: 'late' });
        port.postMessage({ event: 'resize', height: 400 });
        await tick();
        expect(got.steps).toEqual(['make_passkey']);
        expect(got.answers).toEqual([{ id: 'req-1', ok: true, address: ADDR }]);
        expect(got.heights).toEqual([400]);
        stop();
        await tick();
        // Answered: stopping cancels nothing.
        expect(inbox).toEqual([{ ...request, id: 'req-1' }]);
        port.close();
    });

    it('carries a sign request as signRequest built it, under the run id', async () => {
        const built = signRequest('req-1', {
            ticket: 'TICKET-0123456789',
            expect: { did_oc: 'did:oc:0123456789abcdef0123456789abcdef', address: ADDR },
            purpose: 'device_bind',
            text: 'oc-lock:device-bind:v3\n',
        });
        const { id: _id, ...request } = built;
        const { host, frameWin, stop, frameSide } = setup(request);
        host.send({ origin: O, source: frameWin as never, data: { oc_keys: 1, type: 'ready' } });
        const { port, inbox } = frameSide();
        await tick();
        expect(inbox).toEqual([built]);
        stop();
        port.close();
    });

    it("sends the run's id even when the request carries one of its own", async () => {
        const { host, frameWin, got, stop, frameSide } = setup({ ...request, id: 'other-id' });
        host.send({ origin: O, source: frameWin as never, data: { oc_keys: 1, type: 'ready' } });
        const { port, inbox } = frameSide();
        await tick();
        expect(inbox).toEqual([{ ...request, id: 'req-1' }]);
        port.postMessage({ id: 'other-id', ok: true, address: ADDR });
        port.postMessage({ id: 'req-1', ok: false, reason: 'busy' });
        await tick();
        expect(got.answers).toEqual([{ id: 'req-1', ok: false, reason: 'busy' }]);
        stop();
        port.close();
    });

    it('cancels an unanswered request when stopped, and stops listening', async () => {
        const { host, frameWin, stop, frameSide } = setup();
        host.send({ origin: O, source: frameWin as never, data: { oc_keys: 1, type: 'ready' } });
        const { port, inbox } = frameSide();
        stop();
        await tick();
        expect(inbox).toEqual([{ ...request, id: 'req-1' }, { id: 'req-1', op: 'cancel' }]);
        expect(host.listeners).toBe(0);
        port.close();
    });

    it('stopped before ready, connects to nothing', () => {
        const { host, frameWin, posted, stop } = setup();
        stop();
        host.send({ origin: O, source: frameWin as never, data: { oc_keys: 1, type: 'ready' } });
        expect(posted).toHaveLength(0);
    });

    it("cancel keeps the port open and routes the key page's own answer, once", async () => {
        const { host, frameWin, got, stop, link, frameSide } = setup();
        host.send({ origin: O, source: frameWin as never, data: { oc_keys: 1, type: 'ready' } });
        const { port, inbox } = frameSide();
        link.cancel(5_000);
        link.cancel(5_000);
        await tick();
        expect(inbox).toEqual([{ ...request, id: 'req-1' }, { id: 'req-1', op: 'cancel' }]);
        expect(host.listeners).toBe(0);
        expect(got.answers).toEqual([]);
        // A cancel that reached the key page after finish was sent: its answer stands.
        port.postMessage({ id: 'req-1', ok: false, reason: 'finish_unknown' });
        await tick();
        expect(got.answers).toEqual([{ id: 'req-1', ok: false, reason: 'finish_unknown' }]);
        stop();
        await tick();
        expect(inbox).toHaveLength(2);
        port.close();
    });

    it('cancel answers cancelled itself when the key page does not answer in time', async () => {
        const { host, frameWin, got, link, frameSide } = setup();
        host.send({ origin: O, source: frameWin as never, data: { oc_keys: 1, type: 'ready' } });
        const { port } = frameSide();
        link.cancel(20);
        await tick();
        expect(got.answers).toEqual([]);
        await new Promise((r) => setTimeout(r, 40));
        expect(got.answers).toEqual([{ ok: false, reason: 'cancelled' }]);
        port.postMessage({ id: 'req-1', ok: true, address: ADDR });
        await tick();
        expect(got.answers).toHaveLength(1);
        port.close();
    });

    it('stop while a cancel waits sends no second cancel and answers nothing', async () => {
        const { host, frameWin, got, stop, link, frameSide } = setup();
        host.send({ origin: O, source: frameWin as never, data: { oc_keys: 1, type: 'ready' } });
        const { port, inbox } = frameSide();
        link.cancel(20);
        stop();
        await new Promise((r) => setTimeout(r, 40));
        expect(inbox).toEqual([{ ...request, id: 'req-1' }, { id: 'req-1', op: 'cancel' }]);
        expect(got.answers).toEqual([]);
        port.close();
    });

    it('cancel before ready answers cancelled at once and connects nothing', () => {
        const { host, frameWin, posted, got, link } = setup();
        link.cancel(5_000);
        expect(got.answers).toEqual([{ ok: false, reason: 'cancelled' }]);
        host.send({ origin: O, source: frameWin as never, data: { oc_keys: 1, type: 'ready' } });
        expect(posted).toHaveLength(0);
    });
});
