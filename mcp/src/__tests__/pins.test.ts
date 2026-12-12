import { describe, expect, it } from 'vitest';

import { GUIDE_READER, overcredited, unpinned, type Pinned } from './pins.js';
import { fixture } from './replay.js';

// Copied with the page fixtures; test:live holds the guide to oc-docs main's own list.
const list = JSON.parse(fixture('docs/shipped-readers.json')) as Pinned[];

describe("the docs' list holds what this guide copies", () => {
    it(`names ${GUIDE_READER} as a reader`, () => {
        expect(list.some((e) => e.readers.includes(GUIDE_READER))).toBe(true);
    });

    it('holds every pick', () => {
        expect(unpinned(list)).toEqual([]);
    });

    it('credits the guide with nothing it does not copy', () => {
        expect(overcredited(list)).toEqual([]);
    });

    it('catches a pick on either side alone', () => {
        const held = list.map((e) => ({ ...e, picks: e.picks.filter((p) => !('text' in p && p.text === 'To sign someone out, send')) }));
        expect(unpinned(held)).toEqual(['me/quickstart "2 · add the sign-in button" {"text":"To sign someone out, send"}']);
        const extra = [...list, { readers: [GUIDE_READER], page: 'me/quickstart', section: '1 · create a project', picks: [{ text: 'not copied' }] }];
        expect(overcredited(extra)).toEqual(['me/quickstart "1 · create a project" {"text":"not copied"}']);
    });
});
