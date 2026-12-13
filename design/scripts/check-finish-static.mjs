// check-finish-static — finish-static.mjs gives design.ochk.io's built page its head and the
// share card's alt, and puts the 404 page, robots.txt and a sitemap beside it. Runs the real
// script on a folder shaped like Storybook's output, so it needs no build.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(path.join(tmpdir(), 'finish-static-'));
const read = (f) => (existsSync(path.join(out, f)) ? readFileSync(path.join(out, f), 'utf8') : '');
const fails = [];
const expect = (name, ok) => {
    if (!ok) fails.push(name);
};

try {
    writeFileSync(
        path.join(out, 'index.html'),
        [
            '<!doctype html><html><head><title>storybook - Storybook</title>',
            '<meta name="theme-color" media="(prefers-color-scheme: light)" content="#eeeae6" />',
            '<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0f0e0d" />',
            '</head><body></body></html>',
        ].join('\n')
    );
    execFileSync(process.execPath, [path.join(root, '.storybook', 'finish-static.mjs'), out], { stdio: 'pipe' });

    const html = read('index.html');
    const canonical = html.match(/<link rel="canonical" href="([^"]*)" \/>/)?.[1];
    expect('index.html names the system', html.includes('<title>orangecheck design system</title>'));
    expect('the share card says what it shows', html.includes('<meta property="og:image:alt" content="orangecheck design system" />'));
    expect('og.png sits beside the page', existsSync(path.join(out, 'og.png')));

    const robots = read('robots.txt');
    expect('robots.txt lets every crawler in', /^User-agent: \*\nAllow: \/\n/.test(robots));
    expect('robots.txt names the sitemap', robots.includes(`Sitemap: ${canonical}sitemap.xml\n`));
    const locs = [...read('sitemap.xml').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
    expect('the sitemap names the canonical page, and only it', canonical === 'https://design.ochk.io/' && JSON.stringify(locs) === JSON.stringify([canonical]));

    const notFound = read('404.html');
    expect('404.html says what every family page says', notFound.includes('This page isn’t here.') && notFound.includes('The link may be old, or the address mistyped.'));
    expect('404.html is kept out of search', notFound.includes('<meta name="robots" content="noindex" />'));
    expect('404.html links home', notFound.includes('<a href="/">'));
    // Its styles come from app-design's folder, which main.ts serves at /oca.
    const main = readFileSync(path.join(root, '.storybook', 'main.ts'), 'utf8');
    expect(
        "404.html's stylesheets are served",
        main.includes("{ from: '../../app-design/src/styles', to: '/oca' }") &&
            ['fonts.css', 'tokens.css'].every(
                (f) => notFound.includes(`href="/oca/${f}"`) && existsSync(path.join(root, '..', 'app-design', 'src', 'styles', f))
            )
    );
} finally {
    rmSync(out, { recursive: true, force: true });
}

if (fails.length) {
    console.error(`✗ check-finish-static: ${fails.join('; ')}`);
    process.exit(1);
}
console.log('✓ check-finish-static: head, share card alt, 404 page, robots.txt and sitemap');
