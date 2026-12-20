import { afterEach, describe, expect, it, vi } from 'vitest';

import { signInWithOcOutcome } from '../popup';

/** The sign-in window opens centred over the page's own window, on whichever monitor that window is on. */

type Place = Partial<Record<'screenX' | 'screenY' | 'outerWidth' | 'outerHeight', number>>;

function stubWindow(place: Place) {
    const open = vi.fn((_url: string, _target: string, _features: string) => null);
    vi.stubGlobal('window', {
        location: { origin: 'https://site.example' },
        open,
        addEventListener() {},
        removeEventListener() {},
        ...place,
    });
    return open;
}

afterEach(() => vi.unstubAllGlobals());

const SIZE = 'width=480,height=720,resizable=yes,scrollbars=yes';

describe('the sign-in window', () => {
    it.each<[string, Place, string]>([
        ['the main monitor', { screenX: 0, screenY: 0, outerWidth: 1440, outerHeight: 900 }, 'left=480,top=90'],
        ['a monitor to the right', { screenX: 1920, screenY: 0, outerWidth: 1200, outerHeight: 900 }, 'left=2280,top=90'],
        [
            'a monitor to the left of and above the main one',
            { screenX: -1600, screenY: -200, outerWidth: 1600, outerHeight: 1000 },
            'left=-1040,top=-60',
        ],
        ['a window smaller than itself', { screenX: 100, screenY: 50, outerWidth: 400, outerHeight: 600 }, 'left=60,top=-10'],
    ])('opens centred over a page on %s', async (_, place, at) => {
        const open = stubWindow(place);
        expect(await signInWithOcOutcome()).toEqual({ status: 'blocked' });
        expect(open).toHaveBeenCalledTimes(1);
        expect(open.mock.calls[0]![1]).toBe('oc-signin');
        expect(open.mock.calls[0]![2]).toBe(`${SIZE},${at}`);
    });

    it('leaves its place to the browser when the page does not say where its window is', async () => {
        const unknown = stubWindow({});
        await signInWithOcOutcome();
        const zero = stubWindow({ screenX: 0, screenY: 0, outerWidth: 0, outerHeight: 0 });
        await signInWithOcOutcome();
        expect([unknown.mock.calls[0]![2], zero.mock.calls[0]![2]]).toEqual([SIZE, SIZE]);
    });

    it('reports a failed sign-in, without reading a window, where there is none', async () => {
        vi.stubGlobal('window', undefined);
        expect(await signInWithOcOutcome()).toEqual({ status: 'failed' });
    });

    it('uses the features a site passes as given', async () => {
        const open = stubWindow({ screenX: 1920, screenY: 0, outerWidth: 1200, outerHeight: 900 });
        await signInWithOcOutcome({ features: 'width=600,height=800' });
        expect(open.mock.calls[0]![2]).toBe('width=600,height=800');
    });
});
