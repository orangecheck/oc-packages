// The docs' own list of what shipped code reads (oc-docs src/__tests__/shipped-readers.json), held against this guide.
import { guideExcerpts, type Pick } from '../guide.js';
import { VERSION } from '../http.js';

export interface Pinned {
    readers: string[];
    page: string;
    section: string;
    picks: Pick[];
}

export const GUIDE_READER = `mcp ${VERSION} guide`;

const where = (page: string, section: string) => `${page.replace(/^\//, '')} "${section}"`;
const key = (page: string, section: string, pick: Pick) => `${where(page, section)} ${JSON.stringify(pick)}`;
const credited = (list: Pinned[]) => list.filter((e) => e.readers.includes(GUIDE_READER));

/** Picks this guide copies that the list does not hold for this release: the docs could move them unnoticed. */
export function unpinned(list: Pinned[]): string[] {
    const held = new Set(credited(list).flatMap((e) => e.picks.map((p) => key(e.page, e.section, p))));
    const ours = guideExcerpts().flatMap((e) => e.picks.map((p) => key(e.page, e.section, p)));
    return [...new Set(ours)].filter((k) => !held.has(k));
}

/** Picks the list credits to this guide that it does not copy, outside the sections it copies whole. */
export function overcredited(list: Pinned[]): string[] {
    const ours = guideExcerpts();
    const picked = new Set(ours.flatMap((e) => e.picks.map((p) => key(e.page, e.section, p))));
    const whole = new Set(ours.filter((e) => e.picks.some((p) => 'all' in p)).map((e) => where(e.page, e.section)));
    return credited(list).flatMap((e) =>
        e.picks.filter((p) => !picked.has(key(e.page, e.section, p)) && !whole.has(where(e.page, e.section))).map((p) => key(e.page, e.section, p))
    );
}
