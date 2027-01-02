# Changelog

## [Unreleased]

## [2.24.0] — 2027-01-02

- The family menu says what ochk.app is for: "Sign in with Bitcoin, for
  everyone."
- The way in says "Sign in" on every site: `GET_AN_ACCOUNT.label` is now
  `SIGN_IN_LABEL`, so `AccountCta` and a header's `cta` read it. Signing in
  makes the account. A header given both `signIn` and that `cta` draws one.

## [2.23.0] — 2027-01-01

- `AppShell` takes `up`, the page above this one. Below lg its place strip is
  then a breadcrumb: a link to that page, 44px to a thumb, then the page's
  name. Without it the strip reads the section and the page, as before.

## [2.22.0] — 2026-12-31

- `CodeBlock` takes `label`, the name a screen reader gives its code once a
  long line makes it scroll. Only a string `caption` named it before, so a
  caption with code in it left the code named by its language.

## [2.21.1] — 2026-12-31

- `ContentsNav` shows its sticky list from its top whenever the first entry
  is the one being read, with "On this page" and anything drawn above the
  first link (a changelog's year and month) in view. Any other entry being
  read is kept in view as before.
- Titles that set their own size balance their lines, as the display
  headings do: a `PackageCard` tile's, `ReceiptCard`'s, `BentoTile`'s and
  `CardTitle`. A caller's own `text-pretty` on `CardTitle` still wins.

## [2.21.0] — 2026-12-23

- globe.ochk.io is retired, so the family menu, footer and `AppGrid` no
  longer list it, and the public goods group holds btc alone. `FamilySlug`
  keeps `'globe'`, deprecated, so a site that passes it still compiles;
  `familySite('globe')` now returns `undefined`.

## [2.20.5] — 2026-12-21

- `Toaster` and `toast` live in a module of their own. sonner used to load
  with `Spinner`, so every `Button` and `ErrorBoundary` brought it, and a page
  with no toaster (the sign-in popup) carried about 4 kB of it gzipped (20 kB
  minified). Now it loads only where a page mounts the `Toaster`. Imports are
  unchanged.

## [2.20.4] — 2026-12-19

- `CodeTabs` gives each tab its index as its value, so the shown tab's
  `aria-controls` names its panel by one id. A label with a space in it
  ("Grant, then act") made the id two words, and a screen reader found no
  panel. `syncKey` still remembers the label.

## [2.20.3] — 2026-12-17

- `StepGrid` sets four steps two by two from md and four across from xl.
  Before, three went across and the fourth sat alone under them.

## [2.20.2] — 2026-12-15

- `ListRow` with `lines="all"` keeps its title at least 10rem wide beside
  `meta`. A long meta, a full date on a phone, drops under the title instead
  of squeezing it to a word a line. On a desk nothing moves.

## [2.20.1] — 2026-12-14

- `SignInDemo` under reduced motion shows its first screen when the page was
  served and hydrated, wherever the demo sits on the page. Before, the
  screen's fade-up was held at its first frame and the window stayed blank.
  Once autoplay is over for good, nothing it held stays held.
- `SignInDemo`'s phone is drawn from lg only. Under the steps on a narrow
  screen it slept through most of the play, a dark block below the window.

## [2.20.0] — 2026-12-14

- `CodeTabs` takes `label`, the name read for its row of tabs ("Language",
  "Request"); without one the row is "Code examples". `InstallTabs` names its
  row "Package manager".
- The family registry lists cosign as showing OC Attest and OC Stamp, so
  ochk.io names both under Apps. A founder can sign the campaign and its
  updates as OC Stamps, and the verified-Bitcoiner badge is an OC Attest
  attestation.

## [2.19.0] — 2026-11-20

The brand's check is `@orangecheck/mark` 0.4.0's: the same chevron with its
sides twice as deep, on a 16×10 box, and a near-white top. Every place the
package draws it follows.

- `Mark`, `MarkOutline`, `AppIcon` and `IsoCheck` draw the new check. `Mark`'s
  height is 5/8 of its width (was half); a 30px header mark is 18.75px tall.
  `AppIcon` takes its placement and corner from `MARK_TILE`.
- The pixel logo's check (`PixelMark`, `PixelAppIcon`, the pixel lockups) is
  baked from `markPixelRuns`: 16×10 cells for a header, 24×15 for the smaller
  lockups, 32×20 for art. The hand-drawn copies of the check in
  `scripts/logo/glyphs.mjs` are gone; the wordmark stays drawn by hand.
- `art/dither-mark-*` are rebaked at 8:5 (240×150, 480×300, 960×600), and
  `DitherMark` reserves that box. `ogArt`'s dithered marks carry the new
  heights.
- `MARK_BOX` (the mark's box, from the package's viewBox) and `markHeight` (a
  mark's height at a width) are exported from the brand module, so nothing
  assumes a shape.
- `./og`: art at the lower right or centred takes its height from its rounded
  width, so rounding never bends its aspect.
- `AppShell` from lg: the sidebar's lockup row is the bar's height, with its
  hairline, so the lockup sits on the account's line and one rule runs across
  the page. It sat 10px below that line, and the rule stopped at the sidebar.
- `ErrorPage` with no `code` refuses an `undefined` or `null` `title` or
  `detail` at the type level: with no code there are no default words, so
  either drew an empty line.

## [2.18.2] — 2026-11-12

- `SignMessage`'s notice that a wallet signed while the page was busy
  ends with the hold, once what was held has been used or refused, not
  at the next press. It no longer says "Sign again": while it shows, the
  wallet row is held. check-dom covers the notice ending.

## [2.18.1] — 2026-11-12

- `SignMessage` says `error` under the way in that led to it: under the
  wallet row after a signature from `take` or a wallet press (the wallet's
  own failure, when the site passes it as `error`), under the paste field
  after a pasted signature. An error already shown stays where it was said
  until it changes, so starting a wallet does not move a paste refusal.
  A wallet's signature that comes while the page is busy, or while another
  is checked, is not used, and SignMessage says so under the wallet row
  until the next press; `busy` is read as of the last commit, since a
  wallet answers through the `take` of the render it was pressed in.
  `onSignature` may return any thenable, not only a native promise.
  check-dom covers each, and raises `busy` after a press.
- `SignMessage` does not use a signature that comes after it has left the
  page, as from a wallet prompt left open in a closed sheet; `onSignature`
  of a closed opening is never called. check-dom unmounts, then answers.

## [2.18.0] — 2026-11-11

- `SignMessage` takes one signature at a time. `onSignature` may return a
  promise; until it settles, or while `busy` is set, the paste submit
  waits and the wallet row is disabled and dimmed. While a wallet signs
  (its button is `aria-busy`), the paste submit waits too, without a
  spinner, and says why. When `wallets` is a function it is given `take`,
  and the buttons hand it their signature (`onSigned={take}`), so a
  wallet's signature waits its turn as well. A site whose `onSignature`
  returns nothing gets every signature, as before, and a rejection stays
  the site's to handle. check-dom presses twice before a render, signs
  with a wallet during a check, refuses a check, and marks a wallet
  `aria-busy`.

## [2.17.0] — 2026-11-10

- `ErrorPage` names a code only when it is given one. Without `code` it
  drew "404 · Not found" over any words, so a page that is not an error
  (ochk.io's sign-out note, a 200) said it was missing. Now a page with no
  code draws no code line and must pass its own `title` and `detail`; with
  a code, the words still default to that code's. Every family caller
  already passes a code or both words. check-render reads the code line
  for 404, 403 and 503 and its absence without a code; a type test refuses
  an `ErrorPage` with neither a code nor both words.

## [2.16.0] — 2026-11-09

- A `DataTable` column takes `valign: 'top'`, for a cell that grows: an
  actions cell whose refused write is said under its buttons. Every cell
  sat in the middle of its row, so words under a button lifted the button
  by half their height (3px on ochk.app's treasury Settle). A top-aligned
  cell keeps its buttons where they were; the rest of the row stays in the
  middle. check-render reads the class on each cell, and check-layout grows
  words under a button in each kind of cell and measures that it does not
  move in a top one and does in a middle one.

## [2.15.1] — 2026-11-09

- A field's placeholder is drawn in the muted text token, 4.5:1 on every
  field ground in both themes. Tailwind's preflight drew it at half the
  field's own colour: 3.39:1 on the light card, where a field styled
  inline (the sign-in's) shows it. A placeholder colour utility still wins,
  so `Input` and `Textarea` keep theirs. check-focus measures each field's
  placeholder on its ground in Chrome.

## [2.15.0] — 2026-11-08

The scroll-margin rule ships once.

- `scrollMargins` from `./vitest` reads a site's source directory and names
  each scroll-margin in it: a utility on any side, a stylesheet property, or
  an inline style, in code, stylesheets and pages (md, mdx, html). The
  theme's scroll-padding already keeps a linked section clear of the sticky
  bar, so a margin lands it that much lower. It returns how many files it
  read, how many of them are stylesheets, and each margin as `src/file:
  match`, with no line, so a site that allows one under a second sticky band
  keeps it through edits above it. Eight sites held a copy of this rule as a
  test; a site now calls it and expects the list empty. check-margins plants
  each form, a margin a stylesheet sets alone, and the files it must not read,
  and compiles every path the package ships as a site's Tailwind reads it, to
  no scroll-margin rule.

## [2.14.2] — 2026-11-08

- A `standalone` `TextLink` keeps its 44px target when it wraps. It was
  inline, and an absolute `::before` on an inline that breaks across
  lines takes the box from the first line's start to the last line's
  end, so the target shrank to a strip per line: 161x18 at 390. It is now
  one box (`inline-block`, its vertical padding dropped so the line keeps
  its height): it moves to the next line whole rather than break after a
  "·", and a link longer than its line is one target across every line.
  As a flex item it is now its text's height; `Closing` gives its links
  the padding back, since that padding spaces its stacked actions.
  check-layout wraps one in a 12rem line at 390 and 1440 and finds no
  point in its box that misses it.
- `StackCards` brings a card up over the stack while the keyboard's focus
  is in it, upright and opaque, and puts it back when focus leaves.
  The next card used to lie over a link the keyboard had reached, and the
  covered card had faded to nothing, so neither the link nor its ring
  showed (ochk.app's home at 390, WCAG 2.4.11). Each card's place in the
  stack is now `--oca-stack-z` in the stylesheet rather than an inline
  `z-index`. check-focus Tabs into a covered card's link at 390 and 1440
  and finds the link, its corners and its ring on top.
- A `Select`'s open list has its trigger's name. Radix names the trigger
  and leaves the `listbox` it opens unnamed, so a screen reader announced
  an unnamed list (ochk.app's filters and form selects). `SelectContent`
  now takes the trigger's `aria-labelledby` or `aria-label`, or else the
  labels that point at it. A `Field`'s label carries an id (`<id>-label`),
  so the list's name matches the trigger's, "Optional" included. An
  `aria-label` or `aria-labelledby` given to `SelectContent` still wins.
  check-focus opens a select named each way and compares the names Chrome
  computes for the list and for its trigger.

## [2.14.1] — 2026-11-08

- Under reduced motion a transition takes no time at all: 0s, where it was
  0.01ms. With `transition-property` at its default, `all`, any change to
  a property on a drawn element ran that 0.01ms transition and showed the
  old value for a frame, so a list whose gap grew as it loaded drew it at
  the old gap, then the new one, and moved the list under it 28px, then
  56px (ochk.app's Activity at 390). check-layout sets a row gap from 12px
  to 40px and reads 40px in the same frame, with and without reduced
  motion.

## [2.14.0] — 2026-11-08

- `CodeBlock`'s caption wraps onto a second line where it does not fit,
  rather than being cut with an ellipsis; where it fits, its row is 44px
  as before. `wrap` takes `'words'`: a long line breaks only between
  words, and its continuation hangs two characters in, for settings or
  sentences in a panel. `wrap` alone still breaks anywhere, for a message
  to sign or an id. ochk.app's quickstart cut both at 390, its captions
  and its settings lines. check-layout draws those lines in a 290px and a
  720px panel at 390 and 1440.
- `StatGrid` lines its values up row by row. Each `StatCard` in a grid is a
  subgrid, but it was also the size container for its figure, and a
  container's layout containment turns its subgrid off: values in one row
  sat up to 29px apart where a label or a hint wrapped. The container is
  now the figure's own box. check-layout measures a row at 390 and 1440.
- `CostDemo`'s day tick for a zero stop reads "0d"; it read "0y".
- `ReceiptCard`'s footer wraps with `text-pretty`, so it never ends on one
  word. check-blocks resizes one from 280 to 640px, and checks the zero tick.

## [2.13.1] — 2026-11-08

- `SplitBar`'s card share reads on the orange band. The band makes the card
  surface orange, so the share and its legend square were orange on orange
  (1:1, and 1.4:1 for the square's ring). Both now draw a ring in the text
  colour: ink on the band, 6.6:1. check-focus measures each segment and
  square against the band at 3:1, in light and dark.

## [2.13.0] — 2026-11-08

- `--oca-site-bar-h` is the site's sticky bar, its hairline in it:
  3.5rem + 1px, 4.25rem + 1px from 900px, where the bar grows. The bar is
  that tall, and the page's scroll-padding reads it, as do the docs' section
  bar and sidebars, `ToolShell` and `Contents`. A page's own element that
  sticks under the bar sets its top from it. The padding stepped up at md
  for a bar that grows at 900px, so from 768 to 899 a linked section
  landed 28px under the bar. Now a section lands 1rem under the site's bar,
  and under the docs' bars, at every width; at 390 that is 16px, where it
  was 20. check-focus measures it at 390, 768, 1024 and 1440.

## [2.12.1] — 2026-11-08

- `LoadingBlock`'s notice past its deadline says "The server or the
  connection is slow. Try again in a moment." under its title, in place
  of "Check your connection, then try again.", which put a slow server on
  the reader's connection. `OFFLINE_TEXT` keeps that sentence for a
  request that got no answer. check-dom holds the notice and its retry.

## [2.12.0] — 2026-11-08

- `AppShell`'s desk sidebar holds the section switcher's room while the
  root carries `data-oca-switch`: an app that keeps the account's
  sections from its last visit sets it in a head script before the body
  paints, and takes it off once its sections are known. The page rows
  then stand where the switcher will put them, rather than moving down
  when it arrives after first paint. With no mark the room takes no
  space. check-layout holds it.

## [2.11.0] — 2026-11-08

- `Closing` takes `links`, the band's other ways on after its one button:
  `{ href, label, external? }[]`, drawn as text links in the actions row.
  Each is as wide as its words where a phone stacks the actions, so a
  press beside the words does not follow it, stands 24px after the button
  from 640, and is a 44px target to a thumb. A site that put a
  `TextLink` in `actions` with its own `self-start sm:self-center` class
  moves it to `links` and drops the class. check-layout holds the shape
  at 320, 390, 640 and 1440; the story is "Closing, a button and links".

## [2.10.1] — 2026-11-08

- `AppShell`'s JSDoc says how script reads `--oca-app-bar-h`: its value is
  a CSS length (4.5rem, or a calc), so the number in pixels comes from a
  probe's computed height, never from parseFloat.
- A link to a section brings it up where the page's scroll-padding
  leaves it: 20px under the site's bar on a phone and 16px on a desk,
  20px under the docs' bars, 12px under an app's bar. Twelve blocks set
  a scroll-margin of 6 or 7rem on top of that padding (`SectionHeading`,
  `FactBlock`, `SectionTitle`, `FormSection`, `LegalDocument`'s
  headings, `Prose`'s h2, `AccordionItem`, the docs' `Step`, `ApiTable`'s
  rows, `DocsHeading` and the MDX h5 and h6), so each landed 96 or 112px
  lower. They set none now. A site's own scroll-margin on one of them
  adds to the padding the same way: keep one only under a second sticky
  band the padding does not cover, at that band's height. check-focus
  holds it.

## [2.10.0] — 2026-11-07

- `SearchButton` carries `data-ui="search-button"`, so a test or a census
  can find the header's way into search, as the dialog's input carries
  `data-ui="search"`. check-render holds it.
- `AppShell`'s bar from lg sticks as the phone's bar does, with the same
  0.9 ground, blur and hairline under it, so the account and the alerts
  stay in reach on a long page. The page keeps the phone's room under it
  (24px, was 8; a banner 16px, was 0), so a link at the top of a page is
  a whole 44px target to a thumb, clear of the bar. A control the
  keyboard reaches scrolls into view below it (scroll-padding-top).
  Below lg, the place strip under the phone's bar now counts too, so a
  focused control is no longer left under the strip.
- `AppShell` publishes its bar's height as `--oca-app-bar-h` on the root:
  57px below lg (93 with the place strip) and 72 from lg. A page's own
  sticky element sets its top from it, so it stands under the bar:
  `top: calc(var(--oca-app-bar-h, 0px) + 1.5rem)`. **A page that pins an
  element to the top from lg needs it now that the bar sticks there**
  (vault's folder column and analytics' ScopeBar). With the fallback the
  same line works on 2.9.0, so a site can take it before this release.
- The section switcher keeps every place in one row: each tab takes an
  even share, and a longer label takes what it needs from the others.
  ochk.app's four places (You, Build, Operate, Admin) fit the sidebar
  whole. Labels too long to share a row wrap rather than being cut short.
  A tab is 36px tall to a mouse (was 32) and 44px to a thumb.
- `PageHeader`'s `eyebrow` gives a link handed to it the standalone hit
  area (`HIT_LINK`, exported from ./primitives): 24px to a mouse and 44px
  to a thumb, from an invisible ::before, so the line keeps its height.
  A page's link to the page above it needs no class of its own.
- A disabled `Button` counts its border into the touch target, as a
  bordered variant does: a disabled `sm` is 44px to a thumb, not 42, and
  `icon` and `icon-sm` are 44 square.
- check-layout holds the four places in one row at 1024 to a mouse and a
  thumb, long labels wrapping inside the sidebar, the disabled targets,
  and the eyebrow link, and a sticky element pinned by `--oca-app-bar-h`
  24px under the bar at 390, 1024 and 1440. check-focus walks an app page
  at 1440 and 390 and holds each shell's bar stuck at the top.

## [2.9.0] — 2026-11-07

- `Closing` takes `art="dither"`, the family's closing band. On burnt (ink
  if you pass it), the check in ordered dither stands in the dither field
  at the band's foot: beside the words from md, its foot level with
  theirs, and under them on a phone. The field runs from the band's edge
  under the check and stays clear of the words. Both are the baked PNGs
  from ./art, inlined, and the art is decoration. The server draws the
  still. With a fine pointer and motion allowed, `DitherImage` comes by a
  dynamic import once the page has loaded and is idle, and the dither
  comes alive under the pointer; under reduced motion or on touch it stays
  the still and nothing from ./motion loads. A `Closing` without it draws
  as before. The new story is "Closing, dithered". check-render holds its
  markup; check-layout holds the art under the words on a phone and beside
  them from md, standing in the field, and the field at the band's foot
  and edge, painting no pixel under any line of the words, from 320 to
  1440; check-idle-motion holds the live mark to after the page's load and
  to never under reduced motion or on touch; check-budget holds its lazy
  chunk to a ceiling of its own, and every `import()` in dist to a file
  the build keeps.

## [2.8.1] — 2026-11-07

- On a phone, `DocLayout` with contents opens with its `header`: the
  title first, then the folded contents, ruled above and below, then the
  text. From 900px nothing moves, and the header heads the text column
  beside the contents as before. `DocColumns` takes the `header` for this;
  without one it draws as it did. check-layout holds the order at 390 and
  the columns at 900 and 1440, and check-render holds the cells.

## [2.8.0] — 2026-11-07

- `VerifyReport` draws a check that runs in the page. A check can be
  `running`: it reads "Running" beside the package's turning `Spinner`,
  which stops under reduced motion. `verdict` is optional, and with none
  the header starts at the title, as a check that has not run yet has
  nothing to state. A check takes `output` for what does not fit in a
  line, such as its own output behind a disclosure, on a line of its own
  under the check's label and result. The report's controls go in
  `actions`, under everything, as before. A report that uses none of
  these draws as it did. The new story is "Verify report: running".
  check-render holds each new state, and check-layout holds a check's
  result on its label's line, with output and without, from 640 to 1440.

## [2.7.0] — 2026-11-07

DitherImage's live dither takes the still's own grain.

- The live dither draws one pixel a still's cell over the still's box, so
  under the pointer a picture keeps its still's grain at any drawn size:
  at 1 and at 2 CSS px a cell, as ochk.app's heroes set `--cell`, and
  through a resize. `cells` gives a display-size still's cells across
  (./art's dither-mark-480 and -960 are 160); by default it is `width`,
  for a still baked one pixel a cell. `pixel` still fixes the size in CSS
  px when given, and no longer defaults to 2: a site that draws a
  display-size still passes its `cells`, or `pixel={2}` for the earlier
  look. check-idle-motion holds the live buffer to the still's cells at 1
  and 2 px a cell and across a resize, and to `cells` and `pixel` as given.
- The live dither's trail centres on the pointer: the brush weighs each
  8px trail cell from its centre. check-idle-motion rests the pointer on a
  still drawn at 1 and at 2 px a cell and holds the lit live pixels'
  centre within 3px of it, under half a trail cell on either axis.
- `Ticker` is deprecated: no family site renders it. It goes in 3.0.

One long page, as ochk.app draws its own.

- `DocColumns` sets the text beside its contents: a column ruled off by
  a hairline down the frame, 15.5rem and 18.5rem from xl, from 900px;
  above the text on a phone. The text sits on the frame's gutter.
- `Toc` is that column's numbered contents (`TocItem` takes `num`): sticky
  under the site's bar, the entry being read marked in ember on the rule,
  an `aside` under it; on a phone, folded under "On this page" and its +.
  Its links work before any script. `useActiveEntry` and `activeIndex`
  pick the entry being read, measured at most once a frame and idle at
  rest.
- `ContentsNav` is that column and fold around a `list` of your own (a
  changelog by month), and `ContentsLink` is one of its links, marked
  when `here`. `Toc` is the two over a numbered list.
- `DocLayout` with `toc` draws through them on a Frame, its `header` at
  the top of the text. Without `toc` it draws as before.
- `LegalDocument` opens with PageHero's S10 header, the title's last word
  set back and the site's `art` at its foot, puts its dates on a bar, and
  marks each numbered section "§ NN" over its heading.
- check-render holds the entry being read to ochk.app's cases and each
  part's markup, a list of your own in both places, DocLayout without
  contents (or with an empty list) to its old markup, and a title's last
  word alone set back;
  check-idle holds the contents to no frame at rest and one per burst of
  scrolls, marking as the page scrolls and as the window resizes, and on a
  short screen to a list that ends at the screen's foot and scrolls inside
  itself, the marked entry in view; check-focus reaches them from the
  keyboard on a desk and through the fold on a phone; check-layout holds
  the columns, the rule, the sticky top and the gutter at 390, 900 and
  1440, for LegalDocument and for DocLayout with contents.

## [2.6.0] — 2026-11-06

A depiction keeps the page's colours on every band.

- A depiction is the product shown as an object: BrowserFrame, PhoneFrame,
  ReceiptCard and SignInDemo's stage carry `data-oca-depict`, and inside one
  the tokens take the page's values again. On the ink, burnt, orange or
  footer band a window is white in light, as on paper, and `#1c1916` in
  dark, as the product is, where it took the band's card before. Its words,
  its address and the fields drawn in it follow. Only its edge is the
  band's: each band sets `--oca-depict-edge` to its field edge, and a
  window or phone draws `border-oca-depict-edge`. A page part on a band (a
  Card, a label, a rule) still takes the band's colours. check-layout reads
  each depiction on the page and on every band in light and dark, and
  holds its edge to the band's and a window to 3:1 on its ground;
  check-contrast reads a depiction's fill as the page's and its edge as
  the band's.

One section shell, so a site stops drawing its own.

- `Section` takes `bar={{ start, end }}`: the title-block bar at the
  section's top, across its `oca-container` or, with `framed`, its frame,
  and the body under it with 4rem of room, 6rem from md, as ochk.app's
  `FramedSection`, vault's `LandingSection` and chat's `Frame` draw it by
  hand. `space` still sets that room, and `bar.as` makes the bar the
  section's heading. A section without a bar draws as it did.
- `SectionHeading` takes `layout="split"`: the title at the left and the
  lead at the right from lg, their feet level; below lg the lead sits
  under the title. `stack` stays the default.
- check-render reads where the bar and the body go in each shell and the
  split's two cells; check-layout holds the bar across its frame on the
  header's axis, flush with the section's top, the body 64px under it
  (96px from 768) and the split's feet level from 1024, at 320, 390 and
  1440.

A fourth StepGrid look, `line`.

- `look="line"` draws each step as its numeral, a hairline with a square
  node on it, then its title and body, as ochk.app's /earn draws its
  steps by hand. From md the steps' rules meet as one line across the
  grid; below md each step has its own. check-render reads each step's
  order and the rule running into its padding; check-layout holds the
  rules to one line from 768, the 10px node on each at its step's left,
  at 320, 390 and 1440.

PackageCard draws ochk.app's package tile.

- With `tone` (`card` white, `ink` or `brand` orange), PackageCard is a
  tile, as ochk.app's /apps draws its own: a square panel in that tone,
  a 40px `icon` at the top left (orange on ink) and a mono `label` at the
  top right, its `title` and `note`, then its children. Without a tone
  it is the dark panel of `items`, drawn as before. `PackageCardProps`
  and `PackageTileProps` are exported.
- check-render holds the panel's markup to 2.4.0's and reads each tile's
  parts in order; check-layout holds each tile square, padded 24 (32
  from 768), on its tone's ground with its title and note at 4.5:1, and
  the icon and label inside that padding, at 320, 390 and 1440.

The footer carries two hands.

- SiteFooter, with its signature, draws two dithered hands reaching in from
  the page's edges above the giant wordmark. They are baked one pixel a
  cell into ./art (`footer-hand-left`, `footer-hand-right`, about 1.3 KB
  each), inlined, and drawn pixelated at 1 CSS px a cell from md and 2 from
  lg, so every cell stays square at any DPR and the two never meet. They
  slide in from the edges the first time the footer is seen, and stay put
  under reduced motion. A phone's footer, one screen, and a tool's compact
  footer have none.

A dithered picture as a section's ground.

- `DitherGround` from `./blocks` draws a baked 1-bit picture (ink on
  clear) behind a section at a whole number of CSS px a cell, never
  stretched, so a phone sees its middle at the grain a desk sees all of it.
- `DitherImage` draws its still pixelated, so a picture baked one pixel a
  cell keeps a square grain at every device pixel ratio.

## [2.5.0] — 2026-11-06

A second logo, pixel, can be switched on to test.

- Every place the package draws the brand draws both logos: classic, as
  before, and pixel, the wordmark and the check in square cells. CSS shows
  one. With no choice it is `LOGO_DEFAULT`, classic; making pixel the
  default is that one line in `src/brand/logo.ts`. The places: SiteHeader's
  and SiteFooter's lockups and the footer's signature, the compact footer,
  ToolShell, DocsShell, AppShell's bars, SignInFrame, ErrorPage's check,
  IsoCheck and `Lockup`.
- `?logo=pixel` on a page chooses pixel and `?logo=classic` the default.
  The choice is the cookie `oc_logo`, set for `.ochk.io` on an ochk.io host,
  so one visit switches every *.ochk.io site; any other host keeps its own.
  `FontPreloads`, first in every site's head, renders `LogoScript`, which
  reads the choice and sets `data-oc-logo` on `<html>` before the body is
  parsed. The server's HTML is the same either way, so it hydrates
  unchanged and nothing flashes. `logoScript()` is the script as a string,
  for a head that renders no React.
- The wordmark and the check are drawn by hand on three grids
  (`scripts/logo/glyphs.mjs`) and baked to SVG paths
  (`scripts/logo/bake.mjs`; `--check` refuses a stale bake): small for a
  header's lockup, at 2px a cell; medium for the smaller lockups, at 1px;
  large for the footer's signature, which fills its frame letter by letter
  and rises as the classic one does. A lockup's cells are whole pixels, so
  they stay square at 1x, 2x and 3x. A word other than "orangecheck" stays
  in type beside the pixel check.
- `PixelMark` and `PixelWordmark` draw the two alone, and `Lockup` takes
  `logo` to draw one logo only. `OgCard` and `OgBento` take `logo`, by
  default `LOGO_DEFAULT`: a crawler sends no cookie, so a card follows the
  default, not the switch. `LOGOS`, `LOGO_COOKIE` and `logoAttrs` are
  exported for a site that draws a logo of its own.
- check-logo holds both logos at every place, the pixel one inked on every
  ground in light and dark, the switch across hosts before paint with
  hydration unchanged, the signature's square cells filling its frame at
  390 and 1440 with motion and without, and whole-pixel cells in every
  lockup. It runs in `yarn test`.

## [2.4.0] — 2026-11-06

The theme emits no custom property that refers to itself.

- A bare `rounded` reads the theme key `--radius` from its own reference
  block, so the utility is still `var(--radius)` and the theme layer no
  longer holds `--radius: var(--radius)`, a cycle wherever the tokens do
  not set it. check-layout refuses compiled CSS in which a custom property
  refers to itself.

An overlay Button, for a control over a scene.

- `variant="overlay"` is the page's own surface at 85%, blurred, with the
  field's edge, so a control over a globe, a map or a photo reads on
  whatever the scene draws. It takes every size. check-contrast holds its
  edge to 3:1 on the page in both modes, the page standing for the scene,
  and check-layout holds one placed absolutely to a 44px target.

The square-page rule ships once.

- `squarePage` from `./vitest` reads a site's source directory and names
  each radius off the zero scale (a literal, a variable, xs, depict, tile,
  an arbitrary border-radius or an inline borderRadius) and each
  rounded-full that is not a dot (on a control, or on a box that is not
  size-N). chat and globe each held a copy of this rule as a test; a site
  now calls it and expects both lists empty. check-square plants each case.

## [2.3.2] — 2026-11-05

Every label in the package is oca-label.

- StatCard's label, DataTable's column heads and the terms of its phone
  card, CodeBlock's caption, the cost demo's verdict and the sign-in demo
  phone's labels are oca-label, where each set the label's type by hand.
  Each draws as before, in light and dark, and a census of a site now
  counts them as the package's. check-render refuses a class string set
  uppercase and tracked 0.08em that is not oca-label or oca-eyebrow, and
  holds the label of each of the four primitives.

A control that picks a value carries a mark.

- A select, radio, choice card, tab, checkbox, switch, filter chip, view
  toggle, the marquee's pause and the search field carry `data-ui`, as a
  button and a card do: `select`, `radio`, `choice`, `tab`, `checkbox`,
  `switch`, `chip`, `toggle` and `search`. A site's census can tell them
  from a control drawn by hand. The layout census refuses a control that
  picks a value with no mark, on the page and behind each trigger.

A site's own rounded steps are square.

- The theme sets `--radius-xs` as it sets sm to 4xl, and a bare `rounded`
  follows `--radius`, so a site's own rounded-xs and rounded draw square
  under 2.0, not Tailwind's 2px and 4px. No site's source uses either today.
  check-layout draws a site's rounded to rounded-4xl and holds each at 0.

## [2.3.1] — 2026-11-05

The census and check-dom read two more cases.

- The layout census decides what a trigger showed once it has shut. Each
  target read behind a trigger is held until then. One still shown after it
  shuts, outside a fixed layer, was not the trigger's: a demo's last screen,
  in the trigger's own story or another. It is read where it is, by the page
  pass. One in a fixed layer on its way out stays the trigger's, and so does
  one its trigger hid again. Before, a target the trigger's own story showed
  by itself meanwhile was read as the trigger's. Six plants in four stories
  of the census hold each case, and a link let go once is read behind no
  later trigger.
- check-dom holds where `SignInPage`'s Google sign-in comes back to: this
  site's own address with the return path, as a site's own sign-in page
  prefixed it, or a family address as given. OcSignIn adds the page's origin
  to a bare path, so a site such as cosign needs no prefix of its own.

A cut name keeps its whole ellipsis.

- The signed-in name in a header's block and AppShell's bars is set from
  the left. A button centres its text, so a cut name's line sat off its left
  edge and its ellipsis ran past the right: at 900 the docs' bar showed
  "ana@examp..". check-account holds a cut name's line at its left edge.

The checks hold what 2.3.0 left unread.

- check-account reads 420 and 480, the first widths of the bands that start
  there. It holds a header given `account={null}`, whose own control still
  draws, and a control left in the header's search, which draws nothing
  when the header has the account. It holds the lockup's hairline with the
  site's word, the bar's right gutter below 480 with the trigger 8px into
  it, and a site's own CTA with no account, pending and not: in the bar
  from 480, in the phone menu below 900.
- check-header holds the tool you are on, marked in the bar and in the phone
  menu, and the docs' On this page column flush under the bar from xl.
- The layout census names a target it let go when its trigger shut and that
  was gone by the page pass: no pass read it, and a real one fails. Two more
  plants hold a panel its trigger hides again in place, by aria-hidden and
  by inert: it stays the trigger's.

## [2.3.0] — 2026-11-05

A signed-in docs bar gives the name its room. At 390px it showed "ana…"
beside the wordmark and search, and at 1024 two letters beside the links and
the search field.

- With someone signed in, orangecheck's own lockup (ochk.io, the docs) is its
  mark alone below 480px, where a site's lockup drops its wordmark. The docs'
  bar shows ana@example.com whole at 360 and 390, and 8 characters at 320.
- `SearchButton`, with someone signed in, is its icon from 900 to 1179px,
  where a header's links share the bar with it. Its word stays its name, and
  the shortcut is not drawn. The docs' bar shows the name whole at 1024, and 9
  characters at 900. Signed out, and from 1180, it is the field as before.
- check-account holds the docs' bar too (DocsShell with its search), and 900,
  where the links come into the bar: there the name gives them its room and
  shows at least 8 characters, as everywhere.

AppShell's bars name who is signed in at every width, as every header has
since 2.2.1. Below lg, vault and ochk.app showed an initial alone.

- In AppShell's bars the trigger keeps its box and shows the name at every
  width: one line, cut at any letter with an ellipsis, at about 32
  characters (17em), and giving way before the lockup does. On a phone the
  initial gives its room to the name. Among a site's own controls in a
  header's actions, the name still shows from `nameFrom`.
- Signed in, the phone bar's lockup draws its compact mark, as SiteHeader's
  does. In a bar like vault's (its word, the family menu and the menu
  button), ana@example.com is whole at 360 and from 440, 13 characters at 390
  and 8 at 320.
- check-account holds AppShell's bar as it holds the headers', with vault's
  family menu and footer in it.

A census finds AppShell's bar at every width.

- AppShell's desk bar carries `data-oca-sticky="app-bar"`, as its phone bar
  does, so a census finds the shell's bar at every width: vault's /vault read
  as a local header at 1440. It does not stick, and the scroll padding from lg
  stays 0. check-account and check-shell hold both bars.

Each width band ends where the next starts.

- A band's last pixel is in it. Tailwind's `max-[Npx]` stops short of N, so
  `SearchButton`'s icon band ended at 1178px, and at 899 the family menu
  stayed in the bar beside the menu button. check-account reads 1179, and
  check-header refuses the family menu beside the menu button.
- The other bands end where the next starts too: 480, 420 and 390. At
  exactly 479, signed out, the bar's way in and the menu's both showed, and
  signed in the lockup kept its wordmark; at 419 and 389 it kept a word.
  check-account reads 389, 419 and 479, and check-header pins the links'
  spacing: 28px, as ochk.app's, and 24 on a tool bar below 1180.

A tool bar holds a site's real tools. attest, vote, pledge and agent put four
tools beside Docs and About. With agent's (Create, Inspect, Delegations,
Playground), "About agent" wrapped onto two lines from 900 to 1000px, the
word "agent" was cut to nothing at 900, and a signed-in name showed two
letters up to 1000.

- `SiteHeader` takes `navWide`: links after `nav` that join the bar from
  1180px. Below that they are in the menu. Its button stays in the bar in
  place of the family menu, which it holds too, and the links close up 4px,
  as they do to a thumb. ToolShell passes Docs and About there.
- Signed in with ana@example.com, agent's bar shows 8 characters at 900
  and the whole name from 945px; attest's, vote's and pledge's 12 or more
  at 900 and the whole name from 915; stamp's and lock's at every width.
- check-account and check-header hold agent's four tools and 1180.
  check-header also holds a link on two lines, a word of the lockup cut, a
  bar that overflows, the bar's links at each width, and Docs and About in
  the menu at 1024.
- On a rail page from lg only the tools leave the bar, as the rail lists
  them. Docs and About stay, in the bar from 1180px and in the menu below.
  Before, About was on no part of the page there. check-header holds a rail
  page.

One header for every site. The six verb sites drew ToolShell's own bar:
56px at every width, a 22px lockup, the tools as underlined tabs from 768px,
a theme switch, and About and Docs side by side in the phone's menu. ochk.app,
ochk.io and the docs drew SiteHeader's. Now every site draws SiteHeader's,
and only its links differ.

- `SiteHeader`'s `variant="tool"` is the same bar as `site`: the 30px
  lockup, 56px and 68 from 900px, the links 18px after the family menu and
  into the phone's menu below 900px, and the account at the right end. It
  only draws it the window's width with no rules, over an app that is itself
  full width (ToolShell's `app`, a messenger). The tools' underline is gone
  with it.
- `ToolShell` draws that bar, in the frame over a tool page and full width
  over an app: its links are the tools, Docs and "About <protocol>", and the
  phone's menu holds them all, one row each. The theme's switch leaves the
  bar for the compact footer's meta and the account menu's Appearance. A
  tool page's body is in the frame too, between its rules.
- The compact `SiteFooter` counts the frame's rule in its padding, so its
  text starts on the column's line under a framed page.
- `DocsShell`'s section bar and sidebars stick flush under the bar. They
  stuck at 64 and 72px under a bar of 57 and 69, so the page showed through
  the gap as it scrolled.
- theme.css drops the `[data-oca-sticky='tool']` scroll padding: no bar is
  drawn that way now.
- With `account`, a `SessionAccountView` (or `SessionAccount`) a site still
  passes among `SiteHeader`'s `actions` or `menu` draws nothing, so a site
  that moved its control to `account` and kept the old one shows one control,
  not two. Without `account` it draws there as before. check-account holds
  both, signed in and out, in the bar and the phone's menu.
- `scripts/check-header.mjs`, in the test chain: in Chrome from 360 to 1920,
  ToolShell's page and app, DocsShell and a full-width app's SiteHeader draw
  ochk.app's bar, measured against it (height, mark, wordmark, gutter, links,
  menu button, frame or full width, the account's block at the right end),
  with no theme switch in it; ToolShell's phone menu is one 44px row per
  link; what sticks under the bar sticks flush.

## [2.2.1] — 2026-11-05

The signed-in bar says who is signed in at every width. 2.2.0 showed the
name only from 1024px, and below that a lone initial.

- In a header's block the account trigger shows the name at every width,
  on one line cut at any letter with an ellipsis. It gives way before the
  bar's brand and links do, and stops at about 32 characters (17em). On a
  phone the initial gives its room to the name, and the trigger reaches 8px
  into the gutter, so its chevron ends on the gutter's line and at 320px a
  letter and the ellipsis still fit. AppShell's slot is unchanged.
- With someone signed in, a phone's bar gives their name the room:
  SiteHeader's lockup is its mark alone below 390px, and a site's lockup
  drops its wordmark below 480px, so the name shows at least 8 characters
  at every width (at 320 and 360, ana@example.com whole). The words stay in
  the home link's name. Signed out, the lockup is drawn as before. A
  `brand` a site passes is drawn as it is.
- check-account holds it from 320 to 1440 with a short and a long email:
  the name is shown, cut only for room or at its cap, never to less than a
  letter and the ellipsis or under 8 characters, and the brand is cut only
  after it; the lockup draws exactly its words in each state. It also
  presses Appearance round all three themes with the menu open and focus
  held, and opens the menu with `accountHref={false}`, `appearance={false}`
  and both, each holding exactly what is left. Fixtures use
  ana@example.com.

## [2.2.0] — 2026-11-05

One account control in every header. Signed in, ochk.app, ochk.io and the
docs drew the account menu and a "Your account" button beside it, two
controls for one person, and cosign drew Dashboard beside the menu; signed
out, the family had three looks for Sign in.

- `SiteHeader` gains `account`: the one account control, the full-height
  block at the bar's right rule. Signed out it is the way in, "Sign in"
  (`SIGN_IN_LABEL`) with the trailing "+", to the sign-in that also makes the
  account; below 480px it moves to the foot of the phone menu. Signed in it
  is a trigger showing who is signed in, with one menu. While the session is
  checked, or when the check failed, it is a placeholder of the same box with
  no words, no link and no tab stop. With `account`, `cta` and `signIn` are
  not drawn: a site's own action ("Open your vault", "Dashboard") goes among
  the menu's `items`.
- `ToolShell` passes its `account` to that slot, where it was among the
  header's actions, and `DocsShell` gains `account` for its header.
- The menu holds the site's `items`, then Account settings
  (`ACCOUNT_SETTINGS_LABEL`, to `OCHK_APP_ACCOUNT`), then Appearance, then
  Sign out. Appearance names the current theme and moves to the next (light,
  dark, system) with the menu left open, as ochk.app's menu does.
  `accountHref={false}` leaves Account settings out where the site's items
  hold the account page; `appearance={false}` leaves Appearance out.
  `useAppearanceItem` is exported for a menu a site builds itself.
- The trigger shows the session's email when the session shows one, else
  the chosen name, else a short address, else a short did (`accountName`).
  "Your account" is no longer a name, a label or a button anywhere in the
  package: a failed check drew a "Your account" button, and a session with
  no name was called "Your account".
- `AccountMenu`'s items are keyed by place, so an item whose label changes
  as it is pressed keeps its focus. `AccountMenu`, `AccountMenuItem` and
  `SessionAccountView` move to `chrome/account.tsx`; `./chrome` exports them
  as before, with `SessionState`.
- `signInVariant` on `SessionAccountView` and `SessionAccount` is deprecated
  and ignored: the way in has one look per place.
- `scripts/check-account.mjs`, in the test chain: in Chrome, in four places
  (the site header, a header given a site's own CTA, ToolShell, AppShell), in
  every state from 320 to 1440, exactly one account control a person can use
  (none while checking), never "Your account", a 44px trigger with its name,
  a 3:1 focus ring in light and dark, and the menu by keyboard: Enter, Space
  and ArrowDown open it, Escape returns focus to the trigger, Appearance
  keeps it open, Sign out runs. check-render counts the controls in every
  header and state. The layout census, behind a trigger, reads only what that
  trigger's story or a layer outside every story shows; a target another
  story shows by itself meanwhile is read where it is.
- `SignInDemo` takes a `phone`: the account in your hand, beside the
  window. It rests dark, holding the dithered mark, while the window signs
  in, and wakes on the account's Home at the last step, a beat after the
  window's own moment. The Home is drawn as ochk.app draws it: square,
  hairlines, mono labels, "Signed in as" and the email, three rows, recent
  activity and the five places under the thumb, in text of 12px or more.
  Only the device is round. `phone` is `true` for placeholder words, or an
  object of a site's own over them (`signInDemoPhone`, type
  `SignInDemoPhoneCopy`). From lg the phone laps the window's right edge,
  lower down, with the steps clear of it; below lg it sits under the steps.
  A reader's step moves it too; Try again and an earlier step put it back to
  sleep. Under reduced motion it shows the account, still, once the page has
  hydrated (the served HTML draws it asleep); the window keeps its first step
  as before. Like the window it is a picture (`aria-hidden`). ochk.app's home
  page drew this phone until 2.0; it comes back in 2.0's language.
- **Visible change wherever the portrait draws:** the package's portrait is
  now a woman's head and shoulders from one photograph, not a bust drawn from
  shapes, which read as a cartoon. That covers `ParticlePortrait`'s default dots
  and its two posters, `HalftoneCanvas`'s `portraitTone`, the deck screen
  (`deckPortraitPoints`) and `HalftoneSphere`'s dot layer. The photograph is
  generated and depicts no real person: `scripts/portrait/SOURCE.md` records
  the model, its licence, the pinned files and their hashes, the prompt and
  the seed.
  - `scripts/portrait/build.mjs` writes every one of them from
    `scripts/portrait/source.webp` (the matte is its alpha) and
    `scripts/portrait/portrait.json` (seed, tone, named places). Same source
    and seed, same files; `--check`, now in `yarn test`, fails when a committed
    file differs from a fresh run. It replaces `scripts/motion-points.mjs`.
  - The stipple is one blue-noise sequence drawn by tone: 8000 dots on each
    ground, 12,779 stored once with the grounds that draw them. Paper gathers
    dots where the picture is dark, a dark ground where it is lit, and a thin
    band along the figure's edge keeps a lit cheek's outline on paper.
  - **Cost:** the lazy points chunk is 66.6 KB gzipped, up from 23.8 KB. A
    photograph's face needs about 8000 dots a ground to read at a hero's size;
    the bust had 3300. It still loads after the poster paints, and only where a
    portrait draws; check-budget gives it a ceiling of its own, 72 KB, and the
    other lazy chunks keep 26 KB. The posters stay under 5 KB.
  - `PORTRAIT_ANCHORS` keeps its nine names, at the new figure's places: a
    callout placed by an anchor follows the face.
  - `HalftoneSphere`'s layers ship as `art/portrait-halftone-600.webp` (39 KB,
    was 83 KB) and `art/portrait-halftone-1200.webp`; the unshipped copies in
    `src/assets/` are gone. A site holding its own copy of the old layer
    replaces it from `@orangecheck/app-design/art/`.
- `scripts/check-portrait.mjs`: points packed by the pipeline round-trip
  `unpackPoints` and `decodePoints`; the default holds the counts it states,
  inside the square, top to bottom, each once, a positive on each ground, and
  each named place on the figure; the tone and the deck screen are in range.
- check-idle-motion tells the grounds apart by the dots only one of them
  draws, which must be drawn there and not on the other, instead of by the
  density at two named places, so it holds for any picture.

## [2.1.0] — 2026-11-05

A family site's sign-in page in the package. Six tool sites (lock, stamp,
attest, pledge, agent and vote) each carried the same hundred-line
`src/pages/signin.tsx`, different only in the protocol and the return path;
btc and cosign carried the same skeleton with their own words. Each tool
site also drew its own Go back link, so all six lost the frame's 44px
target to a thumb until each was patched by hand.

- New entry `./signin`, read from `@orangecheck/auth-client` like
  `./session` (the same optional peer; no other entry loads it, and
  `scripts/check-entries.mjs` holds that):
  - `SignInPage`: `SignInFrame` around auth-client's `OcSignIn`. A tool site
    passes `protocol` and `defaultReturnTo`; an app on its own host passes
    `product`, `home` and `audience`. The audience defaults to
    `https://<protocol>.ochk.io`, the title to "Sign in to OC <Protocol>",
    the lead to "One sign-in for every orangecheck site. No password.".
    `title`, `lead`, `fineprint`, `art`, `caption`, `alreadySignedIn` and
    `signIn` (`providersFirst`, `initialPath`, `paths`) take a site's own.
    `back` is `'return'` by default ("Go back" to the return target),
    `'home'` for the frame's Back to home, or a node of the site's own.
  - `useSignInReturn(defaultReturnTo)`: what the site copies did, moved
    unchanged. The return target is the first `?return_to` that auth-client's
    `familyReturnTarget` accepts, else `defaultReturnTo`; `?add=1` keeps a
    signed-in visitor on the form for a second account; anyone else signed in
    is sent to the return target. The query is read from the address, so the
    server renders the page without it, as the copies did.
  - `signInSeo({ protocol })`: the props for the site's own `<Seo>`, which
    stays in the site. The title is always `SIGN_IN_LABEL` and site-kit adds
    the site's name, so every tab reads "Sign in | OC <Protocol>"; lock's
    tab, "Sign in · OC Lock" by hand, was the one that differed.
- `SignInFrame` gains `backTo` and `backLabel` (default "Go back"): the link
  opposite the lockup goes to the given page, drawn as Back to home is, a
  44px target to a thumb. `back` still wins when given.
- `SignInFrame` gains `homeLink` (default `true`). `homeLink={false}` draws
  the lockup without its link and leaves out Back to home, for a sign-in
  popup that would leave its opener waiting if it navigated away. It then
  requires a `back` of its own (me.ochk.io's Close), drawn opposite the
  lockup: the types refuse a frame with no way out.
- `HIT_LINK` is exported from `.` and `./primitives`: the classes that give
  a link in a line of text a 44px target to a thumb and at least 24px to a
  mouse, by a pseudo-element, so the line keeps its height. stamp, lock and
  me.ochk.io's popup copied them by hand.
- **Migrate** (a tool site): `src/pages/signin.tsx` becomes its `<Seo
  {...signInSeo({ protocol })} />` and `<SignInPage protocol defaultReturnTo />`.
  btc and cosign pass `product`, `home`, `audience`, `back="home"` and their
  words. cosign keeps its origin prefix on the return path until a test shows
  auth-client's own (it prefixes a path that starts with `/`) brings the
  Google and GitHub return back to cosign.
- `BentoTile` takes a heading. `heading="title"` makes its title the tile's
  heading and `heading="label"` its mono label, at `as` (h3 by default),
  where the page puts the grid. The heading is drawn exactly as the line it
  replaces. With no `heading` a tile has none, as before. **Migrate**: drop
  the `<span role="heading" aria-level={3}>` inside a tile's label or title
  (chat's ThreeModes; vault's WhyVault and WhatYouCanStore) and pass
  `heading="label"` or `heading="title"`.
- `Closing` takes `tone`, one of Section's tones, for its band; canvas by
  default. The default check is orange, so on brand pass your own `art` or
  `null`. **Migrate**: chat's BottomCta passes `tone="brand"` in place of
  its `oca-band-brand bg-brand text-brand-foreground` class.

## [2.0.3] — 2026-11-05

- `./og` draws Latin Extended from Inter's own Latin Extended files. They
  were in `ogFonts()` under `Inter`, but satori keeps one font per family
  and weight, so it never drew them: a title or field with "Łódź" or "₿"
  made next/og fetch a Noto font from Google Fonts while the route
  rendered, and drew a blank where the fetch failed. `ogFonts()` names them
  `Inter Latin Ext`, in the same place in the list, and a route passes it
  to `ImageResponse` as before. Now drawn from Inter: Latin Extended-A but
  `ŉ`, Latin Extended-B but `Ǆ`, most of IPA, Latin Extended Additional
  but Vietnamese, and `₿`, `₺`, `₹` (720 code points). Still fetched:
  Vietnamese (`ệ`), Greek, Cyrillic, any other script, and symbols such as
  `→`, `✓` and `★`. Every real card draws the same pixels.

- The package carries the licence of each font it bundles. Inter and
  JetBrains Mono, OFL 1.1, ship as WOFF2 in `dist/styles/fonts` and inline
  in `./og`, and the tarball held neither OFL text. They are now in
  `licenses/` (`OFL-Inter.txt`, `OFL-JetBrainsMono.txt`). check-licenses
  reads every font in `npm pack`'s listing, files and inlined alike, and
  wants an OFL text in it that opens with that font's copyright notice.

- `AppShell`'s phone bar keeps its menu button 44x44 at 320. With the family
  menu, a theme toggle and the account menu beside the lockup (analytics), the
  bar squeezed the button to 22 wide. Now the home link gives the room: the
  product word ends in an ellipsis ("ana…" at 320, whole from 360), the mark
  and its rule keep their size, and the link stays 44 to a thumb.
  `ProductLockup`'s word truncates the same way wherever its row is too narrow.
  Measured on each site's own bar on 2.0.2: at 320, analytics (22 wide signed
  in; 20 wide signed out, with the bar running 19px past the screen, and 29
  wide at 360), bot signed out (26) and forge signed out (20). vault, whose
  theme toggle hides under 360, ochk.app, with no product word or family
  menu, and chat, on the rail, were whole.

## [2.0.2] — 2026-11-05

- `DocsShell`'s article breaks a word wider than its column, so a link that
  is one long name (a generated README's `FederationMigrationCancelledWebhookPayload`)
  no longer scrolls a phone sideways: docs.ochk.io's agent-core, auth-client,
  auth-core, pledge-core and me-client READMEs ran 6 to 79px past 320. It is
  `overflow-wrap: break-word`, so a table still keeps whole words in its
  cells and scrolls, and a code fence still scrolls its lines.

- `./og`'s mono font is JetBrains Mono cut to what a family caller's mono
  field can draw: printable ASCII, `·`, `…` and `£` (27,496 B to 6,360 B;
  every real card the same pixels). Any other character in a mono field draws
  in Inter where Inter has it, and the server logs a warning naming the field
  and code point. A glyph neither font has still makes next/og fetch a font,
  as on 2.0.0.
- On a touch tablet (768, 900, 1024 and 1180) every target the package draws
  is 44px to a thumb, as it was on a phone, and to a mouse (1440 and 1024)
  every target is at least 24px or has room around it (WCAG 2.5.8's spacing
  exemption: a 24px circle on its centre meets no other target). check-layout's
  census now runs at all of these widths. It opens what is behind each trigger
  at 390, at 1024 to a thumb and at 1440 to a mouse, where every finding
  behind a trigger has shown. On 9cb966b8 it found 42, 52, 53 and 52 targets
  under 44 at the four tablet widths, and 15 under 24 to a mouse. Fixed, each
  to a coarse pointer only unless it says so:
  - the tool header's nav, its "About" link and the rail footer's links;
  - the site header's Protocols trigger and its "All protocols" link;
  - the docs header's nav words now reach 44 by a pseudo-element, with more
    room between them, so Search no longer covers "About" at 900;
  - a compact `DataTable` row is 46 tall, so stacked `HashChip`s keep their
    own 44px targets;
  - `Breadcrumbs`' action and `RailShell`'s account slot take `HIT_LINKS`;
  - to a mouse too: `HIT_LINK` and `HIT_LINKS` are at least 24px at every
    pointer, which brings `HashChip`, `SignInFrame`'s "Back to home",
    `Button variant="link"` and `SourceNote`'s popover link to 24. `Checkbox`
    and `RadioGroupItem` take a 24px hit area as well.
- `ParticlePortrait` lists its notes in the legend wherever its side labels
  would spill past the stage. At 768 to 1180 with a mouse too, the story's
  page was 981 to 1187px wide. Where the labels fit (1440 at the story's
  height), nothing moves. This is the change a desktop user can see. A figure
  that narrows without the window (a container resize) switches as well.
  `./motion`'s own code may be 13.2 KB, up from 13.0, for that measure (13,433
  bytes).
- An unlabelled `ScrollFade` takes its name only from a heading in its own
  section, and never from one further up the page. A heading's trailing
  plain-text "#" stays out of the name, which a fixture now holds.
- Swagger UI's text targets reach 44px to a thumb through a pseudo-element, so
  no row moves: a schema's "Expand all" (62x14), an operation's path link
  (130x18 at 390) and the licence link (24x27). "Expand all" is now 24 to a
  mouse as well. On Swagger UI's own bundle at 390 with touch and at 1440 with
  a mouse, each is hit from its centre's reach, where before all three missed
  (attest's /api-explorer). check-swagger reads every `pointer: coarse` block
  in the sheet.
- `next` is an optional peer. `.`, `/components`, `/chrome`, `/mdx` and
  `/session` import `next/link` and `next/compat/router`. `/primitives`,
  `/brand`, `/blocks`, `/motion`, `/og`, `/tokens`, `/format`, `/code`,
  `/family`, `/fonts` and `/acknowledgement` load no Next, so a consumer that
  is not a Next app (the vault extension) no longer installs Next for them.
  check-entries fails if one of those starts to.

## [2.0.1] — 2026-11-05

- `HalftoneCanvas` plays its intro where it is seen. It draws nothing until
  its observer first reports it on screen, so a portrait below the fold or
  under a phone's `TabBar` starts its intro as it comes into view. It used to
  draw two frames at mount wherever it sat, and the first started the
  intro's clock: by the time anyone scrolled to it, the intro was over.
  check-tabbar counts its frames from mount, none under the bar, and wants
  the intro above it after 2.5 s there.

- A `Button` is told from its ground by its fill or its edge at 3:1, at rest
  and on hover, on the page, in every band and in every Card tone.
  - **Visible change on the ink band:** `primary` is now the brand look,
    orange with ink words (6.56:1 on the band, 8.12:1 for the words on its
    hover). This is chat's ink-hero CTA. No deep orange under white words
    holds 3:1 on the dark ink band: it was 2.79:1, and 2.56 on its Card.
  - **Visible change in dark mode, on every site:** a primary Button's hover,
    and `SiteHeader`'s CTA's, now lightens to `#cc4a0e` instead of darkening.
    The darker hover was 2.67:1 on the night page.
  - **Visible change on the orange band:** `primary` is ink with orange words
    (6.56:1). The deep orange was 1.85:1 there.
  - **Visible change in the footer band:** `primary` is white with
    deep-orange words (5.18:1), as the footer's status fills are. The deep
    orange was the footer itself.
  - `secondary` takes the field's edge, `--input`, on every ground. The ink
    at 45% was 2.87:1 on paper and 2.36:1 on orange. On paper the new edge
    reads the same grey.
  - The primary hover has its own token, `--oca-cta-hover` (palette
    `ctaHover`), which each band re-points. In dark mode it is `#cc4a0e`
    (4.23:1 on night, white words 4.61:1). On the burnt band, in both modes,
    it takes `--oca-primary-lift`, the same lighter orange; the darker hover
    was 2.42:1 there. On paper it stays `#9a3412`.
- `variant="brand"` is for dark grounds and tiles only: the ink and burnt
  bands and Cards, and the dark page. On paper it was 2.34:1, and on orange
  1.00. **Migrate**: a CTA on paper is `primary`. check-contrast fails on a
  brand `Button` drawn outside an ink or burnt ground, in a component, a
  block or a story. It reads the variant through the type checker, so a
  const, a conditional, a spread or a forwarded prop counts, and a variant it
  cannot pin to literals counts as brand. A ground counts only when it is
  written out: the `dark` class, not a `dark:` variant.

- `ParticlePortrait` sets `data-phase="formed"` in its last frame, as its
  loop goes to sleep, so a page that waits for it sees no frame after.
  It used to read formed as soon as the dots gathered, at 1.9 s of play,
  and then drew the wave for 2.45 s more: 147 frames after formed in Chrome
  on SwiftShader. Under reduced motion it reads formed after its one still
  frame, not before it. A replay reads `forming` until the portrait sleeps
  again; the pointer lens wakes the loop without changing the phase. The
  notes still come in once the dots gather, now on a `data-notes`
  attribute. **Migrate**: a site that showed something with the notes on
  `[data-phase='formed']` keys it on `[data-notes]`.

- On a phone, nothing under the app shell's `TabBar` counts as on screen. The
  bar covers the bottom of the window, and the package's on-screen tests and
  IntersectionObservers used the whole window. So vote's share, 56px of
  `ParticleText` at 807 in an 844 window, formed in place under the bar from
  787, out of sight.
  - The `TabBar` publishes its height, measured from its own box with the safe
    area in it, as `--oca-tabbar-h` on the root. It is `0px` from md, where the
    bar is hidden, and gone when the bar is. With two mounted at once (a shell
    in a shell, or a route change), the one left keeps it when the other
    goes. Nothing else measures it.
  - `ParticleText`, `StepPath`, `Reveal`, `Ticker`, `useInView`, `Wipe`,
    `Marquee`, `HalftoneCanvas`, the motion scheduler, `useActiveHeading` and
    the blocks' on-screen hook (`SignInDemo`, `CostDemo`) test against the
    window less the bar. Their observers' bottom margins leave it out, and
    are remade when the bar comes, goes or changes height. With no bar,
    nothing changes.
  - `ParticleText` says what it decided in `data-form`: `place` (formed where
    it stood), `wait` (scattered until a third of it is seen), then `gather`.
  - Focus is kept clear of the bar (WCAG 2.4.11). Below md, on a page that
    has a bar, the root's `scroll-padding-bottom` is the bar's height and
    0.75rem. Before any script runs, and without script, it is the bar's own
    size, so the server's page is clear of it too. A page with no bar gets
    none. The shells' room under their content is the bar's published height
    too. It was 3.5rem, 1px short of the bar and its border.

- `HERO_ACTIONS` is exported from `./components`: the row PageHero,
  DocHeader, ErrorPage and Closing draw their CTA pair in. On a phone it is a
  column, each action at full width, in DOM order. From sm it is a row at the
  actions' own widths. check-render fails if one of those blocks draws a row
  of its own. **Migrate**: a site that copied the row swaps its copy for the
  import, as in `cn('mt-8', HERO_ACTIONS)`. ochk.app's `CTA_ROW` is one.
- No glow scrolls the page sideways. A framed `Section`, and so `PageHero`,
  clipped 4px past its edge on both axes, a focus ring's reach. A glow at the
  frame's edge then widened a page as wide as the frame by those 4px: a hero
  with a glowing `BrowserFrame` (chat's and vault's) scrolled 3px sideways
  from 768 to 1280, and `IsoCheck`'s tilt glow did at 320 (ochk.io /about).
  The section's `Frame` now clips sideways at its own edge, so a glow is cut
  there and the mark stays whole. The 4px reach still works on the block axis,
  so a control flush with a section's foot keeps its ring. **Migrate**: drop
  the `[overflow-clip-margin:0px]` that chat and vault put on `PageHero`
  (their `TODO(app-design)`). A site's own element that reaches sideways past
  a framed section's edge is now cut at that edge, so check for one when you
  move to 2.0.1.
- `Prose` breaks a word that is wider than its line, so a long hostname or URL
  wraps instead of scrolling the page. `LegalDocument` sets its text in
  `Prose`. On ochk.io, /privacy and /terms scroll 30px sideways at 320 today,
  on 1.x.
- More targets reach 44px to a thumb. A mouse still gets the size each one is
  drawn at:
  - `ProtocolNav`'s names are at least 44 wide, as an underline tab's are.
    "lock" was 29.
  - `SearchButton` is 44 square on a phone and 44 tall from md. It was 40.
  - `DocsShell`'s sections button, in the bar above a phone's page, is 44
    tall. It was 40.
  - On a phone, "On this page" in `DocLayout` reaches 44 by a pseudo-element.
    It was 23 tall, and its box keeps that size.
  - A folded `CodeBlock`'s "Show all" is 44 tall. It was 34.
  - A `Sheet`'s and a `Dialog`'s Close is 44 square, a site's phone menu
    included. It was 36.
- Anything that scrolls sideways in a `ScrollFade` is a tab stop, and it is now
  a region with a name. `ScrollFade` takes a `label`, and without one it takes
  the text of the nearest heading before it, without the heading's own `#`
  anchor. Each user names its own:
  - a `CodeBlock`: its caption, or its language when the caption is not text;
  - a `CodeTabs` panel: its tab's label, and its row of tabs "Versions";
  - `ApiTable` and `Diagram`: their caption;
  - an `MdxTable`: the heading above it;
  - `TabsList`: its `aria-label`, or "Tabs";
  - `ProtocolNav`: "Protocols".

  **Migrate**: a site that named the region itself can drop that code
  (ochk.io's `SignedMessage`, its `TODO(app-design)`).
- On a phone, at 320 and 390, every target the package draws is 44px to a
  thumb, and a census proves it. Tablet widths with a touch screen (768 to
  1180) are not measured yet; they come in 2.0.2. check-layout renders every
  story on a touch screen at both widths, about 550 targets. It opens each
  closed trigger in turn (popover, menu, select, dialog, sheet, collapsed
  control and closed details) and reads what appears, about 360 more targets.
  The dialog that `SearchDialog` holds open gets a page of its own. It taps
  each target 21.5px out from its centre in every direction.

  A link is exempt only when its own line holds other text, as WCAG 2.5.8
  exempts a link in a sentence. Planted cases must fail: a card title alone
  in its heading, a 13x13 checkbox in a list item, a 20x20 icon button in a
  list item. A link in a sentence must pass.

  On 53e2b87d the census found 113 targets under 44 at 390, plus one in the
  dialog. Behind its triggers it found 27 more, and at 320 others again.
  Each is now 44 to a coarse pointer, and a mouse sees the same boxes in
  every story:
  - `SourceNote`'s "Source" (74x28), the source link in its popover (107x17)
    and `Button variant="link"` (23 tall) reach 44 by a pseudo-element.
  - Behind a trigger: `DocLayout`'s and `DocsShell`'s "On this page" links
    (31 tall), `DocsShell`'s menu section buttons (36) and `SelectItem` (40)
    are 44 tall.
  - At 320: `SiteHeader`'s home link is at least 44 wide, where it was 37 to
    41. Stacked wallet buttons and `DropZone`'s two buttons leave room
    between their rows.
  - An `IsoCheck` given `max-w-full` scales its mark. It used to shrink its
    box and let the mark spill, and a closing band at 320 cut it.
  - `RadioGroupItem` takes `Checkbox`'s 44px hit area, its label row counting
    as `Checkbox`'s does, and its rows space out so that two never meet. It
    was 20x20.
  - A `SiteBanner`'s action link (25 tall), `FactBlock`'s source links (30),
    `ApiTable`'s "Defined in" links (25), the spec note's link (26) and a docs
    heading's `#` anchor (19x23) reach 44.
  - The connect-a-wallet buttons are 44 tall (`--oc-wallet-min-height`). They
    were 37.
  - `SearchDialog`'s Close reaches 44. It was 50x32.
  - Rows whose 44px areas reached each other now leave room under a coarse
    pointer: `ListRow`'s trailing actions, `CompareActions`, wrapped pill tabs,
    and a `FactBlock`'s wrapped links.
  - Where a box covered a target's edge, the target wins it. That was the
    footer's copyright line over the legal row, the hero below
    `ProtocolNav`'s links, and `IsoCheck`'s glow over a closing band's button.
    The glow covered that button to a mouse too, so it now takes no pointer
    events.
  - `LegalDocument`'s callouts set their text in a paragraph, so a link in
    them counts as part of a sentence.

  Not counted: the sign-in button stories, since that button is
  `@orangecheck/me-client`'s.
- Swagger UI's controls and its own buttons (`.btn`: Try it out, Execute,
  Cancel, Hide) are 44px to a thumb on any touch screen, a tablet included. It
  used to apply below 48rem only, and never to `.btn`: attest's Hide was 80x30.
  check-swagger reads the `pointer: coarse` rule, and on 53e2b87d it fails all
  six.
- The gates measure sideways scroll against the page's `clientWidth`. A phone
  page (`isMobile`) widens its layout viewport to its content, so the window's
  inner width grew with the overflow and the old measure read 0. A 400px child
  at 320 reads 0 by the window and 80 by `clientWidth`. check-layout fails if
  any gate script measures against the window again (9 did, in check-layout,
  check-blocks and check-focus). With the right measure, the head shows no
  overflow that the old one hid.
- check-layout checks all of this:
  - No page scrolls sideways at 320, 390, 768, 900, 1024, 1200, 1280 or
    1440. It loads each glow shape in a `PageFrame` and bare, and a legal page
    with a long hostname.
  - At 320, IsoCheck's mark stays inside the edge where its section clips.
  - Each target is hit from 21.5px out in every direction at 390 touch, and
    keeps its drawn size to a mouse.
  - Every ScrollFade user that scrolls, in a box too narrow for it, is a
    named region, by the name it should have. On 53e2b87d seven of the eight
    had none.

  On main's build it found 39 failures. The two Close checks came later, and
  fail when the fix is taken out.

- `BlockHeight`'s link is a 44px target to a thumb, centred on the number by a
  pseudo-element, as a `HashChip`'s is. It was the line of text, 27px tall at
  18px. To a mouse it keeps the box it draws, and the line keeps its height.
  Heights in a feed of cards, and two in one line, do not reach each other.
  **Migrate**: a site that gave a height its own hit area can drop it (globe's
  blocks feed adds `HIT`).

## [2.0.0] — 2026-11-04

Design iteration 2: one family system that looks like a specification
drawing. Warm paper, ink text, light display type, mono labels with square
bullets, a framed column ruled in hairlines, and square controls. A site
adopts it whole, in its own PR. It is a major, so Renovate does not merge it
on its own.

**What a site must change: nothing beyond the version, except as noted
below.** Every export, prop and entry of 1.29.3 keeps its name, and the new
props are optional. What changes is how things look and a few defaults.

It landed in these units on oc-packages main:

- the foundation (`b1efeaa7`): tokens, shape, type, primitives, components
  and chrome;
- the foundation follow-up (`eb6f8fe5`): targets by pointer, bands that hold
  their contrast, square by default, the S10 hero;
- `./motion` (`ed542302`): the dot scenes on one loop that sleeps;
- `./og` and `./art/*` (`ec9df56b`, `e9a18ba3`, `f15962a3`): social cards and
  bento tiles with the baked dither art;
- `./blocks` (`f642df4f`): the prototype's product blocks, and its
  follow-up (`5553c70a`);
- the chrome follow-up (`0ccbacd0`, `4bf8b67a`): one lockup in all chrome,
  and `THEME_COLOR`;
- the hero entrance (`1c3fba2e`, `26c0a79b`, `ad1669bd`, `c82db4ff`): the
  hero's title and lead readable at first paint, and its actions on a phone;
- the tokens follow-up (`f4cfba94`): every band holds its contrast, every
  state shows a 3:1 edge, and targets are 44px in both axes to a thumb;
- the framed column (`f175c80a`): `PageFrame`, one left axis, each section a
  closed box, and a `SectionBar` that spans its box;
- `Closing`'s actions (`98d9b60f`): full width on a phone, as the hero's;
- the targets follow-up (`aaa6ca6f`): the underline tabs, `SignInFrame`'s
  header and `AppShell`'s sidebar and rail at 44px to a thumb.

### Migrating from 1.x

Nothing in 1.29.3's surface is removed or renamed: no entry, no export, no
component prop. `scripts/check-surface.mjs` compares the built surface with
1.29.3's (`scripts/surface-1.29.3.json`) and fails the build when one is gone
without a line here, or when a new entry or export is not named in this
section. `scripts/check-surface-1.29.3.mjs`, a step of its own in CI, fetches
npm's 1.29.3 tarball, checks it against its pinned integrity, and fails if the
snapshot is not exactly its surface. It also fails if any component prop lost
a string option or became required since 1.29.3. Each line below is before →
after, starting with what to grep for.

- **The version.** `"@orangecheck/app-design": "^1.…"` → `"^2.0.0"`. A site
  that renders site-kit's `./og` or `./document` moves `@orangecheck/site-kit`
  to `^0.8.0`, which needs app-design 2; a site on app-design 1.x stays on
  site-kit 0.7.x.
- **Token values, same names.** No custom property is renamed or removed;
  their values move to paper and ink:
  - `--background` `#fafafa` → `#eeeae6` (dark `#0a0a0a` → `#0e0c0b`);
  - `--foreground` `#0a0a0a` → `#161412` (dark `#fafafa` → `#eeeae6`);
  - `--card` `#ffffff` → `#f5f2ef`;
  - `--primary` was ink `#0a0a0a` with white text in light, and paper
    `#fafafa` with `#0a0a0a` text in dark → deep orange `#c2410c` with white
    text in both. Every `variant="primary"` `Button`, `bg-primary` and
    `text-primary` turns orange: grep them and keep only the page's CTA on
    primary; a quiet action takes `variant="secondary"`;
  - `--brand` and `--oca-orange` `#f66d36` → `#f97316`;
    `--oca-orange-deep` `#ea580b` → `#c2410c`;
  - `--radius` `1rem` → `0`.
- **Hard-coded hex.** Grep `#fafafa`, `#0a0a0a`, `#f66d36`, `#ea580b`,
  `#ffffff` in a site's own CSS and TSX → read `appColors.light`,
  `appColors.dark` or `appColors.brand` from `@orangecheck/app-design/tokens`.
- **theme-color.** `<meta name="theme-color" … content="#fafafa">` and
  `#0a0a0a` in `_document` → `<ThemeColorMeta />` from
  `@orangecheck/site-kit/document` (0.8.0), or `THEME_COLOR.light` and
  `THEME_COLOR.dark` from `@orangecheck/app-design/tokens`.
- **Radius.** `rounded-sm`, `rounded-md`, `rounded-lg`, `rounded-xl` and
  `rounded-2xl` to `rounded-4xl` scale with `--radius`, so they are now
  square with no edit. A site's own `rounded-full` pill or `rounded-[…]` on
  chrome, a card or a control → square (`rounded-none`). A depiction (a mock
  screen, a product shot) → `rounded-depict` (12px). A social or OG tile →
  `rounded-tile` (24px). Dots, avatars and radios stay `rounded-full`.
- **Dark and orange grounds.** A hand-built panel
  `bg-oca-ink text-oca-ink-foreground` → `oca-band-ink`, or `oca-on-ink` beside
  your own ground, so a `MonoLabel`, a muted line, a card or a `Button` on it
  reads in its colours. The same goes for `oca-band-burnt`/`oca-on-burnt`,
  `oca-band-brand`/`oca-on-brand` and `oca-band-footer`/`oca-on-footer`.
  `Card tone="ink"`, `"burnt"` and `"brand"` do this themselves, so overrides
  like `[&_.text-muted-foreground]:…` on them can go.
- **Fills and colours in bands.** A muted fill raised a step by hand in dark
  (chat's `bg-muted dark:bg-accent`) → `bg-muted`: dark `--muted` is now that
  colour. Orange text, a status colour or `--background` re-pointed by hand
  inside a band → drop it: the band re-points them.
- **The lockup.** A site's own `<Lockup />` (the default `variant`, the square
  app icon) in its chrome → `<Lockup variant="flat" />`, the swoosh and the
  wordmark. `AppIcon` is for the favicon, the app icon and the OG mark only.
  `SiteHeader`, `SiteFooter`, `SignInFrame`, `ToolShell` and `AppShell` draw
  the flat lockup themselves, the product word after its hairline;
  `ProductLockup` is internal.
- **SiteHeader's CTA and sign-in.** A CTA `Button` or a "Sign in" link passed
  in `actions` → the `cta` and `signIn` props. Below 480px the CTA moves into
  the menu, and below 420px a product word replaces the wordmark. `DocsShell`
  takes the same `signIn` and `cta`.
- **Targets by pointer.** A site's own `max-md:h-11`, `md:min-h-6` or
  `sm:min-h-6` for a thumb's 44px → `pointer-coarse:` (`pointer-coarse:h-11`,
  or `HIT_32` and `HIT_LINK`'s pattern). A tablet is a touch screen too.
- **Faq.** `<Faq …>` keeps working but defaults to `variant="rule"`, hairline
  rows → `variant="card"` to keep the framed panel.
- **Eyebrows.** `Eyebrow` and `oca-eyebrow` now draw the mono label with its
  ember square; nothing to edit. New work → `MonoLabel`.
- **PageHero.** `size="xl"` is the home page's H1 and content pages take
  `"lg"`. New optional `ground`, `rule` and `layout="s10"`: a hand-built S10
  (child selectors over PageHero's markup, as ochk.app's legal pages had) →
  `layout="s10"`. PageHero and `Closing` sit on the `Frame`. `rule` now
  defaults to true; pass `rule={false}` for a hero without its closing
  hairline. A local `overflow-y-clip` on a hero (chat's `TODO(app-design)`)
  can go.
- **The CTA pair.** A full-width class on `PageHero`'s or `Closing`'s buttons
  (chat's `max-sm:w-full`, on its hero and its closing) → drop it: both stack
  their actions full width on a phone themselves. A pair moved into
  PageHero's children so that it could stack (vault's hero stopgap) → back
  to `actions`.
- **The page frame.** A site that composes `SiteHeader`, its `main` and
  `SiteFooter` by hand → `<PageFrame>` around the `main`, with the header
  above it and the footer below. That is ochk.io (oc-www), ochk.app's public
  pages (oc-app-web), chat, vault, cosign, globe and btc, and oc-docs' 404
  and 500: `DocsFrame`'s `bare` branch builds `SiteHeader`, its `main` and
  `OchkIoFooter` by hand. No package shell renders `PageFrame` but
  `DocsShell`, so the docs pages that render it need no wrap, and the tool
  sites on `ToolShell` (lock, vote, stamp, pledge, agent, attest) need none
  either. `ToolShell` and `AppShell` keep their own frames (a tool's
  column, an app's sidebar). Pages that render `DocsShell` or `AppShell` stay
  outside a layout's `PageFrame`, since both draw their own frame. A
  `PageFrame` nested in another draws no second rule, but it is still one
  column too many.
- **A site's own container.** A `max-w-[75rem]` or `max-w-6xl` with its own
  `px-*` gutter → `oca-container`, or `Frame` for a framed block, so its
  content joins the axis. Until it moves, a `SectionBar` in it puts its label
  a gutter inside that container's padding (41.5px at 390, 25 plus the 16.5
  gutter, against the axis at 17.5).
  Inside a `Section`, drop it: the Section gives one, and a nested
  `oca-container` adds no second gutter (it had put content at 153.9 against
  107.5 at 1440). A framed block is `<Section framed>`, not a `Frame` inside
  a Section.
- **SectionBar.** No edit in the package's own parents: it sizes itself, so
  there is no `GUTTER` className to drop or keep (one that is there sets the
  same padding). A box a site builds itself from a border and padding, like
  ochk.app how's receipt → a `Card`, or `--oca-bar-bleed` and
  `--oca-bar-inset` set to its padding, so the bar spans it.
- **Section.** New optional `framed` (the content on the `Frame`, its
  hairlines meeting the next section's), `frameClassName`, `rule`, and tone
  `burnt`.
- **StatRow.** A site's own `[&_dd]:text-[clamp(…)]` for long values →
  `size="sm"`.
- **Compact density.** Under a tool's `density="compact"` a `Button` with no
  `size` is `sm`; pass `size` to keep another.
- **Test DOMs.** `matchMedia`, `IntersectionObserver` and `ResizeObserver`
  stubs written for `Reveal`, the halftone or docs' width reader can go: they
  run without them.
- **The sign-in and wallet radii.** `--oc-signin-radius`,
  `--oc-signin-button-radius`, `--oc-wallet-radius` and
  `--oc-wallet-button-radius` are `0`; a site that set its own keeps it.

### New entries

- `./motion`: the dot scenes, on one loop that sleeps (`schedule`), each
  still before its canvas starts and still under reduced motion. Nothing
  here is reachable from `.` or `./components`.
  - `ParticlePortrait`: a person made of dots, with callouts at
    `PORTRAIT_ANCHORS`. Points come from `bustPoints` (the default) or
    `deckPortraitPoints`, or your own via `fetchPoints`, `decodePoints` or
    `unpackPoints`.
  - `ParticleText`: a short word or numeral drawn in dots, real text
    underneath.
  - `MiniCheck`: a success moment, dots that settle into the check once.
  - `CrowdDissolve`: the crowd that dissolves as a `ScrollStory` plays.
  - `StorySwap`, two states of a headline in one place, and `watchStory`,
    the story's progress for your own scene.
  - `StackCards`, numbered cards that stack as you scroll; `Marquee`, a line
    that runs sideways and pauses on request; `DitherImage`, a dithered
    picture that comes alive under a fine pointer; `Wipe`, `Reveal`'s
    clip-path sibling.
  - `Reveal`, `ScrollStory` and `Ticker` are re-exported here, so a page
    imports its motion from one place.
- `./og`: `OgCard` takes `art` and the tones `burnt` and `brand`. `OgBento`
  lays tiles on the social sheet (`ogBentoGrid` is its grid in whole pixels;
  `SOCIAL_SIZE` is a social post's size). `ogArt` has the baked art as PNG
  data URIs for an OG route.
- `./art/*`: the baked art as files, for pages: the dither mark (plain,
  `-brand` and `-ink`) at its sizes, and the dither and halftone fields.
- `./blocks`: the product blocks, under "Blocks" below.
- `./package.json`: so a site can read the installed version.

### Foundation follow-up

- Reveal, the halftone, the iso check's tilt, docs' width reader and the
  theme's scheme listener run in a test DOM with no `matchMedia`,
  `IntersectionObserver` or `ResizeObserver`: missing reads as still, in view,
  and measured once.
- `SiteHeader` on a phone: below 420px a product word replaces the wordmark
  (still in the link's accessible name), and below 480px the CTA moves from
  the bar into the menu, where it is the full-width button. A site that hid
  its wordmark or moved its CTA by hand can drop that.
- Chrome targets are 44px at every pointer: the header's brand link, links,
  Sign in, family menu (it was 32px) and `ThemeToggle` (40px), and a footer
  column's links (35px at a desk). The legal row and a tool's protocol row are
  inline text links. They are 44px to a thumb on any touch screen and WCAG
  2.5.8's 24px to a mouse (21px before). check-layout used to measure only
  touch widths, and only a fixed list of buttons, so these were never
  measured. It now measures the 2.0 chrome at 390 and 1440.
  - The pointer decides, not the width. These rows used to drop to 24px from
    768px wide, so a tablet or a phone in landscape got desk targets. So did
    `Breadcrumbs`, `FilterChips`, `ArtifactView`'s bar buttons, `CodeBlock`'s
    copy on ink and menu items, which were 44px below 768 and desk-sized above
    it. Each now takes its 44px from `pointer-coarse`, as `HIT_32` and
    `HIT_LINK` do. A narrow window on a desk keeps the desk sizes.
    - `CodeBlock`'s copy on ink, drawn at 44px to a thumb, no longer adds
      `HIT_32`'s wider target. That target reached 6px over the Download
      button beside it.
    - check-layout measures these on a 1024 touch screen and with a mouse, and
      its 390 pass is now a touch screen.
  - Signed in, too. AppShell's phone bar has three of these controls: the
    menu button (40px before), the home lockup (36px tall) and `AccountMenu`'s
    button (42 by 40). Each is now 44px drawn. Three small controls keep their
    drawn size and get a 44px target on a touch screen, from a `::before`
    that an audit can see: `Switch` (44 by 24), `Checkbox` (20 by 20) and a
    pill `TabsTrigger` (36px tall). Each inset is measured from inside the
    control's border; measured from outside it, the targets were 42px.
    check-layout measures all six at 390 on a touch screen.
- `Button plus` with `asChild` keeps its "+": the link it renders carries it
  after its text.
- The rest of the package is square. That covers Notice, EmptyState,
  ChoiceCard, FormSection, DropZone, Panel, ListCard, KeyValueList, DataTable,
  VerifyBox, VerifyReport, ToolGrid, LinkCard, PlanCard, the docs and MDX
  tables, LoadingBlock, FloatChip and HudCard. FilterChips, CopyButton, the
  search button, meters and inline code lose their pills too.
  - `rounded-2xl` to `4xl` scale with `--radius`, so a site's own are square.
  - Still round, by meaning: status dots, a radio, an avatar, the brand art,
    an app's monogram, and the parts of a depicted device.
  - `BrowserFrame` takes `rounded-depict` and `--oca-shadow-depict`.
  - `SplitBar` draws its segments in tokens (`--oca-surface`, `--oca-ink`)
    where it hard-coded white.
  - check-render scans the source for a rounded panel or pill.
  - The last three are square as well: the meter's growth tail (it was
    `rounded-r-full` inside a square track), the search result's highlight
    (`rounded-sm`) and the chart tooltip (`0.625rem` in chart.css).
    check-render's scan is an allowlist now. Every `rounded-*` class in the
    source must be `rounded-none`, `rounded-depict`, `rounded-tile` or
    `rounded-[inherit]`. The exceptions are a dot, which is `rounded-full` on
    a `size-*` box or on the `inset-0` halo that fills one, with no padding,
    and the brand art, monogram, avatar and device frames. A stylesheet's
    `border-radius` must be a radius token or nothing. The old scan caught only
    fixed and large radii, and pills with `px` or `py`.
- `PageHero` and `Closing` sit on the Frame (82.5rem, the page's gutter, the
  hairlines from 900px), so they line up with the header and footer; before,
  they sat 52px inside it at 1440. `Section` takes `framed` for the same.
  `PageHero` takes `rule`, a hairline under it, and its `size="xl"` is the
  page's H1 at display-1.
  - `Closing`'s title is a display-2: it was set past display-1, larger than
    the H1.
  - `VerifyReport`'s title is a step under the page's H1. It was a display-3,
    the same size as `PageHeader`'s H1.
  - check-layout checks the frame line-up, and checks that the H1 is the
    largest text read on the page.
  - A framed `Section` puts its `space` inside the Frame, and takes
    `frameClassName` for more. Before, the padding sat outside the Frame, so
    its hairlines stopped 56 to 117px short of the section's edges and never
    met the header's or the next section's. check-layout checks that each
    framed section's Frame fills it.
  - `PageHero` takes `layout="s10"`, the S10 page header that ochk.app's legal
    pages built by hand. The title sits at the top of a band at least 27.5rem
    tall from 900px. From md, the lead sits at its foot on the right and the
    art (a mark) at its foot on the left, both on the frame, with their tops
    level. The lead is a left-aligned block about 38 characters wide, set
    against the right edge. On a phone the mark sits under the lead.
    check-layout measures it at 390 and 1440, including the lead's alignment.
- The ink and burnt bands re-point what a kit control raises on them:
  `--card`, `--muted`, `--secondary`, `--accent` and `--oca-surface`, each
  with its text. Before, a Card or a field on the ink band drew the paper card
  under the band's paper text. New token `--oca-burnt-card` (`#382216`).
  check-contrast holds each raised ground's text in every band, and fails a
  dark band that leaves `--card` alone.
- Card's `ink`, `burnt` and `brand` tones re-point what sits on them, as the
  band of the same name does. Before, they set only a ground and a text colour,
  so a MonoLabel or a muted line in an ink card kept the page's grey, 2.49:1 in
  light, and a secondary Button's label was 1.05:1. The re-pointing is now its
  own utility, `oca-on-ink`, `oca-on-burnt`, `oca-on-brand` and `oca-on-footer`;
  each `oca-band-*` is its ground plus that. A hand-built panel on one of these
  grounds takes the matching `oca-on-*`. SignInFrame's ink panel is an
  `oca-band-ink` now.
  - The brand and footer bands re-point their raised grounds too. On orange, a
    card stays orange with an ink hairline: in dark the page's card is ink, so
    a card's muted line on the brand band was 1.00:1. A hover on the footer
    darkens to `--oca-primary-hover`.
  - check-contrast holds every band's and every dark Card tone's pairs,
    `--accent` with its text among them. check-focus renders each ground in
    Chrome with a MonoLabel, a muted line, a card raised on it and a secondary
    Button, and holds all 35 texts to 4.5:1 in light and dark.
- The display stack reaches a fallback scaled to Inter on machines with no
  Arial, Liberation or Arimo: Noto Sans, DejaVu Sans and Ubuntu, each with
  its own size-adjust and Inter's ascent. Before Inter loads there, the
  footer's wordmark ran 79px past its frame at 1440. check-layout measures
  the wordmark on that stack, and its spread check's comment now says the
  0.05em it tests.
- `StatRow` takes `size="sm"` for values longer than a figure: a sats total
  or a short phrase (ochk.app's trust group). Before, each site set its own
  clamp on the cells. At either size, a value longer than its cell now wraps
  instead of running out. At 390 a "987,654,321 sats" ran 100px past its cell.
  check-layout measures both sizes with the trust group's values at 390 and
  1440.
- The display fallback has a face of its own for the light weight that
  every `oca-display-*` headline is set in (100 to 349, `size-adjust` 94.4%).
  One face had served 100 to 449, tuned for 400. Inter Light is about 3%
  narrower than Inter Regular, so a light headline in Arial ran 3.3% wide and
  rewrapped as Inter swapped in (ochk.app /about at 390, CLS 0.0189).
  check-layout now measures the display stack at weight 300 too.
- Under a tool's compact density, a `Button` with no `size` is `sm`: 36px
  drawn and 44px to a thumb, the height of the fields beside it. A Field's
  action no longer stands 8px taller than its input (vote /discover). An
  explicit `size` is kept.
- `SiteFooter` sets up to seven link columns in one row from 1280px. Below
  1280, the rows are as even as the width allows. A product footer with its
  three columns and the family's four (chat, vault) used to put six in a row
  and PUBLIC GOODS alone under them. Now it is one row at 1280 and 4 + 3 at
  768 and 1024. Five columns at md are 3 + 2 rather than 4 + 1. check-layout
  mounts the seven-column footer at 768, 1024, 1280 and 1440.
- `DocsShell` takes `signIn` and `cta` for its default header, the same props
  that `SiteHeader` takes. So ochk.io/docs, signed out, can show ochk.io's
  "Sign in" and its account CTA rather than an account button. check-render
  checks that both reach the header.
- `@orangecheck/app-design/package.json` is exported, so a site can read the
  installed version (`require('@orangecheck/app-design/package.json')`).

### One framed column

- The page is one framed column, as the prototype's is. The new `PageFrame`
  is the page's `main`: 82.5rem at most, with a hairline at each side that
  runs from the header's foot to the footer's top, at the viewport's edges on
  a phone. Its sections and bands, dark ones included, sit between the
  hairlines. `DocsShell` puts its body in one, so its sidebar starts on the
  header's axis and the rules run beside the sidebar and the page.
- One left axis: `oca-container` now starts its content where `Frame` does,
  the rule plus the gutter (tokens.css `--oca-frame-max`, `--oca-frame-gutter`
  and `--oca-frame-rule`). The header's lockup, a hero's eyebrow and H1, a
  `SectionBar`'s square, a section's heading and its first card share one x:
  at 1440 they had been at 108 for the header and hero and 160 for the
  sections. Reading measures keep their own max-width, and centred
  compositions stay centred.
- A section is a closed box. Its closing hairline (`Section rule`, and the
  hero, whose `rule` now defaults to true) runs from rule to rule, not from
  edge to edge. A framed `Section` and `PageHero` clip on both axes
  (`overflow: clip`, so sticky children still stick), so nothing inside
  paints across them, but for a focus ring: `overflow-clip-margin` keeps
  `--oca-focus-reach` (4px, ring-2 plus its 2px offset) past the edge, so a
  control flush with a section's foot keeps its whole ring. `--oca-shadow-depict` reaches 48px below a depiction,
  inside a hero's foot; it had reached 126px, and smudged the next band in
  chat's hero. BrowserFrame's glow stays within 3rem of the window.
- On a phone the legal row's links are 16px apart (20px from md), so the row
  still fits the narrower column.
- A `SectionBar`'s rule spans its nearest edged box, as every rule in the
  frame does: the frame between its side rules (the prototype's title-block
  label rows span the frame), or a `Card` inside its border. Its label and
  end sit on that box's axis. It takes back only the gutter its box gives:
  a container, a padded `Frame` and a `Card` set `--oca-bar-bleed` and
  `--oca-bar-inset`, while `Frame padded={false}` and `PageFrame` bleed
  0. So in the package's own parents it is right with no prop, and it never
  scrolls the page sideways. In a site's own container not yet migrated (a
  `max-w-6xl px-6`) its label sits a gutter inside that container's padding,
  41.5px at 390 against the axis at 17.5: "Migrating from 1.x" says how to
  move it.
- What a site changes for the frame is under "Migrating from 1.x": the page
  frame, a site's own container, `SectionBar` and the hero's `rule`.
- check-layout proves it on built pages at 390 and 1440: one x for the page's
  left edges, the rules continuous pixel by pixel from the header to the
  footer, each section's hairline exactly the frame's inner width, DocsShell
  at 1440 and 1920 on the header's axis with continuous rules, and nothing
  from a hero with a depiction in the next section's top rows. A 75rem
  container fails the axis checks (sections at 160 against 107.5; DocsShell's
  sidebar at 160 and, at 1920, 400 against 349). Framed sections clipped on
  the x axis only fail the closed-box check.

### One lockup and THEME_COLOR

- One lockup in all chrome: the swoosh and the wordmark, the lockup the site
  header already drew. It is now used in `SiteFooter`, the compact footer,
  `SignInFrame`, the tool header (`ToolShell`, `SiteHeader variant="tool"`)
  and `AppShell`'s bar and sidebar. They used the square app icon, so one page
  showed two lockups. The app icon stays the favicon, the app icon and the OG
  mark. A product site keeps its word after the hairline
  ("orangecheck | stamp"), and below 420px the wordmark still gives way to
  it. The sizes follow the flat lockup's larger name: 22 in the tool header,
  20 in the phone bar and the compact footer, 26 in the footer and the sign-in.
  check-render renders every chrome and fails on the app icon in any of it.
- `THEME_COLOR` (`{ light, dark }`, from `@orangecheck/app-design` and
  `/tokens`) is the page's ground, `--background`: `#eeeae6` and `#0e0c0b`. It
  is read from the same generated palette as the CSS, so a site's
  `<meta name="theme-color">` can import it instead of typing its own. Every
  site's `_document` hard-coded `#fafafa` and `#0a0a0a`, 1.x's colours.
  check-mirror holds it to tokens.css.

### Bands, chosen states and targets

- The bands hold every colour a component paints on them, not only their own
  text. A brand badge on the ink band was 2.14:1, and small orange text on it
  was 2.51:1, because `oca-on-ink` never re-pointed `--oca-accent-ink`. It now
  takes the ink eyebrow `#fb923c`, so the badge reads 6.91:1 and orange text
  8.12:1. Every band and dark or orange Card tone now also re-points:
  - `--oca-accent-ink`;
  - the page's own grounds: `--background`, `--popover` and `--oca-table-head`;
  - `--oca-surface-muted`;
  - the status colours. On ink and burnt they take the dark theme's set, as
    the new `--oca-ink-destructive`, `-success`, `-warning`, `-info` and
    `--oca-ink-status-foreground` (destructive 6.64:1 on ink). On orange and
    on the deep footer, status takes the band's own text colour, and its word
    or icon says which status it is.

  The footer's raised ground (`--card`) is a step darker, `--oca-primary-hover`.
  On the footer itself, a badge's white tint left its white text at 4.10:1.
- Dark `--muted` is `#26221f` (it was `#1c1916`). It was the same colour as
  `--oca-surface` and `--popover`, so a muted fill vanished in a drawn window
  or a popover (1.00:1). It is now 1.11:1 on them, 1.16:1 on `--card` and
  1.24:1 on `--background`, a step at least as large as light's (1.10:1).
  Dark `--oca-subtle-foreground` is lifted from `#8a837d` to `#8f8882`, so it
  keeps 4.5:1 on muted (4.52:1). **Migrating:** a site that drew muted fills
  a step up in dark by hand (chat's `bg-muted dark:bg-accent`) can drop the
  `dark:` half, since dark `--muted` is now that colour. A site that
  re-pointed orange text, a status colour or `--background` inside a band by
  hand can drop that too.
- Light `--warning` is `#9e5900` (it was `#a15c07`), so a DataTable cell in
  caution is 4.52:1 on paper (it was 4.33:1).
- The dark ink band is `#2c2927` (it was `#1c1916`), its card `#332f2d`, and its
  line `#3c3836`. It was the same colour as the window, the popover and the
  table head, so a drawn window in the band vanished. It is now at least
  1.09:1 from every page ground: 1.09 on `--muted`, 1.21 on `--oca-surface`.
  The code comment colour moves `#909397` to `#94979b`, to keep 4.5:1 on the
  lighter card. The band's red is one step lighter (`#fca5a5`), so a danger
  badge's tint keeps 4.5:1.
- The segmented `Tabs` (`look="pill"`) draws the chosen segment's ink edge as
  well as its raised fill. Card on the muted list was 1.18:1, and apart from
  its text colour that was the only sign of which segment was chosen.
  check-contrast fails any selected, pressed or current state drawn as a fill
  under 3:1 with no edge at 3:1.
- Three more chosen states now carry an edge at 3:1, as the pill tab does:
  - `AppShell`'s current page in the sidebar (card on the page, 1.07:1, with
    a 1.28:1 hairline) is ringed in ink;
  - its section switcher's chosen section (1.18:1 on the muted list) is
    bordered in ink;
  - a JSON panel's Formatted / Raw toggle (1.45:1 on the code bar) is ringed
    in the bar's subtle text.

  Menu and select items already ring their highlight in `--ring`.
  check-contrast holds that highlighted variant, and check-focus measures
  the ring on an open menu. check-layout reads every rendered current,
  selected, pressed or active element, however a script chose it. Its fill
  must be 3:1 on the ground under it, or an edge must be 3:1 on both the
  fill and that ground. This covers every page it loads, plus a states page
  in light and dark. On the build before the fix it failed on all three.
  Every page check-layout writes is now loaded through the same checks, the
  hero pages included.
- No text is under 12px. Inline code is `max(0.875em, 0.75rem)`; in a 13px
  table head it was 11.375px. The same floor now applies to the base
  `code`, `kbd` and `samp` size (`0.92em`), to a heading's `#` anchor and to
  the `sats` unit. At 12px now: `AppShell`'s count badge (was 10px) and tab
  labels (11px), a `2xs` `Avatar`'s initials (11px), and chart ticks (10px).
  check-render fails any font size under 12px in the source (8 on main).
  check-layout fails any text it computes under 12px on its pages at 390 and
  at 1440. On main that was the table-head code at 11.375px and the rail's
  labels at 11px.
- To a thumb, chrome targets are 44px wide as well as 44px tall. A short word
  in the legal row ("Terms") was 41×44 at 390 on every site using
  `SiteFooter`. At 1024 touch, the compact footer's protocol links were 27 to
  37px wide. Now these get `min-w-11` under a coarse pointer, with the label
  centred, so a mouse sees no change:
  - the legal and protocol rows;
  - breadcrumbs;
  - `FilterChips`;
  - `SiteHeader`'s nav.

  `DocsShell`'s rail rows were 36px tall to a thumb and are now 44. The legal
  row's gap is 16px on a phone, so the family footer stays within its 600px.
  check-layout measures both axes of every header and footer control at 390
  touch, the inline rows at 1024 touch and the docs rail at 1280 touch. On
  main it failed on "Terms" at 41.
- A drawn window or phone is told from its page by an edge at 3:1, not by
  its fill or a shadow. `BrowserFrame` (both variants) and `PhoneFrame` take
  `border-input`, the field edge: 3.12:1 on paper and 3.61:1 on night. Before
  this, a paper window was white on paper (1.20:1) and the default window's
  hairline was 1.28:1. Every band now re-points `--input`, both a field's edge
  and a window's: to the band's subtle text on ink, its quiet text on burnt,
  ink on orange and white on the footer. On the lighter dark ink band the old
  edge would have been 2.67:1. check-contrast holds every depiction frame in
  the package against the page, each band and each Card tone (65 failures on
  main), and each band's `--input` on its ground.
- check-contrast reads the components. It checks every text and ground named
  in a component's class strings, a badge's `color-mix` tint included. It
  checks them on the page, in every band and in every Card tone, in light and
  in dark. A status dot or other mark drawn as a fill must reach 3:1, and
  `--muted` must stay apart from every surface it is drawn on. On 2.0.0-pre at
  f642df4f it found 142 failures.

### More 44px targets

- More targets reach 44px to a thumb, in both axes. A fine pointer still
  gets them at their drawn size.
  - The underline tabs (`Tabs look="line"`) take `min-w-11` under a coarse
    pointer, with the label centred. On btc's desk "DCA" was 32×44 and
    "Paper" 41×44.
  - `SignInFrame`'s lockup and "Back to home" reach 44px through a `::before`
    (the `HIT_LINK` that `TextLink standalone` uses), so the header keeps its
    height. They were 27 and 23px tall.
  - `AppShell`'s sidebar lockup gets the same treatment. The sidebar's page
    rows and section switcher are 44px tall under a coarse pointer, and the
    rail's icons are 44 square. On a tablet they were 24, 36, 32 and 40.
  - check-layout loads each shape on a touch screen and asks that every target
    is hit from 21.5px out in each direction. That is 390 and 1024 for the tabs
    and the sign-in header, 1024 for the sidebar and 768 for the rail. It also
    checks that a mouse gets the drawn sizes. On main 15 targets failed: four
    at both 390 and 1024, all five in the sidebar and both rail icons.
- The rail's current page is drawn in ink, as the sidebar's row is. It was
  card on the page with a hairline, at 1.07:1 and 1.28:1. check-layout's state
  rule found it once the rail page was loaded.

### Tokens (`tokens.css`, `appColors`)

- Light: paper `#eeeae6` canvas, `#f5f2ef` cards, `#e4e0dc` sunken, ink
  `#161412` text, soft `#5e5852` secondary text and subtle `#68615a`. Dark:
  night `#0e0c0b` canvas, ink `#161412` cards, paper text.
- `--primary`, the page CTA, is deep `#c2410c` with white text (5.18:1); it
  hovers to `--oca-primary-hover` `#9a3412`. `--brand` is orange `#f97316`
  with ink text; white on orange is never used. `--ring` is deep in light and
  orange in dark. `--oca-ring-on-fill` (ink) is the ring on an orange or deep
  fill.
- `--oca-accent-display` is ember `#dc531c`, for display sizes, bullets and
  numerals. Small orange text is `--oca-accent-ink` `#9a3412`.
- New: `--oca-surface` and `--oca-surface-foreground` for the product
  surface (fields, tables, receipts, mock screens): white in light, `#1c1916`
  in dark. `--oca-surface-muted` is its secondary text (`#5e5852`, dark
  `#a39d97`), which a band re-points with the surface. The bands are new too: `--oca-burnt*` (the dark brown stage),
  `--oca-footer*` (the deep footer), and `--oca-burnt-line` and
  `--oca-brand-line`.
- Status colours are re-tuned for paper: `--destructive` `#b21d26`,
  `--success` `#157a3a`. The first chart colour is `#e0520b`; the neutral is
  `#86817b`.
- `appColors.brand`: `orange` `#F97316`, `orangeLight` `#FB923C`,
  `orangeDeep` `#C2410C`, `ink` `#161412`, `inkCard` `#1C1916`. **Migrate** a
  site that hard-codes a hex beside these: read `appColors` instead.
- Overlay shadows are warm ink. There are new `--oca-shadow-depict` and
  `--oca-glow` for a depicted product.

### Shape

- `--radius` is `0`: chrome, controls, cards, panels, badges and fields are
  square. `rounded-sm` and `rounded-md` floor at 0; `rounded-xl` scales with
  the radius, so it is square too. Depictions take `rounded-depict` (12px, a
  mock screen) and OG/social tiles take `rounded-tile` (24px). Avatars,
  radios and status dots stay round.
- **Migrate** a site's own `rounded-full` or `rounded-[…]` on chrome or
  controls to square, if it wants to match. Nothing breaks if it doesn't.
- The sign-in ceremony and the wallet picker go square through their
  variables (`--oc-signin-radius`, `--oc-wallet-radius` and the button radii).

### Type

- Display type is Inter 300, never below 24px: `oca-display-1` (2.75 →
  4.75rem), `oca-display-2` (2.25 → 3.75rem), `oca-display-3` (1.75 →
  2.5rem). The H1 is the largest heading on every page.
- New utilities: `oca-numeral-display` (the large ember numeral), `oca-stat`
  (a stat grid's figure) and `oca-label` (JetBrains Mono 12px, uppercase).
  `oca-numeral` keeps its old meaning, the small step number.
- `oca-eyebrow` is now the mono label with its 7px ember square. An existing
  eyebrow changes look and needs no edit. `oca-lead` is 1.125 → 1.375rem and
  `oca-body` 1rem/1.55.

### Motion

- The hero title and lead are readable at first paint: they rise without
  fading, and no entrance blurs.
- New custom properties: `--oca-ease-out`, `--oca-ease-glide`,
  `--oca-duration-quick/-base/-slow/-reveal` (200/300/500/1000ms),
  `--oca-stagger-centre` (40ms) and `--oca-stagger-list` (60ms). Tailwind
  gets `ease-oca-out` and `ease-oca-glide`.

### Primitives

- `Button`: square. `primary` hovers to the darker deep. `secondary` is the
  outlined button, transparent with an ink edge. `brand` lightens on hover.
  New `plus` prop: the trailing "+" that turns 90° on hover and press. Sizes
  keep their 44px targets.
- `Card`: square, with new tones `paper`, `white`, `burnt` and `brand`.
  `default`, `sunken`, `ink` and `outline` are unchanged in name.
- `Accordion`: new `variant="rule"` (hairline rows and a "+" that turns into
  "−"). The default is still the framed card.
- Fields (`Input`, `Textarea`, `Select`, `Checkbox`, `Switch`), `Badge`,
  `Tabs`, `Dialog`, `Sheet`, `Popover`, `Tooltip`, `DropdownMenu`, toasts and
  `QrCode`: square. Fields sit on `--oca-surface`.
- `HudCard`'s ground is the background at 90% (it was 85%), so its soft text
  clears 4.5:1 over any scene.

### Components

- New: `MonoLabel` (the one eyebrow), `Frame` (the 82.5rem framed column,
  hairlines at its edges from 900px), `SectionBar` (a mono label at each end
  of a hairline) and `StatRow` (the hairline stat grid). PLAN's `Label` is
  `MonoLabel`, because `Label` is the form field's label.
- `Eyebrow` renders `MonoLabel`; `onInk` still works.
- `Faq` defaults to `variant="rule"`. **Migrate**: pass `variant="card"` to
  keep the framed panel.
- `PageHero` takes `ground`: `paper` (default), `ink` or `brand`.
- On a phone `PageHero`'s actions stack full width, in DOM order; from
  640px they sit side by side at their own widths. `Closing`'s actions
  follow the same rule, with the same classes; on a phone they used to wrap
  at their own widths, 178 and 262 of 357px at 390. A single action goes
  full width on a phone too, as ochk.app home's closing link does (357 of
  357px at 390). **Migrate**: drop any full-width class a site put on
  Closing's buttons (chat's `max-sm:w-full`).
- `Section` takes tone `burnt` and `rule` (a hairline under it).
  Its `ink`, `burnt` and `brand` bands now re-point `--foreground`,
  `--muted-foreground`, `--oca-subtle-foreground` and `--border`, and
  `burnt` and `brand` also re-point the accent and the ring. Text and
  hairlines inside a band read in its colours with no props.

### Chrome

- `SiteHeader` (`site`): its row is the frame. It is 82.5rem wide and 68px
  tall from 900px, with a hairline under it. The brand is the flat check
  and a 21px wordmark (`Lockup variant="flat"`), and the links follow it,
  28px apart. New props, both optional:
  - `signIn` (`true`, or `{ label, href }`) draws "Sign in".
  - `cta` (`true` for the registry's "Get an account" to the family
    sign-in, or `{ label, href, pending, reserve }`) draws the deep,
    full-height CTA flush to the frame's right rule, with the turning "+".
    While `pending` the CTA keeps its box, shows and names nothing, and takes
    no focus. `reserve` sizes it for the labels it may take, so the swap
    moves nothing.
  - Below 900px the links, Sign in and a full-width CTA move into a paper
    sheet that marks the current page. They used to move below 768px.
  - The `tool` header keeps md and its lockup. An active external link
    carries `aria-current` too.
- `Lockup` takes `variant`: `icon` (default, the app icon) or `flat` (page
  chrome).
- `SiteFooter`: deep orange ground in the 82.5rem frame, with mono column
  heads. The giant lowercase wordmark stands alone, without the mark:
  "orange" and "check" at 15vw, set to the frame's edges. Its letters rise
  from the seam outward the first time it is seen, and stay still under
  reduced motion. The `signature` prop keeps its name. The legal row's line
  reads "© <year> orangecheck".
- New utilities `oca-band-ink`, `oca-band-burnt`, `oca-band-brand` and
  `oca-band-footer`. Each is a ground plus re-pointed text, hairline, accent
  and ring tokens, so anything on it reads in its colours: an outline
  `Button` on orange is ink. `Section`'s band tones and the footer use them,
  and check-contrast holds each band's text and ring on its ground.
- `AppShell`, `DocsShell`, `ToolShell` and the family menu keep their
  layouts and go square.

### Blocks (`./blocks`, new)

A new entry, so a site that uses none of them pays nothing. Words are
props; the defaults are neutral placeholders ("Label", "Value") a site
replaces with its own copy, so a missing prop shows nothing untrue.

- `SignInDemo` (and `signInDemoSteps(copy)`): our sign-in played on a
  made-up app in a paper `BrowserFrame`: the app's own sign-in with its
  other ways in, then the email and the code under one step, then "You're
  in" with what it took. A step holds one or more screens. It plays only
  while a third of it is on screen in a shown tab, plays through once and
  rests. The first press, key or focus stops it for good; the step buttons
  then drive it, and each step is said once. Nothing is said while it
  plays. "Try again" (a real button, `tryAgain`) plays it from the start;
  at the end the cursor rests on it, and there is no cursor at all under
  reduced motion.
  Under reduced motion it shows the first step with the buttons. `success`
  is a render prop (a MiniCheck). Every string is in `copy`.
- `Slider` (also in `./primitives`, so the root entry carries it, and
  Radix's slider with it, in `index.js` too): Radix's, square, its value in
  words through `valueText`. The thumb's own box is the 44px target, with
  the 18px square in its middle; the track and the ticks are inset by half
  a thumb, so the square, the fill's end and a tick meet at every value.
- `CostDemo`: two sliders step through the bars an app can set (`amounts`,
  `dayStops`), in the site's words (`amountText`, `dayText`, and the short
  ticks `amountTick` and `dayTick`). One total for a crowd of accounts
  (`cost`, the site's own function), a real person's verdict that follows
  the bar (`labels.personBody(bar, passes)`; badges "Gets in" and "Under
  this bar", ruling 11), and a line under the total (`labels.farmBody(bar)`).
  Once a change settles the total is said, and the verdict with it when the
  person crossed the bar (`labels.costSaid`, `labels.verdictSaid`). The
  crowd is one element with one sweep per change, none under reduced
  motion. `id`, `role` and `aria-label` reach its root. `costText(sats)` is
  the total's own formatting, exported for a site's copy: BTC once it reaches
  a hundredth of one, sats below that, as `{ value, unit }`.
- `ReceiptCard`: `facts` (when, paid to, pricing) above mono rows whose
  amounts line up on the decimal point; an amount may be any node (a struck
  original beside the new one). The split is one bar, each share in its
  percentage or its own `value` ("192 sats"). Secondary text is the new
  `--oca-surface-muted` token, which no band re-points. `id`, `role` and
  `aria-label` reach its root.
- `StepPath`: drawn on view, still under reduced motion, including after
  hydration (the server's answer is "not still", and the line used to stay
  hidden). The end labels run inward from their node and every label wraps
  inside the path's own box, from 320px up.
- `BentoGrid`, `BentoTile` (paper, white, ink, burnt, brand; a numeral, a
  halftone in a strip its words keep clear of).
- `DitherMark`: the baked two-tone dither of the mark (`./art`), the ink top
  face on a light ground, the peach one on a dark ground, and ink alone on
  brand orange (`ground`: `light`, `dark`, `brand`, or `theme`, the default,
  which follows the page). It is
  PNG only: for 1-bit dither the AVIF is 5 to 12 times the PNG at every
  size, so an AVIF would only cost bytes. The PNGs are inlined as data URIs,
  so it needs no asset pipeline: 0.7 KB of HTML at `sm`, 1.8 KB at `md`,
  2.7 KB at `lg`, 3.4 KB when a class sizes it with `sizes`, and twice that
  with `ground="theme"`. `size` is 120, 240 or 480px, each drawn from the
  art's own 1x and 2x; the image keeps its 2:1 box, so nothing shifts as it
  loads. The widths changed from the placeholder's 96/192/384. Its nine
  PNGs are 6.0 KB of the ./blocks entry gzipped (check-budget keeps the
  entry under its ceiling).
- The window, the receipt and each tile keep their own colours inside a
  band; the step list, the slider and the path take the band's.

### Data parts

- `SplitBar`, `StatGrid`/`StatCard`, `KeyValueList`, `DataTable` and
  `CodeBlock` go square. A grid's stat cards become hairline cells with a
  mono label over a light figure that sizes to its cell. Table headers,
  phone-card keys and the code caption take the mono label. No prop changes.
- `BrowserFrame` takes `variant="paper"` (the product surface, the 12px
  depiction corner, the depiction shadow), `glow` (the orange light behind
  it) and `url={null}` (no address). The default look is unchanged.

## [1.29.3] — 2026-10-29

- `SessionAccount`'s "still signed in" notice goes once the account menu opens
  again, as `@orangecheck/design`'s and `@orangecheck/ui`'s menus drop theirs.
  `AccountMenu` takes `onOpenChange`, and `SessionAccountView` passes
  `onMenuOpenChange` to it.

## [1.29.2] — 2026-10-29

- `SessionAccount` signs out through auth-client's `trySignOut()` when it has
  one (2.41.0 and later). A sign-out the auth host refuses keeps the account
  menu and says "Couldn’t sign out. You’re still signed in; try again." under
  it. `SessionAccountView` takes `signOutRefused` to say the same.

## [1.29.1] — 2026-10-27

- The family registry's line for chat reads "Encrypted messages to a Bitcoin
  address or an orangecheck account." It covers both ways to sign in to
  OC Chat: a Bitcoin address, and an orangecheck account without one.

## [1.29.0] — 2026-10-26

- A `HashChip` link (`href` or `explorer`) is a 44px target on a touch
  screen, at least 44px wide for a short value. A pseudo-element draws the
  target around the text, so the line keeps its height and a mouse sees no
  change. Before, the link was its text's height, 24px. A site that grew the
  link itself (`[&_a]:min-h-11`) can drop that when it bumps.
- `TextLink` takes `standalone`, for a link that is not part of a sentence,
  such as one after a "·" in a line of facts: on a touch screen it is a 44px
  target drawn the same way, and its line keeps its height. A link in a
  sentence leaves it off.
- check-layout measures a HashChip link, long and short, and a standalone
  TextLink beside one in a sentence, at 390 and 1440.

## [1.28.0] — 2026-10-26

- A bordered `Button` (`secondary`, `onInkOutline`) in `sm`, `icon` or
  `icon-sm` is a 44px target on a touch screen again. The target is drawn
  from inside the border, so the 1px border took 2px off it: a small
  secondary button reached 42px (run 10). The bordered variants set
  `--hit-b`, and each size adds it back. Nothing changes to a mouse.
- check-layout measures a bordered `sm`, `icon` and `icon-sm` button too.
- `wordFor(map, code, fallback)` in `./format`: what a map says for a code
  from outside the app, a server's reason or a link's fragment, read from
  the map's own keys only. `constructor`, `__proto__`, `toString` and a code
  nobody mapped give the fallback, never what a plain lookup returns (a
  function, an object). check-format asserts each, and a known code.

## [1.27.0] — 2026-10-26

- `LoadError` takes `rows`: the rows of the LoadingBlock it replaces. It
  holds at least their height, so nothing under a failed read moves while
  the notice fits (two rows are 140px; the offline notice is 157px at 390).
  0, the default, holds none and leaves the notice unwrapped, as before.
- `LoadingBlock` holds at least its rows' height when it times out; the line
  under it moved up when the shorter notice took the rows' place (131px at
  1440 for three rows). The notice now sits in that box, so a flex-item
  class passed as `className` no longer reaches the parent's flex layout.
- check-layout asserts that a failed read and a timed-out one move nothing
  at 390 and 1440; check-dom that `rows` holds the notice in a box with a
  min-height and that without it the notice is unwrapped.

## [1.26.0] — 2026-10-25

- `LoadError` (components): a read that failed, as a danger notice with its
  title, why, and Try again when the page passes `onRetry`. ochk.app wrote it
  three times and cosign once (`LoadFailed`); each adopts this one.
- check-dom asserts the notice, the callback, and no button without one.

## [1.25.0] — 2026-10-25

- `CopyButton` speaks through the page's one polite live region, made by the
  design system the first time a copy button mounts, in place of a region
  inside every button: ochk.app's audit log carried 670. `announce(message)`
  (primitives) says a short status the same way; the same words twice are
  said twice.
- `ChoiceGroup` takes `error`: shown under the group, which names it with
  `aria-describedby` and is marked invalid. A page's own message beside the
  group was not tied to it.
- `AppShell` (sidebar) puts the desk's account bar before the sidebar in the
  page, so Tab reaches it first, the skip link still first of all. It draws
  where it did: a grid from lg, the sidebar sticky beside it.
- check-dom asserts the one region, the words and the group's error;
  check-focus the Tab order; check-layout that the account bar and sidebar
  draw where they did.

## [1.24.0] — 2026-10-24

- `useRefusals()` (primitives): a refused submit said on its fields rather
  than in a toast that fades. `refuse({ name: 'Add a name.' })` puts each
  message under its `Field`, marks the control invalid, moves the cursor to
  the first and returns true; typing in a field clears its message. ochk.app's
  forms refused an empty field with a toast that named no field and was gone
  in seconds.
- check-dom asserts the messages, the invalid marks, the cursor and the clear.

## [1.23.0] — 2026-10-24

- `AppShell`'s lockup links are named by the lockup they show, then "home",
  in place of an `aria-label="Home"` that didn't contain the visible name
  (axe label-content-name-mismatch, on every signed-in page of ochk.app).
- `AppShell`'s phone bar and the desk's account bar are `header` landmarks,
  so the bar, the lockup and the place strip are in one.
- `Pagination`'s default name is "Pagination", apart from the shell's own
  "Pages" navigation; a page that passes `label` is unchanged.
- `SignInFrame`'s skip link says "Skip to content": the frame also holds
  consent and error screens.
- check-shell asserts the lockup names, the header and the pager's default.

## [1.22.0] — 2026-10-24

- `ToolShell`'s body is at least a window tall under the header, so a tool
  page's footer starts below the fold. A page whose content arrives after the
  first paint pushed a footer in view out of it: 0.061 to 0.079 of layout
  shift on pledge's `/p/<id>` at 390 and 1440. A short page's footer is now
  one scroll away.
- check-layout asserts a short tool page's footer starts below the window.

## [1.21.0] — 2026-10-24

- `AppShell`'s place strip shows on phones in every state, beside the tab bar
  too. An app whose sections resolve after the first paint (ochk.app, for an
  account that builds or operates) grew the strip then, a 0.054 layout shift
  at 390 px.

## [1.20.0] — 2026-10-24

- `FontPreloads` renders nothing. The font preload delayed first paint by 118
  to 162 ms on stamp, vote, agent and the docs (paired runs, 23 of 23), and
  without it the font swap moves nothing: CLS stayed at or under 0.0001 on 28
  of 29 pages across the 15 sites that rendered it, with the swap exercised.
  The export stays, so a `_document` that mounts it keeps building; remove it
  when convenient. `FONT_FILES` is unchanged.
- check-next asserts the built page carries no font preload.

## [1.19.0] — 2026-10-24

- The mark's geometry and colours come from `@orangecheck/mark`, the
  dependency-free package integrators draw it from, so the family and every
  "Sign in with orangecheck" button show one mark. `Mark`, `AppIcon`,
  `Lockup`, `MARK_FACES` and `MARK_POINTS` are unchanged. The split ESM build
  carries it inside, like Radix; the CommonJS build depends on it.
- Stories: "Sign-in button" on design.ochk.io, with the integrator button
  (`@orangecheck/me-client/react`) in three hosts' styles, orangecheck's own
  themed button, and the mark's variants and sizes.

## [1.18.1] — 2026-10-24

- `SessionAccount` under a session provider returns to the page on a
  server-rendered page too. The provider builds its sign-in URL from the
  window as it renders, so the browser's first render named the page while
  the server's HTML did not, and React keeps the server's `href` on a link it
  hydrates: the docs header linked a bare `https://ochk.io/signin`. The page
  is now left off until the browser knows it, then set.
- check-focus renders the three in Node, hydrates that HTML in Chrome with
  the session signed out, and reads each link. It fails on 1.18.0.

## [1.18.0] — 2026-10-24

- "Get an account" signs a person in on ochk.io and brings them back to the
  page they started on. `GET_AN_ACCOUNT.href` is `https://ochk.io/signin`, not
  ochk.app's; `AccountCta`, `SessionAccountView` with no sign-in given, and
  `SessionAccount` (the session's sign-in URL too) add `return_to=<this page>`
  in the browser, and follow a route change. The fragment is never sent.
  ochk.app passes its own sign-in and is unchanged.
- `useFamilySignInHref()` (from `/chrome`) is that address, for a site's own
  sign-in link; `useSignInHref` moves beside it and is unchanged.
- The Protocol and Docs page stories draw `AccountCta` and `SessionAccount`
  instead of a hand-written ochk.app link.
- check-focus mounts all three signed out on a page with a query and a
  fragment, then moves the page: each link must return to the page, without the
  fragment, both times. It fails on 1.17.2.

## [1.17.2] — 2026-10-23

- A theme switch styles the content of a closed `<details>` while transitions
  are still off. Chrome styles that content only when it opens, so a footer
  accordion opened before a switch and again after it faded its links.
- The provider stills a change of the system's mode only while the page
  follows the system. With a mode picked, or a `forcedTheme`, the system's
  change is not the page's, and nothing is put in.
- check-focus opens and shuts a `<details>` before a switch, then opens it
  again: its link must not fade. It also flips the system's mode with a mode
  picked: no style may go in. Both fail on 1.17.1.

## [1.17.1] — 2026-10-23

- The system turning dark (or light) while a page is open changes the colours
  at once too, as the old `disableTransitionOnChange` did. `ThemeToggle` stills
  only its own switch; next-themes applies a system change itself, so on the
  1.17.0 sites (vault's links, rechrome-cosign) colours faded there. The
  package's `ThemeProvider` listens for the system's change ahead of
  next-themes and stills transitions around it.
- check-focus turns the emulated system dark under the provider beside a
  swatch with a 700ms colour transition: no transition may run, and the
  stilling style must be gone after. It fails on 1.17.0.

## [1.17.0] — 2026-10-23

- `ThemeProvider` (from `/chrome`): next-themes as the family sets it, the
  class on `<html>` and the system's mode until someone picks one, without
  `disableTransitionOnChange`. next-themes applies the theme on every mount,
  and with that option put a page-wide `transition:none` stylesheet in and took
  it out, two whole-document style recalculations on every load: on ochk.app/
  at 390 with a 4x slower CPU, about 3,200 elements and 120-140 ms each. With
  only that stylesheet held back, TBT went from 682 to 310 ms there (5 runs,
  medians) and from 301 to 104 ms on ochk.io/. Every family site set the
  option; swap the provider, or drop the prop.
- `ThemeToggle` stills transitions for the switch a person makes, so colours
  still change at once rather than fade, and only then. `useTheme` (from
  `/chrome`) is next-themes' with that `setTheme`, for a site's own switch
  (ochk.app's account menu).
- The halftone was the suspect and is not the cause: its frames take 1 to 13
  ms on that profile, and drawing nothing left TBT where it was.
- check-focus mounts the provider and counts the style elements it puts in,
  and switches the theme, by ThemeToggle and by a button on `useTheme`, beside a
  swatch with a 700ms colour transition: no transition may run, and the
  stilling style must be gone after. The switch
  check fails on 1.16.4, and the mount check fails with the option set.

## [1.16.4] — 2026-10-23

- A keyboard focus inside a sideways scroller (a docs table, a code block, a
  tab bar) is brought all the way in. The browser leaves an element that is
  partly visible where it is, so Shift+Tab back onto a docs table's first
  links, scrolled right, showed only a sliver of the link and its ring
  (agent-core's VerifyFederationDelegationInput at 1440). `ScrollFade` now
  scrolls it clear of the edge fades, for keyboard focus only.
- check-focus walks Shift+Tab back through a docs table scrolled so its links
  show only their right part, and holds every link and its ring inside the
  table's box. It fails on 1.16.3.
- The README gives Inter's ch in em at each text size, for a site moving a
  measure off ch. check-layout's ch guard reads the stories too, and
  `max-w-prose` (65ch) and inline `'Nch'` styles; the Home story's headline
  measure is in em, as ochk.app's now is.

## [1.16.3] — 2026-10-23

- `SignInFrame` holds still while the ceremony mounts. The form column is
  top-aligned: centred, the title rose by half of whatever the ceremony grew
  (ochk.io /signin signed out measured CLS 0.231 at 1440). The ink column is
  one screen tall and pinned, so its art no longer re-centres lower when the
  form outgrows the window.
- `ThemeToggle` is 44px to a thumb, as Button's icon size; a mouse keeps the
  40px button. It no longer shrinks in a crowded row (18px wide in a flex row
  with no `shrink-0`).
- Swagger UI's small controls (the collapse arrows, the operation lock, the
  models toggle) are at least 24px at every width; the phone rule still makes
  them 44px. They were 20x20 (the lock 30x20): the preflight takes away the
  button padding Swagger relies on. The info block's links are padded to 24px
  without moving a line.
- check-layout grows a ceremony past the window and holds SignInFrame's title
  and art to within 1px, and reaches the theme switch from 22px off its
  middle; check-swagger asserts the 24px floor before the phone rule and the
  info links' padding. Each fails on 1.16.2.

## [1.16.2] — 2026-10-22

- The fallback faces set text at the webfonts' widths, so the swap to Inter
  and JetBrains Mono moves no line. Code was the worst: the mono fallback was
  scaled to 133%, though JetBrains Mono and Courier New share one 0.6em
  advance, so every code token ran a third wider until the font came. On the
  docs that reflowed paragraphs at first paint (CLS 0.10 to 0.13 on /me/api
  and /stamp/envelope). It is no longer scaled.
  - Inter narrows about 9% from 14px to 32px as optical sizing follows the
    size, and widens with weight, so one Arial face could not match it. Text
    has faces measured at 16px, and display type (`--oc-font-display`, the
    `oca-display-*` styles) faces measured at 32px and up, each weight band on
    its own Arial cut. Prose at 15 to 17px is within 0.75% of Inter (was up to
    1.9%), display type within 0.1% (was 9.8%), bold within 0.1% (was 1.7%),
    code within 0.02% (was 33%). Line heights are unchanged.
  - With the late-arriving mono font held back, as the docs load today, both
    pages go from 0.10 to 0.13 to 0 at 1440 and 390 in Chrome. When Inter
    itself paints late, one /me/api paragraph at 1440 can still move a line:
    0.5% at 17px is more than that paragraph's slack.
- Closing's fine print and `Acknowledgement` set their measure in em, not ch.
  A ch is the face's 0, which the fallback draws 6% narrower than Inter's (12%
  at display sizes), so a measure in ch narrowed until the font came and its
  text moved at the swap. Sites with a heading or paragraph in `max-w-[Nch]`
  move the same way.
- A small field (`Input`, `SelectTrigger`; a tool's compact density picks it)
  is 44px tall on a touch screen, as the buttons are to a thumb. A mouse keeps
  36px. pledge /create's attestation id was 36px at 390.
- SiteFooter's doc says what the 600px phone budget holds: the whole footer,
  fine print and meta included.
- check-layout measures each fallback stack against its webfont (prose at 15,
  16 and 17px and in four weights, display type at 32, 48 and 76px, code at
  14px), refuses a measure in ch, and measures small fields to a thumb and a
  mouse. All three fail on 1.16.1.

## [1.16.1] — 2026-10-22

- A message to sign, selected by hand and copied, is the exact bytes, its
  final line feed included. Copy took them already, but a hand selection lost
  the last LF in Chrome, so a signature made from it failed against a message
  that ends in one (ochk.io's sign-in, link and sudo statements; vault's and
  lock's signing pages). `CodeBlock` keeps the final newline in its markup
  (Firefox copies it from there) and, when a selection covers every line of
  the block, puts the exact source on the clipboard (Chrome drops a block's
  last newline from a selection). A part selection copies as the browser
  would. Nothing visible is added, and the signed format is unchanged.
- check-focus selects a message ending in LF by hand (a range, a drag), copies
  it at 390 and 1440, and compares the clipboard to the exact bytes; a part
  selection copies untouched, and the newline draws no extra line. It fails on
  1.16.0.

## [1.16.0] — 2026-10-21

- `ListRow stackBelow="sm"` (or `"md"`): below that width the row's end
  (`trailing`, `actions`, `action`) always sits under the title, which keeps
  the row's whole width. For a title that is one long token: a bc1q address,
  an npub, an id. On attest /airdrop at 390 a 62-character address wrapped to
  three lines in about 145px beside its badge, because 9rem of text and a
  badge fit; now it takes two lines across the row and the badge sits under
  it. From that width up the row is as before.
  - A status badge belongs in `trailing`, not `leading`. `leading` is the
    row's picture and stays beside the title.
- check-layout sets a 62-character bc1q title with a 110px badge at 390 (two
  lines at most, the full width, the badge under it, lined up) and at 1440
  (no change against the same row without the option). It fails on 1.15.3.

## [1.15.3] — 2026-10-21

- A docs heading's "#" anchor is 24px to press: a target drawn around it, so
  the heading's line does not grow. It was 23px (ochk.io/docs, 1 to 14 a page).
- Breadcrumbs' links are 24px tall from sm too (44px on a phone, as before).
  They were 21px at 1440.
- check-layout holds both on an SDK-shaped page at 390 and 1440, failing on
  1.15.2.

## [1.15.2] — 2026-10-21

- A link in 13px text (an ApiTable's description) was 23px to press: 1.15.1's
  0.25em of padding is short of 24px below 14px. The padding is now what the
  text's own 1.21em lacks of 24px, and never under 0.25em. check-layout holds
  a 13px link and fails on 1.15.1.

## [1.15.1] — 2026-10-21

- A docs heading that is one long identifier breaks rather than widen a
  phone. Five SDK pages (/sdk/agent-core/functions/
  federationDescriptorCanonicalMessage and four more) ran 15 to 55px past the
  screen at 390. Every level, h1 to h4, since member names sit in h2 and h3
  too.
- `TextLink`, and the MDX in-page anchor, are 24px or more to press: padding
  above and below the inline link grows its hit area without moving its line.
  "Defined in" links and list links were 20px, table-cell links 17px.
- The Inter and JetBrains Mono fallback faces also find Liberation and
  Arimo / Cousine, Arial's and Courier New's metric twins. A machine with no
  Arial (most Linux) fell to a wider face, and a tool site's header moved
  3-5px when Inter arrived.
- check-layout holds all three, failing on 1.15.0: the headings and links on
  an SDK-shaped page at 390 and 1440, and the fallback's width within 2% of
  Inter's on a machine that has Arial or a twin.

## [1.15.0] — 2026-10-21

The family UI audit's third run, and two looks ochk.app lost when its home and
admin cards became package parts.

- A code block's scroll area draws its focus ring inside its own edge. The
  ring was outside it, and the block's rounded, clipped frame cut it away
  (stamp /playground, ochk.io /lock). Any ScrollFade gets the same.
- A tab's panel, which Radix puts in the Tab order, draws a ring when reached.
- `AppShell` opens with "Skip to content", as ToolShell does. ochk.app /me and
  vault /vault took 8 to 11 stops to reach the page. A site that passes its
  own header with a SkipLink in it (chat's) drops that one.
- `SkipLink` moves focus to its target itself. A page that handles its own
  hash (the Swagger pages) left focus on the link.
- A focused control is never left under a sticky bar: the page keeps
  `scroll-padding-top` the height of the shell's bars (a tool's, the site's,
  an app's phone bar, the docs' section bar on a phone). The bars carry
  `data-oca-sticky`.
- `ListRow size="lg"`: a step to read rather than a row to scan, as ochk.app's
  home had it. The value at 1.125rem, the line over it at 0.875rem, 20px of
  room above and below with a padded card's at the ends, the action beside
  the text and centred on it from sm (under it on a phone), and hairlines
  inset to the text.
- `Card flush`: a ListCard inside runs to the card's edges, its rows lined up
  with the card's own text, and as the first or last part it takes the card's
  padding there. No card inside a card (ochk.app's admin health and ledger
  cards lost 24px a side to it at 390). Card's padding is also a variable,
  `--oca-card-pad`, and ListCard carries `data-oca-list`.
- Checks that fail on 1.14.2: check-focus (a code block's ring inside its
  frame, a panel's ring, AppShell's and a hash-handling page's skip link, a
  control reached by Shift+Tab never under the bar, at a desk and on a
  phone) and check-layout (ListRow lg's type, room, inset hairlines and
  action at 390 and 1440; a flush card's list at its edges).

## [1.14.2] — 2026-10-21

- `failureText` reads a code chunk that would not load (webpack's
  `ChunkLoadError`, Next's "Loading chunk … failed", a CSS chunk) as a
  request with no answer: offline, or an old tab after a deploy. agent's
  inspector showed the caller's fallback, "not valid JSON", for it.
- `hotkeyBlocked(e, { mod })` and `useHotkey(keys, handler, { enabled, mod })`
  in `./primitives`, as site-lock specified. A page shortcut does not run when
  the key was handled or is composing text; when Ctrl, ⌘ or Alt is held
  (Shift is fine, "?" needs it); in a text field, a select, an editable or a
  textbox-like role; or inside an open dialog, menu, listbox or popover, or
  with focus on the page under an open modal. A `mod` shortcut (⌘K) needs ⌘
  or Ctrl without Alt, and runs from fields and layers. `useHotkey` matches
  `e.key` exactly, prevents the default of a key it handles, and keeps the
  newest handler without re-listening. vault and agent can drop their own.
- `SearchDialog` uses them: "/" no longer opens search over an open menu or
  popover (ochk.io/docs' sites menu), and ⌘K still toggles it from its field.
- `ListRow`: a wide end no longer squeezes the text. The text and what follows
  it (`trailing`, `actions`, `action`) share a wrapping line: the end stays
  beside the text while the text keeps 9rem and drops under it, lined up with
  it, when not. At 390 a 210px end left attest's title 70px; it now has the
  row. `actions` are part of that line rather than laid over the row's end,
  so a wide group no longer covers the text either. A row with controls of
  its own makes its title the link, stretched over the row; a row without
  stays one link around everything.
- check-focus asserts a dialog's opener has focus within a frame of the
  dialog leaving (it does; chat's lag is not the package's).
- Checks that fail on 1.14.1: check-format (chunks), check-dom (17 cases of
  hotkeyBlocked, useHotkey, SearchDialog's "/"), check-focus ("/" over a real
  open menu), check-layout (a 210px end in trailing and in actions at 390).

## [1.14.1] — 2026-10-21

- `ListRow`'s text `action` lines up with the row's text on a phone whatever
  the picture's size. 1.14.0 indented it past a 44px Avatar, so a 36px one
  left it 8px off (design.ochk.io's Rows story). A row with an action is now
  a grid whose title is the link, its target stretched over the row, and the
  action is a line in the text's own column on a phone, a column of its own
  from sm. The row still opens from anywhere in it but the action.
- check-layout holds a row with a smaller picture and the stretched link; it
  fails on 1.14.0.

## [1.14.0] — 2026-10-21

What ochk.app's lists and tables needed to stop drawing their own, and a
diagram that holds its place.

- `ListRow`:
  - `eyebrow`, a short line over the title: its kind, a state, a date.
  - `detail`, a second line under the title, quieter than `description`.
  - `action`, a button with words ("Remove", "Retry this guardian"). It sits
    beside the row's text from sm and under it on a phone, lined up with the
    text, outside the row's link or button and never over it. `actions` stays
    for a menu or an icon.
- `Diagram` holds the height it will draw, so the text below it no longer
  jumps when mermaid finishes (the docs' sign-in guide moved 0.059).
  - With `size={[width, height]}`, exactly: the placeholder follows Diagram's
    own fit-or-scroll rule in CSS against the figure's width.
  - A drawn figure says its size in `data-size`. In MDX, a fence takes it as
    meta, ```` ```mermaid size=834x623 ````, which rehypeCode carries through.
  - While developing, a size that no longer matches the drawing is said in
    the console.
  - Without a size it guesses from the source: a sequence by its messages, a
    flowchart by its ranks. That lands within a tenth on most of the docs'
    twelve diagrams.
- `FilterChips`: an option can be `disabled`. It is drawn dashed and quiet,
  heard as unavailable, still reached by Tab, and a press chooses nothing.
- `CopyButton`: `showLabel` says the label on the button, a small pill
  (`variant` secondary or primary) that reads "Copied" while it holds, for a
  copy that is the row's main action.
- `DataTable`: `linkColumn` names the row's link or button by another column
  ("Stamp 86020d78 verified", not "2 min ago"), in the table and the phone
  card.
- Each item has a check that fails on 1.13.2: check-render, check-dom,
  check-layout (ListRow's slots at 390 and 1440) and check-idle (a diagram's
  placeholder against its drawing, at both widths).

## [1.13.2] — 2026-10-21

- A composite field wears the field focus edge: put `data-oca-field-group`
  on the bordered box around chips and a bare input (vault's tags). While
  focus is anywhere inside, the box draws the same 2px ring-colour edge and
  halo as an Input, red when a control inside is `aria-invalid`, with the
  transparent outline forced colours paint. The bare input inside keeps
  `outline-none` and no `data-oca-field`.
- check-focus now requires a drawn focus ring at 3:1, not only a border that
  passes at rest (the field's resting border already did), and holds a
  chips-and-input fixture to it. It fails on 1.13.1. The Forms story shows
  the composite field.

## [1.13.1] — 2026-10-21

- A product's footer fits a phone with seven link groups: 585px at 390,
  under the 600 target, every link and 44px target kept. vault's ran 625px.
  Below md the padding above the groups, under the wordmark and around the
  legal row is tighter, and the year sits in the legal links' own 44px.
- `SectionTitle` keeps a button or a link beside its title on a phone,
  level with the title, as ochk.app's sections do; only a group too wide to
  share the row wraps under. The title's share of the row is 10rem, not 16.
- A field in focus keeps a transparent outline in place of none, so forced
  colours, which drop the shadow, still draw it. The check also holds a
  field styled inline (the sign-in ceremony's): its border turns to the ring
  colour and the page's outline does not ring it twice.
- Story fixtures name no real service as a customer: the monogram row's
  "nostr.band" and "acme.dev" are Kestrel Labs and Acme Labs. check-fixtures
  fails on a relay, wallet or explorer anywhere in a story except as the
  source of a number or a wallet the tools sign with.

## [1.13.0] — 2026-10-21

The keyboard pass, a failure sentence, and two pages that sat busy doing nothing.

- A field in focus has a 2px edge in the ring colour: 3.56:1 on the light
  card, 6.17:1 on the dark. It was 2.35:1 in light. The look is keyed on
  `[data-oca-field]` (Input, Textarea, SelectTrigger carry it), so a field
  styled inline, like the sign-in ceremony's, can wear it too. An invalid
  field keeps its red edge in focus.
- On the orange closing band (`Section tone="brand"`) the focus ring is ink.
  It was orange on orange, 1.00:1 in dark.
- `SignInFrame` opens with "Skip to sign in", which lands on the ceremony.
- Every shell's `<main>` takes focus from "Skip to content" (`tabIndex={-1}`),
  and `SkipLink` gives a site's own plain `<main>` the same, with no ring
  drawn around the whole page.
- `DocsNav`: the open section's button closes it. It announced a collapsible
  section that never collapsed.
- A dialog or sheet opened without a Trigger (every `confirm()` and
  `prompt()`, one opened from state) hands focus back to what opened it. It
  fell to the page's body.
- Tab past a toast goes on to the page. sonner sent focus back to where it
  came from, so Tab looped through the toast. alt+T still returns there.
- A highlighted menu, select or search item has a 2px ring inside it, 3:1 or
  more against the menu. The tint alone was 1.10:1.
- A tab pressed with the mouse shows no ring; one reached by the keyboard
  still does. Radix focuses a tab from script on mousedown, which Chrome
  took for keyboard focus.
- `failureText(e, { source, fallback, keepMessage })` and `OFFLINE_TEXT` in
  `./format`: a failed request as one sentence a person can act on. No
  answer (every browser's words for it, a timeout, an abort) reads "mempool.space
  did not answer. Check your connection, then try again." with a source, or
  "We couldn't reach the server. …" without. Anything else is the fallback,
  "Something went wrong. Try again.", unless `keepMessage` keeps a sentence
  the site wrote. Library text, codes and status numbers never come through.
- `OgCard` takes `mark` (on by default). Off, the large mark is left out and
  the title takes the card's width, for a badge whose owner chose no mark.
- `Diagram` fetches mermaid only once the diagram is within a screen of
  view. About 180 kB, and most of the docs index's blocking time.
- The halftone portrait (`HalftoneCanvas`, `HalftoneSphere live`) draws its
  intro, then only while the pointer moves over it. Its breath is a CSS
  swell on the compositor; every dot used to be redrawn on every frame,
  ochk.app's biggest cost on the main thread. It still sleeps offscreen and
  in a hidden tab, and draws one still frame under reduced motion.
- `yarn test` gains three checks, each failing on 1.12.2: check-focus (real
  key presses in Chrome, light and dark), check-idle (draws counted while
  nothing happens; mermaid fetched only near view) and check-format. check-og
  covers `mark`.

## [1.12.2] — 2026-10-21

- `FontPreloads` named Inter without the `?dpl=` query Vercel's skew
  protection adds to every asset the stylesheet names, so the browser
  fetched the font twice and warned that the preload went unused (stamp.ochk.io
  and ochk.io, live). It now adds the query whenever Next defines the
  deployment. check-next builds with a `deploymentId` and fails unless the
  preload is the stylesheet's URL, query and all.

## [1.12.1] — 2026-10-21

- The registry's `toolHref` goes to a working page: stamp, attest, vote and
  pledge at `/create`, lock at `/app`, agent at `/app/compose`. Each tool
  site's root now 308s back to ochk.io/<verb>, so "stamp.ochk.io" on
  ochk.io/protocols opened the page its row already linked. New `docsHref`
  (ochk.io/docs/<verb>). `yarn test` asks each one on the live sites and
  fails on anything but a 200 with no redirect (`OCA_OFFLINE=1` skips it).
- `ToolShell` has a way to the protocol's docs: "Docs" in the header's line,
  and in the phone's menu when the tools are the tab bar, a 44px target.
- `DocsShell` with a build-time `toc` still marks the section being read.
  It stopped tracking when `toc` was given, which held back the docs'
  layout-shift fix.
- design.ochk.io's served page is titled "orangecheck design system", with a
  description, a canonical address and a share card, written into the built
  HTML rather than by script after load.

## [1.12.0] — 2026-10-20

Less JavaScript on every page, and text that paints sooner.

- The ESM build is split per module, with Radix and the small helpers
  (class-variance-authority, clsx, tailwind-merge) inside the package. Each
  entry was one module, so a site's `_app`, which imports a boundary and the
  toaster, carried every part any page used. Measured on stamp: shared
  first-load JS 252 → 172 kB gzip, `_app`'s chunk 354 → 99 kB, /signin 275 →
  188 kB, /404 267 → 214 kB. Because Radix ships inside, the 404 function
  Vercel runs, which carries only what `_app`, `_document` and the page
  trace, needs nothing from node_modules but the peers and sonner; stamp's
  error-page trace check passes with no site change. sonner stays the
  site's own copy, so `toast()` from sonner and app-design's `Toaster` are
  one toaster. CommonJS and the types are unchanged.
- `@orangecheck/app-design/fonts`: `<FontPreloads />` in `_document` preloads
  Inter (`mono` adds JetBrains Mono). Its address is the very file the
  stylesheet loads, hash and base path, so the browser fetches it once and
  the first text paints without waiting for the CSS to name it.
- `yarn test` builds a Next site to hold all three: `_app` with only a
  boundary and the toaster stays under 120 kB (78 kB now; 284 kB unsplit),
  the 404 page imports nothing its function does not ship (it failed on
  Radix when Radix stayed external), and the preload equals the
  stylesheet's font URL. The entries check now follows each entry through
  its chunks.

## [1.11.0] — 2026-10-20

Heading levels, from the second UI audit and pledge.

- Every titled part takes `as`, its heading level, so a page's outline
  runs h1, h2, h3 with no jump: `EmptyState`, `PlanCard`, `Panel`,
  `CardTitle`, `PackageCard`, `ProtocolGrid`, `AppCard` and `AppGrid`,
  `FactBlock`, `FactRows`, `Closing`, `SpecCard`, `VerifyBox` and `Step`.
  Each keeps its old level by default. A check renders each at a level it
  was asked for and reads it back, and fails if a part draws a fixed h2 to
  h6 again.
- `LockedPreview`'s title is a heading, h2 by default. A gate page made
  only of it had no heading at all (vault's eleven signed-out pages).
- `ListRow lines="all"`: the title and the line under it wrap in full (a
  query and its note), and the picture and the end stay level with the
  title. The row stays 44px at least. The default still cuts to one line.
- On a touch screen a small button (36px) and an icon button (40px) are
  44px targets too, as `icon-sm` became in 1.10.2: the header's "Get an
  account" was 36px on a phone.

## [1.10.2] — 2026-10-20

What the second UI audit measured on live pages.

- The family footer on a phone folds each link group into a disclosure: a
  native `<details>`, closed, its summary 44px, its links 44px, no script
  needed. The lockup sits once (the signature says the name), and the
  theme switch sits beside the OpenSats line. ochk.io's footer at 390 goes
  from 1,177px to 589px, a product's from 1,182px to 556px, with every link
  still there. A desk sees the columns exactly as before.
- On a touch screen a 32px icon button is a 44px target: `Button
  size="icon-sm"`, `CopyButton`, a Panel's "Open full screen" and the
  family menu's button. A pseudo-element draws the target, so the look and
  the spacing do not change; two buttons closer than 12px share the
  overlap.
- `GET_AN_ACCOUNT` goes to `https://ochk.app/signin`: making an account is
  signing in there. Its label is typed as the string it is, so no site
  casts it. `SessionAccountView` draws the account phrase signed out as
  primary, as `AccountCta` does; "Sign in" stays secondary, and
  `signInVariant` sets either.

## [1.10.1] — 2026-10-20

- `OgCard` shown in a page (its story on design.ochk.io) fell back to a
  serif: it named only `Inter`, which is what `ogFonts()` registers for
  next/og. It names the page's `OCA Inter` after it; next/og draws the same
  card, byte for byte.

## [1.10.0] — 2026-10-20

- `@orangecheck/app-design/og`: the family's share card for next/og.
  `OgCard` sets the lockup and the site's word, an eyebrow, the title at
  display size (three lines at most) and the host, in `ink` or `paper`, in
  tokens.css's colours, with the mark large at the lower right.
  `ogFonts()` gives Inter at 500 and 600, Latin and Latin Extended, carried
  inline so the route reads no file. The twelve family sites with an
  `/api/og` all draw the classic card today; the route stays the site's
  (or site-kit's), as the design spec splits it. `yarn test` renders the
  card through next/og in both tones.

## [1.9.0] — 2026-10-20

What sites kept local copies of.

- `@orangecheck/app-design/vitest`: `appDesignVitest()` returns the aliases
  for `next/link`, `next/router` and `next/compat/router` and inlines the
  package, so a site's tests render it. Merge it into the site's config.
  cosign, chat, vault and oc-www each wrote this by hand. Proved on cosign's
  suite: 276 of 276 pass with the preset; without it three files cannot
  load `next/link`. The package's own imports stay bare.
- `TabsContent keepMounted`: the panel stays mounted, hidden, while another
  shows. `TabsList wrap`: the tabs wrap onto a second row rather than
  scroll (globe's six layers at 390).
- `SheetContent` and `DialogContent` take `overlayClassName`, for a page
  with its own layers.
- `DataTable` rows open: `rowHref` makes each row one link, `onRowSelect`
  one button. The primary cell names it and its target covers the row; a
  control in another cell keeps its own press. The phone cards open too.
- `CopyButton onError`: the browser refused the clipboard. The button says
  "Could not copy" to a screen reader either way.
- `ComparisonTable`: a column's `action` adds a last row with a way in under
  each column. `Closing` takes `fineprint`.
- `AppShell product`: the app's word beside the lockup, as SiteHeader and
  SignInFrame have it.
- `selfHostedLegalLinks({ contact: false })`: a product without one of the
  pages links ochk.io's, so the legal row keeps its five links.
- `HashChip` at compact density sits in a line of text: 13px type and a
  24px copy button whose target is still 44px. The line is under 32px.
- `ErrorPage` and `SignInFrame` say when to pass `home="/"`: an app on its
  own host whose `/` is its home.
- `@orangecheck/app-design/acknowledgement`: the family's credit line, opt
  in. It lives in its own entry, and a check fails if any other entry
  carries the name, so a site that never imports it (ochk.app) ships it
  nowhere. Pass it to Closing's `fineprint`.
- `MdxTable` on a phone: 10px cell padding, and inline code also breaks
  after an opening bracket. After 1.8.1 the docs' tables that still scroll
  at 390 are 29 of 1,178, each wider than the screen word for word.
- `DropZone` already takes `privacy` (`null` leaves the line out).

## [1.8.1] — 2026-10-20

Defects sites measured on live pages.

- `MdxTable` no longer gives every cell a 9rem minimum on a phone. A
  three-column table needed 432px and was cut mid-word in a 355px box: 89
  tables on 56 docs pages. Cells wrap at word boundaries, and inline code in
  a cell breaks after its punctuation (`oc_session_expired` at an
  underscore), never mid-word. A table scrolls, with the fade, only when its
  words cannot fit. Headers wrap on a phone too.
- A bare `border`, `border-b` or `divide-y` draws in the hairline token.
  Tailwind 4 draws it in currentColor, so every one ported from v3 turned
  into a black line in light mode and a white one in dark. A colour utility
  still wins.
- `BlockCountdown` links a height to mempool.space only once it is mined.
  A height ahead of the tip linked to a page that does not exist.

## [1.8.0] — 2026-10-20

What chat's and cosign's re-chromes still drew by hand.

- `ListRow`: one row of a list, the classic DataRow's place. A picture, a
  title with a time or count at its right, a line under it, something at
  the end. With `href` or `onSelect` the whole row is one link or button,
  and `actions` sits beside it, never inside it. `variant="pane"` is a
  rounded row for a thread or contact list, lifted when `current`;
  `revealActions="hover"` shows the actions on hover from md, always on a
  phone. A row is 44px tall at least.
- `Avatar`: a person, round. Their picture when there is one, falling back
  to their initials if it fails to load; else the initials on a tint picked
  from the seed, so a contact keeps one colour everywhere; else a person
  glyph. Sizes match Monogram's. `yarn test` holds the initials to AA at
  every hue, light and dark.
- `PaneHeader` in `./chrome`: a pane's 56px bar in an app frame, the same
  gutter and hairline on every pane.
- `Notice` takes an `icon`, in place of the dot, in the notice's colour.
- A menu's items are 44px tall on a phone. An action list on a row is a
  `DropdownMenu`: it gives the arrow keys, Escape and focus back to the
  button, which a popover of buttons does not.

## [1.7.0] — 2026-10-20

What the family UI audit and cosign's, vault's and chat's re-chromes found.

- `ToolShell` owns the column. Every tool page's title starts at one x:
  144px at 1440, 16px at 390. `measure="narrow"` keeps a form or a result
  to 48rem from that same left edge; a page no longer centres its own
  narrower box. `ToolColumn` is the same column for an app page that
  scrolls itself. The compact footer lines up with it too. Before, the six
  tool sites' titles started at 144, 176, 272 and 335px under one header.
- `ErrorPage` inside `ToolShell` or `AppShell` sits on the shell's gutter.
  It drew a second one: 33px in at 390.
- On a phone the small controls are 44px targets: the compact footer's
  lockup (its look unchanged), an artifact's Download and Copy, its
  Formatted / Raw switch, every code block's Copy, and `FilterChips`.
  `FilterChips` also takes number values.
- `GET_AN_ACCOUNT` in `./family` is the one account phrase: "Get an
  account", linking ochk.app. `AccountCta` draws it in a header. ochk.io and
  the docs show it; ochk.app shows it signed out, pointed at its own
  sign-in. A tool site keeps "Sign in" (`SIGN_IN_LABEL`).
- `SignInFrame` takes `product`, the site's word beside the lockup, as the
  header has it. It defaults to the protocol's word, so a tool site's
  sign-in reads "orangecheck | stamp".
- `SectionTitle`: a block's title on a signed-in page, with a count after
  it, a line under it and an action at the right. `ListCard`: rows in one
  card, a hairline between each. `ChoiceGroup` and `ChoiceCard`: one choice
  from a few cards, a radio group underneath, `sm` for rows in a dialog.
  cosign, vault and chat each drew these by hand, 20 to 37 times.
- `Monogram` sizes `xs` (32px) and `2xs` (28px), for a list row and a
  facepile.
- `SiteFooter` keys its links by place and label. Two links to one address
  clashed.
- `styles/swagger.css`: on a phone the collapse arrows, the operation lock
  and the models toggle are 44px targets. The lock takes the muted ink:
  open, it was 40% black, 2.8:1 on a tinted row in light and 1.1:1 in dark.
  A parameter's place ("path") and "required" take the system's inks too.
  `scripts/check-swagger.mjs` checks every one of these.
- `--oc-signin-text-size`, `-hint-size`, `-label-size`, `-button-size`: the
  sign-in ceremony in the system's body, hint, label and button sizes
  (auth-client ≥ 2.33.4).

## [1.6.2] — 2026-10-20

What btc's and agent's moves found.

- `Panel`: the actions stay top right beside a description of two lines or
  more. The text now takes the room the actions leave, and wraps under them
  only below 12rem. Before, a long line pushed the expand button onto a row
  of its own, at the left: most half-width panels at 1440, nearly all at 390.
- `Panel`, expanded: the body scrolls inside itself, so a tall body no longer
  runs under the source at the foot. At 390×844 a chart panel's "Source:"
  line drew over its stat cards.
- `ToolShell variant="app"` and `AppShell variant="rail"` contain what is
  positioned inside them (`relative`, `overflow-clip`). Absolutely positioned
  text deep in a page's own scroller, such as FormSection's "Step N:" or
  TextLink's "(opens in a new tab)", took the document as its frame and
  stretched it past the window: 1936px against 900 on agent's compose page.
  `overflow-clip` clips like `hidden` but is not a scroller, so a focus deep
  in the page cannot shift the frame.
- `ScrollFade`'s scroller is positioned too. The same text in the last
  column of a wide table widened a phone's page to the table's width.
- `scripts/check-layout.mjs` measures all four in Chrome at 390 and 1440.
  It compiles the CSS with Tailwind, as a site does, and opens a Panel in
  the browser. CI uses the runner's Chrome; locally it uses Playwright's.

## [1.6.1] — 2026-10-20

- `SignMessage` hides `OcWalletButton`'s own heading in its wallets slot
  (`--oc-wallet-heading: none`, read by wallet-adapter ≥ 0.6.4). Its lead
  already says what to do, so the heading was a second label in another
  style. Elsewhere `--oc-wallet-heading` is `block`. A story shows both,
  with the real OcWalletButton.

## [1.6.0] — 2026-10-20

What globe and btc need: figures, their charts, and where each number comes
from. A chart library is still not part of the system; btc keeps its own
LineChart and draws it in these tokens and classes.

- Chart tokens: `--oca-chart-1` to `-4` and `-neutral`, orange first, plus
  `-up`, `-down` (the status colours) and `-grid`. Each series clears 3:1 on
  the card and the page in both modes, and `yarn test` checks them as a set:
  every pair stays apart in normal vision and as deuteranopia and protanopia
  see them. Tailwind names them `oca-chart-*`, and `chartColor(i)` gives the
  CSS colour for series i.
- `ChartFrame` with a legend in the series' colours (dashed for a dashed
  line) and a caption. Inside it a hand-drawn SVG takes the chrome by class:
  `oca-chart-tick`, `-grid`, `-axis`, `-zero`, `-crosshair`, `-marker`, and
  `oca-chart-tooltip` for the hover card.
- `Sparkline`: a named picture of a trend, stretching to its box. `tone`
  takes ink, muted, a series, or `trend` (up or down by its first and last
  values).
- `Panel`: title, line, actions, body, and a source at its foot.
  `expandable` opens the body over the full window, and Escape closes it.
  Pass `children` as a function to draw it bigger there.
- `SourceNote`: "where this number comes from", with the source named and
  linked, how it is read, and when. It is a Source button with a popover,
  or `variant="line"`, one line of fine print for a canvas in full screen or
  a footer.
- `HudCard`: a translucent card over a canvas, with an eyebrow, a live dot,
  a headline figure, rows and a footnote. Its text clears 4.5:1 over any
  scene, and the contrast check works that out for the worst one.
- `KeyValueList` items take `note` (a verdict) and `tone` (good, caution,
  bad, brand, muted).
- `StatCard delta`: the change beside the figure, signed, with an arrow. It
  is green when it moves the good way (`good: 'up' | 'down'`), red when it
  moves the other way, and quiet at zero.
- `appColors` (./tokens) now has every colour token in both modes, the chart
  series included, generated from tokens.css into `palette.ts` at build. It
  is also exported as `lightPalette` and `darkPalette`. Values are
  lowercase. check-mirror fails if the file falls behind tokens.css.

## [1.5.0] — 2026-10-20

What vault, chat and cosign need to move onto the system. The public goods'
parts (globe, btc) follow in 1.6.

- `AppShell variant="rail"`: a messenger's frame. It takes the whole window,
  with `header` above, an icon rail from md (each page's name in a tooltip,
  `persistent` pages and `account` at its foot), the content full-bleed and
  managing its own panes, and the tab bar on a phone.
- Nav badges: a number shows as a count (99+) on the rail and the tab bar,
  anything else as a dot, and both are read with the page's name. The dot is
  the deep orange, which clears 3:1 on the background; the old one did not
  in light mode.
- Tab bar: past five pages, four tabs and More, a sheet with the rest. Six
  pages with icons used to fall back to the drawer.
- `ShellSection icon`: with one on every section, a phone's tabs are the
  sections, and each section's pages stay in the menu.
- `CommandDialog`: a command palette on SearchDialog's machinery. Its list
  is open before anything is typed (`onQuery('')` gives recents and
  actions). A result with `run` is an action, and one with `href` is a place.
  Search results take an `icon` and a `meta` word too.
- `prompt({ confirmField })` asks twice, for a passphrase, and refuses until
  the two match.
- `CountdownRing`: the seconds left in a cycle as an emptying ring, red at
  the end. Given only `period` it follows the clock in windows aligned to
  the epoch, as a TOTP code does. It is read as a timer.
- `PlanCard`: a plan's name, line, price and period, footnote, features,
  badge ("Your plan", "Recommended") and button. `highlight` marks the one
  the page argues for. Compare plans in a `ComparisonTable`.
- `LockedPreview`: a real sample of what a sign-in or a plan opens, faded
  and out of reach of the pointer, keyboard and screen reader (`inert`),
  with the way in over its foot.
- `Meter tone`: `good`, `caution` and `bad` for a reading with a verdict,
  such as a password's strength. Each fill clears 3:1 on the track, and
  `yarn test` checks it.
- `scripts/check-dom.mjs` also runs the palette, the twice-asked prompt and
  the countdown.

Already in the package and ready for these apps: `confirm`, `Pagination`
(0-based), `QrCode`, `CopyButton clearAfter`, `Meter` with a ghost,
`BlockCountdown`, `ComparisonTable`, `Sats`, `StatusDot`, `Tooltip`,
`Monogram`, `FilterChips`, `Field`.

## [1.4.1] — 2026-10-20

What the tool sites found moving onto the shell.

- `ErrorPage` and `SignInFrame` no longer send "home" to `/`, which every tool
  site now redirects off-site. Inside a `ToolShell` an ErrorPage goes to the
  protocol's page on ochk.io; elsewhere either takes `protocol`, and with
  neither, home is ochk.io. `home` still overrides.
- `Toaster` reads next-themes, so toasts are dark in dark mode with nothing
  passed. A toast is now the popover in both modes: sonner's own white and
  black outranked the classes.
- `SignMessage`: the message wraps instead of running off a phone (a
  64-character id is one word). Copy gives its exact bytes, a final newline
  included, as 1.4.0's `CodeBlock` does. `scheme="legacy"` makes the hint
  say "legacy, BIP-137" instead of "BIP-322". `CodeBlock wrap` is the same
  for any block.
- `FormSection`: on a phone the `action` takes its own row under the hint,
  rather than squeezing the hint into a narrow column.
- `FilterChips` wrap onto a second row instead of scrolling sideways.
- `scripts/check-dom.mjs` clicks in jsdom: a copy of a message or a fence
  ending in a newline is compared byte for byte, and the Toaster is checked
  in both modes.

## [1.4.0] — 2026-10-20

What ochk.io/docs and ochk.io built locally, so both can drop the workarounds and
the classic `@orangecheck/design`.

- `styles/swagger.css`: Swagger UI in this system's dark mode, with 16px fields on
  a phone and method badges that clear AA. Opt-in, imported after
  `swagger-ui.css`. Links take the accent ink.
- `ApiTable`: a row takes an `id`, and a link to `#id` lands on that row and
  tints it. One set of rows now serves the desk and the phone, so the id is a
  single anchor. A row's `source` (a link to the line) sits in a "Defined in"
  column named once in the header, not on every row. A column no row fills,
  Description included, is left out.
- `TextLink`, and so markdown's `a`: a relative href (`../README`, `VerifyOk`)
  resolves against the page and goes through the router, which keeps the base
  path.
- The MDX map: `h5` and `h6` (TypeDoc's "Returns"), and GitHub task lists: the
  box replaces the bullet, a wrapped task starts under its text, and the box is
  named "Done" or "To do".
- `SpecCard repo="oc-chat-protocol" kind="security"`: one file in any spec repo,
  named as the normative copy of the page, with the kind's sentence (`spec`,
  `security`, `rationale`) or your own `note`. `SpecCard protocol` is unchanged.
- `ProtocolGrid link="docs"` inside `DocsShell` links `/attest` through the
  router instead of reloading at ochk.io/docs/attest. Outside the docs it still
  links ochk.io/docs.
- `DocsShell navCurrent`: the nav item to mark and open, apart from the page, so
  a deep SDK page opens its package. Its default footer is now `OchkIoFooter`.
- `CodeBlock` copies the code byte for byte, its final newline included, so a
  hash printed beside a block matches a copy of it. `rehypeCode` marks a fence
  that ends in a newline (`data-eol`), and the MDX map passes it on as
  `trailingNewline`. A shell transcript still copies its commands only.
- `OchkIoFooter`: ochk.io's footer as one export, with its column, the family,
  the fine print, the OpenSats line, the theme switch and the legal row. Pass
  `columns` to write ochk.io's own links relative.
- `Diagram`: a diagram up to a third wider than the column scales to fit, its
  14px labels staying at 10.5px or more. A wider one keeps its size and
  scrolls.
- `AppShell family`: the family menu beside the lockup, in the sidebar and the
  phone's bar, as `SiteHeader family` has it.
- `--oc-wallet-message-font` (mono): wallet-adapter 0.6.3 sets the message to
  sign and the pasted signature in it, so exact strings stay mono under sans
  labels.

## [1.3.0] — 2026-10-20

What stamp built locally on the tool shell, so the other five tool sites do not
each copy it.

- `ToolShell`: the lockup and the protocol's word go to the protocol's page on
  ochk.io (`https://ochk.io/stamp`), not `/`, which every tool site now
  redirects off-site. `home` still overrides it.
- Sign-in in place. `SessionAccount signInPath="/signin"` (and
  `SessionAccountView`) links the site's own sign-in page with `return_to` set
  to the page the viewer is on: its path and query, never the fragment, so a
  share link's secret stays in the browser. The server renders the route with
  any base path, so hydration matches; a dynamic route renders the bare page
  until the browser reads the address. A path the URL parser would read as
  another host (`//evil.example`) returns to `/`. `useSignInHref(path)` builds
  the same link for a site with its own session source. `signInHref` still wins
  when both are given.
- `VerifyReport`: a Bitcoin address in the title or summary wraps on a phone
  instead of running off the card. The header sizes each line to its longest
  word, and an address is one long word. `check-render` renders one.
- `VerifyReport`: a check can be `none`, read "None" beside a slashed circle,
  for something that is legitimately absent: no timestamp yet, no stake bound.
  "Not checked" stays for a check that did not look. It uses the muted colours
  the report already does, so it adds no contrast pair.
- `Field` takes a function as its child, given the id, `aria-describedby` and
  `aria-invalid`, so the control can sit in a box of its own: an input with a
  suggestion popover anchored under it, not under the hint. `id` sets the
  control's id.

Released beside it: `@orangecheck/wallet-adapter` 0.6.1 no longer lists Alby.
WebLN signs with a Lightning node key, so no Alby signature verifies for a
Bitcoin address, and the picker offered a choice that could only fail. A
`wallets` row you build for `SignMessage` from `detectWallets()` loses it too.

## [1.2.3] — 2026-10-20

Reverts 1.2.2's import. `next/link.js` is a specifier Next's aliases do not know, so
Next left it external at server render, where it loaded a second copy of the router
context. Links rendered without the router: on a site with a `basePath` every link
lost it (the docs at ochk.io/docs linked to `/attest`, not `/docs/attest`). The
package imports `next/link` again, and a site **must** list it in `transpilePackages`,
as every family site did before 1.2.2. `scripts/check-next.mjs` replaces the old
check: it builds a pages-router site with a basePath and fails unless a router link
in the server's HTML carries it. Run against 1.2.2's import it fails with
`href="/x"`.

## [1.2.2] — 2026-10-20

The ESM build imports `next/link.js` instead of `next/link`. A bundler resolving an
`.mjs` file requires fully specified paths, so any site that did not add app-design
to `transpilePackages` failed to build. `scripts/check-esm.mjs` now fails the tests if
a bare `next/*` import reaches `dist/*.mjs`.

## [1.2.1] — 2026-10-20

- `SiteHeader`: between md and lg the row's gaps and the navigation's padding
  are tighter. With the family menu beside the lockup, ochk.app's four links
  and its account control needed 730px of a 715px row at 768px, so "How it
  works" broke onto two lines. They now take 698px.

## [1.2.0] — 2026-10-20

- `SiteFooter legal` takes a list of links as well as `true`. `true` still links
  ochk.io's documents, which cover the free protocols. A product that holds
  money hosts its own (ochk.app, vault: `@orangecheck/legal` builds theirs from
  their own profile), so its row must link those: pass
  `SELF_HOSTED_LEGAL_LINKS` (`./family`), its own Privacy, Terms, Security and
  Contact, with Trademarks on ochk.io. A link to the site's own page goes
  through the router.

## [1.1.1] — 2026-10-20

- `ProtocolGrid` shows a straight arrow when it links to a protocol's page or docs on
  ochk.io, and the outward arrow only when it links to a tool on another host.
- The registry no longer lists cosign as showing OC Attest: it signs in with an
  orangecheck account and a wallet and uses none of the six directly.

## [1.1.0] — 2026-10-20

The docs shell and the tool shell (steps 2 and 3 below). Also: contextual alternates are
off family-wide, because Inter drew "5x7" as "5×7" and so changed Bitcoin addresses shown
in running text.

### Added: code colours and the wallet's look

- Syntax tokens for code, which is a dark well in both modes:
  `--oca-code-keyword` (and tags), `-string`, `-number` (and constants),
  `-function` (and links), `-type`, `-property`, `-comment`, `-punctuation`,
  `-added`, `-removed`, from the deck's code card. Marked lines get their own
  surfaces: `--oca-code-mark`, `-added-line`, `-removed-line`. Each colour
  clears 4.5:1 on the well, on the dark card and on every marked line, in
  light and dark; `yarn test` checks all 53 new pairs.
- `styles/code.css` draws the token classes and the marked lines, only inside
  a CodeBlock's well, where the colours were measured.
- `--oc-wallet-*`: font, case, tracking, scale, weight, radii, height,
  surface, the ready dot, the signature field's size (16px, so iOS does not
  zoom) and the decorative marks, so wallet-adapter's picker and
  sign button can take this design the way auth-client's ceremony reads
  `--oc-signin-*`. Inert until wallet-adapter reads them.

### Added: the docs

What ochk.io/docs needs to move onto the system:

- `./code`: `rehypeCode`, a rehype plugin that highlights every fence at build
  time and reads its meta (`title="…"`, `{2,4-6}`, `diff`, `showLineNumbers`).
  The highlighter is the package's own: no dependency, synchronous, so code
  is coloured in the server's HTML. It reads TypeScript and JavaScript (with
  JSX), JSON, shell, Python, YAML and diffs; anything else stays plain. It
  never changes a character: every token joined back is the source, checked
  on all 1,169 fences in the docs. Measured on the docs' 1,319 pages: compile
  time within noise of no highlighting, compiled output +4.5%.
  `@shikijs/rehype` cost +2.5 to 3.5 s and +56% output, because it emits an
  element for every token; shiki's tokens through `rehypeCode` (its
  `tokenize` option) cost +0.7 s and +6.6%. Each block travels as one
  string, not a call per word.
- `CodeBlock` takes `html` (from the build) or `children` (another
  highlighter) as well as `code` and `lang`, and marks lines (`highlight`),
  shows a diff (`diff`, or `lang="diff"`), numbers lines (`lineNumbers`) and
  takes `actions`. Marks and signs are drawn, so copying takes the code as
  written; a shell transcript copies its commands without the `$ `.
- `CodeTabs` (`items`, `syncKey`: choose pnpm once and every set on the page,
  and the next, follows) and `InstallTabs` (`pkg`, `dev`).
- `DocsShell`: ochk.io's header with Docs marked (`DOCS_HEADER_NAV`) and
  `search` and `actions` slots, `DocsNav` on the left, the page, "On this
  page" on the right from xl; below lg the sections open from a bar under the
  header. `DocsNav` (`sections`, `current`): sections fold, the current one
  stays open, the page is marked with a bar, badges take status words.
- `Breadcrumbs` (`items`, `action`), `DocsPager` (`prev`, `next`, each with an
  optional section), `OnThisPage` and `useHeadings` (reads a page's h2s and
  h3s again after each move), `TocItem.level`.
- `./mdx`: `mdxComponents` and `createMdxComponents({ mermaid })`. Headings
  carry a "#" link to themselves, tables become `MdxTable` (hairlines,
  sideways scroll, code cells without pills), blockquotes become notes,
  fences become `CodeBlock`s, and mermaid fences become `Diagram`s when a
  loader is given. `Callout` (note, warning, danger; a note to a screen
  reader, never an alert), `Steps`/`Step`, `LinkCard`/`CardGrid`, `ApiTable`
  (name, type, required, default, description; cards on a phone).
- `Diagram`: mermaid in the page's own colours, drawn again when the page
  turns light or dark, at its own size (it scrolls rather than shrinking its
  labels). The package does not depend on mermaid: pass `load`.
- `SearchDialog` and `SearchButton`: a field, grouped results, ⌘K or / to
  open, arrows and Enter, focus back where it was on close. It knows nothing
  of the index: `onQuery(query, signal)` returns the results (Pagefind's
  excerpt markup goes in `excerptHtml`). `defaultQuery` opens it with `?q=`.
- `ProtocolGrid link="docs"`. `Notice` takes a `role`.

### Fixed

- A context set in one entry now reaches a reader in another. Each entry is
  bundled on its own, so `AppShell` (from `./chrome`) and `PageHeader` (from
  `./components`) each had their own copy, and `PageHeader` never got the
  section as its eyebrow. ochk.app passes an eyebrow on 24 of 25 pages; the
  one that does not (`ProjectFrame`) shows its section after this update.
- A `Select` inside a `Field` is named by the field's label and described by
  its hint. `Field` hands its id to its child, and Select's root draws no
  element, so no select in the package had a name.
- `AccountMenu`'s button is read as its name ("you@example.com, account
  menu"), and its initial is drawn rather than written, so what it says
  matches what it shows.

### Added: the tools

What the six protocol sites need to move onto the system:

- Compact density: `Input size="sm"` and `SelectTrigger size="sm"` (36px, 16px
  text on a phone still), `DataTable dense`, `StatCard size="sm"`,
  `KeyValueList dense`. `DensityProvider` sets it for everything inside,
  dialogs included; a prop on one component wins.
- `ToolShell` (`protocol`, `tools`, `home`, `account`, `rail`, `railFooter`,
  `variant: 'tool' | 'app'`, `banner`, `footer`): a slim header with
  "orangecheck | stamp", the family menu, the tools as a line nav, "About
  stamp" on ochk.io, the status when not live, the theme and the account;
  compact density; the compact family footer. On a phone two to five tools
  become a tab bar. `app` fills the window with no footer.
- `SiteHeader` takes `navOnPhone` and `menu`, and marks the tool header's
  active item with a bar on its bottom edge.
- `SessionAccountView` (chrome) and `SessionAccount` (`./session`, reading
  `@orangecheck/auth-client`, now an optional peer): the account menu, "Sign
  in", or, while the session is checked, the button's place held unseen.
- `ToolGrid`, `ArtifactView` (formatted or raw, copy, download the raw
  bytes), `DropZone` (drop, choose or paste; says the file stays in the
  browser; hashing progress), `FormSection` (numbered, done, current, upcoming,
  blocked), `StateBadge` and `createStateBadge` (a protocol's lifecycle words
  on fixed looks), `AnchorStatus`, `BlockHeight`, `BlockCountdown`, `Meter`
  (with a hatched part for pledged, not settled), `FilterChips`.
- `CopyButton` takes `clearAfter` (wipes the clipboard if it still holds the
  copy), `onCopied`, and a `value` read at the moment of copying.
  `HashChip` takes `explorer` and `network` for a mempool.space link.
- `./format`: `explorerUrl`, `shortenMiddle`, `formatBlockHeight`,
  `blocksToDuration`, `formatUtc`, `formatBytes`. No React.
- `KeyValueList` lays its rows out by its own width, not the screen's, so a
  list in a narrow card stacks. `VerifyReport` takes `as` (its title is an h2
  by default, under a page's h1).

## [1.0.0] — 2026-10-20

The family design system. Every orangecheck site moves onto it; the classic
`@orangecheck/design` is frozen (fixes only).

### Added: the family's chrome

- `./family` entry: every public site as data, no React. `FAMILY` (slug,
  label, href, group, one line, status, and for an app the protocols it
  shows), `PROTOCOLS` in the fixed order Attest · Lock · Vote · Stamp ·
  Agent · Pledge (each with `verb`, `pageHref` on ochk.io, `toolHref`,
  `specHref`, `kinds`), `FAMILY_GROUPS` (orangecheck, Protocols, Apps,
  Public goods), `familySite`, `protocolSite`, `familyByGroup`,
  `LEGAL_LINKS`, and `OCHK_IO_NAV` / `OCHK_IO_FOOTER` so ochk.io and its
  docs draw one header. Slugs match the classic system's.
- `FamilyMenu`: a chevron beside the lockup (the lockup stays a link home)
  opens every site in its group, one line each, a status only where a site
  is not live, the current site marked. On a desk it is three columns
  (orangecheck, Protocols, Apps with Public goods below), so the whole panel
  fits a 1280×800 screen without scrolling inside it.
- The docs link everywhere (registry, `OCHK_IO_NAV`) is ochk.io/docs, where
  the docs now live. The integrator demo is listed as "demo", so nobody takes
  Lumen Notes for an orangecheck product.
- `SiteHeader` takes `product` (the site's word beside the lockup),
  `family` (`true` or the site's slug), `search` (a slot before the
  actions), `variant: 'tool'` (56px, full width, a hairline under it) and
  `NavItem.children` (one dropdown level, each child with a `description`).
  On a phone the navigation and the family share one sheet.
- `SiteFooter` takes `family` (the registry's columns), `legal` (Privacy,
  Terms, Security, Trademarks, Contact on ochk.io, and the copyright line;
  the family column of ochk.io, ochk.app and docs is titled "Start here", as
  the lockup above it already says orangecheck)
  and `compact` (one row for tools). Any number of columns lays out without
  overrides: the lockup shares their row up to five.
- `SkipLink`, `SiteBanner` (one strip above the header in the three notice
  tones; each site keeps the rule that shows it) and `SignInFrame` (the
  split sign-in page: form column, ink art column from lg).
- `ErrorPage` (components): code, one sentence, a way on; a server error
  adds a retry. The check drawn in hairlines sits beside it on a wide screen.
- `StatusBadge` (primitives): Live, In testing, Not yet, Paused for a site;
  Good, Caution, Refused for a check. Fixed words, no free text.
- `TextLink` (components): router for this site's pages, a plain anchor for
  `/api/` and `/.well-known/`, a new tab (announced) for another site.
- `SectionHeading` (components): eyebrow, display title as an h2, one line.

### Added: public page blocks

Promoted from ochk.app, so ochk.io, the docs and vault draw the same pages:

- `FactBlock` (a titled block of facts with its sources beside the title),
  `FactRows` (one row per subject, each value under its label; stays
  readable on a phone), `EndpointList` (public endpoints and what each
  returns), `ProofStrip` (short claims between hairlines), `Closing` (the
  last band: one large line, actions, the check), and `LegalDocument`,
  which renders an `@orangecheck/legal` document as it is (the shape is
  written out, so this package does not depend on that one).
- `Home.stories.tsx` uses the package's `ProofStrip` and `Closing` instead
  of its own copies.

### Added: protocol page blocks

Every block takes a protocol's slug and reads the rest from the registry,
so the six protocol pages are one page with six sets of data:

- `ProtocolGrid` (the six as cards in the fixed order, verb, line, Nostr
  kinds; `link: 'page' | 'tool'`), `AppCard` / `AppGrid` (name, line, the
  protocols it shows, status; `group: 'app' | 'public-good'`).
- `ProtocolHero` ("Protocol · provenance", title, lead, actions, art),
  `ProtocolNav` (the six as links, the current one underlined), `SpecCard`
  (repository, version, licence, kinds, test vectors; `size="sm"` is one
  line), `VerifyBox` (paste an id, envelope or link; a plain GET form to
  the tool's verify page without script, or `onVerify`), and
  `ComparisonTable` (systems side by side in words, one column tinted;
  on a phone each property is a card with the tinted answer first).
- `VerifyReport`: a statement (Good, Caution, Refused) with a title and a
  line, each check with its result in words, the facts, and "What this did
  not check". One shape for every verb's verify view.
- `SignMessage`: the message in a code well with copy, the site's browser
  wallet buttons, and a pasted signature for any other wallet.

### Added: dialogs, paging, codes, questions

- `confirm()` and `prompt()` (primitives): ask and wait. `confirm` takes
  `title`, `message`, `confirmLabel`, `cancelLabel`, `destructive` and is
  true only on the confirm button; `prompt` adds `label`, `placeholder`,
  `defaultValue`, `hint`, `secret`, `minLength` and `validate` and is the
  text or null. Mount `<DialogHost />` once; asks queue and open one at a
  time. With no host nothing is asked and the answer is no.
- `Pagination` (primitives): `pageIndex` counts from 0 (the name says so;
  four family callers once passed 1-based state to the classic one), with
  `pageSize`, `total`, `onPage`; "11–20 of 54" and Previous / Next. One page
  shows nothing; an index out of range warns in development.
- `QrCode` (primitives): `value`, `size`, `label`. Ink on a white tile in
  both modes, drawn as one SVG path at render, so it is in the server's HTML.
  Adds `qrcode` as a dependency.
- `Accordion` / `AccordionItem` (primitives) on `<details>`: works before
  script, find-in-page opens the matching item, `single` keeps one open.
  `Faq` (components) is questions and answers on it.

### Accessibility

- The focus ring is the deep orange (`#EA580B`) in light mode. The brand
  orange it used was 2.81:1 on the canvas and 2.93:1 on a card, under the
  3:1 a focus indicator needs. Dark mode keeps `#F66D36` (6.17:1).
- A checked `Switch` fills with the deep orange in both modes, so the track
  that carries its state clears 3:1 on a card and the white thumb clears 3:1
  on the track.
- `Badge tone="brand"` (and so "In testing") tints at 9%, not 12%: measured
  as painted, the 12% tint put its orange text at 4.50:1 on a card, on the
  line. It is 4.66:1 now.
- `yarn test` checks both pairs, and a new `check-mirror` step fails when an
  `appColors` value drifts from `tokens.css`. It found one: dark `border` was
  `#262626` in the mirror and `#2A2A2A` in the CSS; the mirror now matches,
  and gains `ring`.

### Stories

- The package names no person: it is built from the ochk.app design
  (iteration 2). Crediting the designer waits for their consent.

- No personal names: sample accounts are `you@example.com`.
- The words people read are the canonical ones: Balance, Account, account
  id, ways to sign in, Waiting, release schedule. No visible `did:oc:`.

## [0.6.1] — 2026-10-17

- The site header stays legible over dark bands: it was 70% opaque, so a
  dark section scrolling under it turned it into a grey slab with grey text.
  It is 90% opaque now (95% without backdrop blur).

## [0.6.0] — 2026-10-17

- `AppShell` gives phones a tab bar when `nav` holds two to five pages, each
  with an icon: the pages sit under the thumb, fixed to the bottom, clear of
  the home indicator. The active tab is named to screen readers, and a badge
  shows as a dot. The page leaves room under its content, toasts rise above
  the bar, and the menu button and place strip go, since the tabs hold every
  page and the active one names it. A `footer` keeps the menu button, which
  opens the sheet without the pages. Tablets keep the sheet; `sections`, or
  more than five pages, keep today's frame everywhere.

## [0.5.11] — 2026-10-16

- `ErrorBoundary` (components): one broken part of a page shows a sentence
  with a retry and a reload instead of blanking the page. `resetKey` clears it
  on navigation; `onError` reports it.
- The header's home link is read as "orangecheck home", not "Home", so its
  name starts with the word it shows.
- A `ScrollFade` that hides content takes keyboard focus, so a table or code
  block that scrolls sideways can be scrolled without a mouse.
- `HalftoneSphere` with `alt=""` is hidden from screen readers instead of
  being an image with no name.

## [0.5.10] — 2026-10-16

- Running text (`p`, `li`, `dd`, `figcaption`, `blockquote`) wraps with
  `text-wrap: pretty` across the app, so a paragraph no longer ends on one
  stranded word. Set once in the theme instead of per page.

## [0.5.9] — 2026-10-16

- `Field` with an `action` puts the hint under the input, not under the row,
  so on a phone it no longer lands beneath the button.
- `AppShell` takes `page`, naming the page in the place strip when it is not a
  nav item of its own; a page reached by URL no longer shows the item that
  merely highlights for it.

## [0.5.8] — 2026-10-16

- `SplitBar` sets every segment's figure at one size. Two sizes (0.4.2) left
  the small share's figure about 3px lower than its neighbour's. The single
  size still fits a segment at its minimum width.

## [0.5.7] — 2026-10-16

- `UsdApprox` rounds to cents. An amount under half a cent reads "< $0.01"
  instead of "≈ $0.0012", which read as false precision beside a sats figure.

## [0.5.6] — 2026-10-15

- `Field` takes an `action`: a button set beside the control (below it on a
  phone), so an input with its own button keeps its label, hint and error
  wiring instead of being laid out by hand.

## [0.5.5] — 2026-10-15

- `Prose` spacing and list rules skip anything inside `.not-prose`, so a
  `Notice` or card set in long-form text keeps its own layout. A notice title
  no longer picks up a paragraph margin and drops below its dot.

## [0.5.0] — 2026-10-15

- `SiteFooter` closes every page with the mark and the wordmark at display
  size, sized to the viewport so it never overflows; `signature={false}`
  leaves it out.

## [0.4.2] — 2026-10-15

- `SplitBar`: a share under 30% sets its figure smaller, so it fits its segment
  in a narrow card as well as a wide band.

## [0.4.1] — 2026-10-15

- Every page's opening settles in once on load (`oca-enter`, staggered through
  eyebrow, title, lead, actions and art). CSS only: it plays without script and
  stops under reduced motion.
- `SectionIntro` rises into place the first time it scrolls into view;
  `reveal={false}` keeps it still. It now takes only `className`, `style` and
  children, so an attribute it would drop is a type error.

## [0.4.0] — 2026-10-15

The signature pieces, so ochk.app can look like the deck feels instead of
like a slide pasted on a page.

- `HalftoneCanvas` and `HalftoneSphere live`: the deck portrait screened live
  on a 45° dot screen. It grows in from the centre, breathes, and parts around
  the pointer like a finger through sand. It sleeps offscreen, draws once and
  still under reduced motion, and keeps the static screen as the no-script
  fallback. The sphere gains a gloss and a floor shadow.
- `Crowd story` and `ScrollStory`: a pinned section sets `--p` as you scroll;
  the copies fall away one by one and the real figures grow and glow. Pure CSS
  variables, so scrolling re-renders nothing.
- `Reveal`, `Ticker`, `useInView`: content rises into place the first time it
  is seen; numbers count up from below the fold. Nothing on screen at load
  moves, and nothing is hidden without script.
- `PhoneFrame`, `BrowserFrame`, `FloatChip`: the product shown as an object.
- `IsoCheck tilt`: the check turns a few degrees toward the pointer under a
  warm light.
- A `Pages/Home` story composes all of it as the reference for ochk.app's home.

## [0.3.2] — 2026-10-15

- Sets `--oc-signin-arrow: none`, so the sign-in ceremony's submit labels carry
  no trailing arrow (auth-client ≥ 2.29) without a per-page override.

## [0.3.1] — 2026-10-15

- `ScrollFade` and `DocLayout` work where `ResizeObserver` or
  `IntersectionObserver` does not exist (old engines, jsdom tests).

## [0.3.0] — 2026-10-15

The patterns that made every page past the home page look unfinished, fixed
once here. Additive: every 0.2 call site still compiles.

- `PageHero` (public pages): eyebrow, display title, one-line lead, actions,
  optional art; `size="xl"` is the home page's. `variant="document"` and
  `DocHeader` + `DocLayout` (sticky table of contents on desktop, folded on a
  phone) for pages read top to bottom. A document's h1 is display-2, its h2s
  display-3, so the title is never smaller than its sections.
- `AppShell` takes `sections` (`{ id, label, title?, href, groups }`) and
  `persistent` groups. The sidebar shows a section switcher and only the
  current section's pages, so it fits a 900px screen without an inner scroll.
  On phones: wordmark in the top bar and a section › page strip under it. One
  content width (72rem) for every signed-in page. Duplicate page labels warn in
  development. `nav` still works.
- `PageHeader` takes its eyebrow from the shell's section; `eyebrow={null}`
  omits it.
- `StatGrid`: two to a row on a phone; the last tile fills its row, so a grid
  never ends in a hole; values line up whatever the labels wrap to. Give each
  `StatCard` a `raw` number and a grid of zeros becomes one `EmptyLine`
  (`empty` text, or force it with `isEmpty`).
- `DataTable`: `numeric`, `width`, `minWidth`, `truncate`, `primary` and
  `hideOnPhone` columns. Too wide, it scrolls with an edge fade; under 640px it
  becomes cards that keep every column's label (`phone="scroll"` opts out).
- `CodeBlock`: a header with its caption and a copy button, a dark well that
  scrolls sideways instead of cutting lines, `maxLines` to fold long samples.
- `Notice` has three looks: neutral, the orange accent (attention) and red (a
  real error). `info` and `success` render neutral, `warning` renders the
  accent, so no page can add a fourth colour. No tinted fills.
- `Badge`: `success` is a neutral pill with a green dot; `warning` and `info`
  alias the accent and neutral.
- `LoadingBlock` and `useTimedOut`: a loading state turns into a message with
  a retry after 12 seconds instead of spinning forever. `Skeleton` is visible
  on the canvas in both modes.
- `ScrollFade`: the sideways scroller tables, code and tabs use. `TabsList`
  scrolls on a phone with an edge that says there is more.
- Disabled buttons are one quiet grey pill in every variant.
- `Field`: hints sit under the control, so paired fields stay level;
  `optional` marks a field beside its label.
- `EmptyState` takes an `icon` and no longer shows the logo by default.
- `TruthTable` stacks status over text on a phone.
- `SiteFooter`: two link columns on a phone.
- Tokens: field borders 3:1 against the card (light `#8f8f8f`, dark
  `#6a6a6a`); in dark, a lifted secondary button, a lighter ink band with a
  hairline, and a code surface darker than any card. New `--oca-code-surface`,
  `--oca-code-line`, `--oca-band-line`, `--oca-skeleton`; their pairs are in
  the contrast check.

## [0.2.1] — 2026-10-15

- `SplitBar`: a small share keeps its figure inside its segment on a phone.

## [0.2.0] — 2026-10-15

- The hero sphere draws its stadium inside its own box, so the art can no longer
  reach into the headline beside it. The ball is lit from the upper left with a
  saturated rim, and the portrait is re-screened from the red channel: the
  orange no longer turns into a field of faint dots.
- `StatusPill`: one honest line with a live dot, for where something stands.
- `Crowd`: identical figures in perspective with a few real ones, for the
  bot-farm problem.
- `SplitBar`: where a payment goes, as one bar.

## [0.1.2] — 2026-10-15

- Sets `--oc-signin-*`, so the family sign-in ceremony (auth-client ≥ 2.27)
  renders in the app's type: sentence case, pill buttons, rounded fields.

## [0.1.1] — 2026-10-15

- The hero stadium is the deck's rounded square beside the sphere, not a tall
  pill around it. On the live page the pill's curve cut through the headline.

## [0.1.0] — 2026-10-15

First release: the ochk.app design system, from the ochk.app design (iteration 2).

- Tokens for light and dark, scoped to `data-oc-app="ochk"`. The deck's orange as
  text (2.81:1) is replaced by two darker shades of the same hue for display and
  small text; fills keep it.
- Inter (weight and optical size) and JetBrains Mono, self-hosted with
  metric-matched fallbacks.
- The isometric check measured from the deck, the app icon, the lockup, and the
  halftone sphere with `scripts/halftone.py` to make its dot layer.
- Primitives on Radix, composites for every slide of the deck, and the public and
  signed-in chrome.
- Contrast and isolation checks as `yarn test`.
