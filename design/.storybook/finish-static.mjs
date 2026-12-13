#!/usr/bin/env node
/*
 * design.ochk.io's served page names itself. Storybook writes
 * "<title>storybook - Storybook</title>" and no description; manager-head's
 * script renames the tab only once JavaScript runs, so a link preview or a
 * crawler saw "storybook - Storybook". This rewrites the built index.html's
 * head, copies the share card and the 404 page beside it, and writes robots.txt
 * and a sitemap naming the one canonical page. It fails the build when the
 * template moves, rather than ship the old head unnoticed. A path argument
 * finishes that folder instead (scripts/check-finish-static.mjs).
 */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] ? resolve(process.argv[2]) : join(here, '..', 'storybook-static');
const file = join(out, 'index.html');

const TITLE = 'orangecheck design system';
const DESCRIPTION =
    'The orangecheck family’s design system: tokens, parts, the family’s chrome and page blocks, as stories, in light and dark, at a phone’s width and a desk’s.';
const URL = 'https://design.ochk.io/';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

let html = readFileSync(file, 'utf8');
const title = /<title>[^<]*<\/title>/;
if (!title.test(html)) {
    console.error('✗ finish-static: no <title> in storybook-static/index.html; the template moved');
    process.exit(1);
}
const head = [
    `<title>${esc(TITLE)}</title>`,
    `<meta name="description" content="${esc(DESCRIPTION)}" />`,
    `<link rel="canonical" href="${URL}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="orangecheck" />`,
    `<meta property="og:title" content="${esc(TITLE)}" />`,
    `<meta property="og:description" content="${esc(DESCRIPTION)}" />`,
    `<meta property="og:url" content="${URL}" />`,
    `<meta property="og:image" content="${URL}og.png" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${esc(TITLE)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
].join('\n    ');
html = html.replace(title, head);
// main.ts's managerHead gives the page 2.0's theme-color pair; a page without it shows the browser's own chrome.
if ((html.match(/<meta name="theme-color" media="\(prefers-color-scheme: (light|dark)\)" content="#[0-9a-f]{6}" \/>/g) ?? []).length !== 2) {
    console.error('✗ finish-static: index.html has no light and dark theme-color from the tokens');
    process.exit(1);
}
writeFileSync(file, html);
copyFileSync(join(here, 'og.png'), join(out, 'og.png'));
// Vercel serves a static output's 404.html for any address it does not hold.
copyFileSync(join(here, '404.html'), join(out, '404.html'));
writeFileSync(join(out, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${URL}sitemap.xml\n`);
// Every story opens on this one page (?path=…), which is its canonical, so the sitemap names only it.
writeFileSync(
    join(out, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n    <url><loc>${URL}</loc></url>\n</urlset>\n`
);
console.log(`✓ finish-static: index.html names "${TITLE}", with its description, canonical, card and theme-color pair; 404.html, robots.txt and sitemap.xml beside it`);
