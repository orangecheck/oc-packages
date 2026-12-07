# Renovate — family-wide auto-bumper

When an `@orangecheck/*` package publishes a new version, this repo's
**Renovate** workflow fans the bump out to every consumer site in the
family. No more 22-repo manual sweep — publish, wait one day, and the
new version lands on every subdomain.

## What it does

- Runs Renovate every 30 minutes from 02:00 to 09:59 UTC (self-hosted
  via GitHub Actions), and it opens and updates branches only in that
  window
  (`schedule` and `updateNotScheduled: false` in
  [`renovate-global.json`](./renovate-global.json)). Every push to a
  family branch runs the consumer's paid CI with a build, and each
  release used to push it again, about three times a day per repo. Now
  the pushes fall in one window, usually one run. GitHub started about 16
  of the window's half-hourly runs a day in December 2026. Renovate checks
  the window by the clock when it runs, so a run outside it, even a late
  start, changed nothing, and none is scheduled there. Two things bypass
  `schedule` and so now wait for the next window, up to about 16.5
  hours: a vulnerability PR (third-party packages raise none, since
  every third-party update is off in `renovate-family.json`), and a box
  ticked on the Dependency Dashboard or on a PR. Run the workflow by hand
  to act on a ticked box sooner. Merging is
  unaffected: `merge-renovate` runs in the consumer's CI whenever its
  checks pass.
- Reads one rule set, [`renovate-family.json`](./renovate-family.json),
  which every repo's `renovate.json` extends as
  `github>orangecheck/oc-packages:renovate-family`. A repo's own
  `packageRules` come after it and win, so only a real difference lives
  in a repo (oc-docs' merge queue, the onboarding examples' PyPI SDK).
- For `@orangecheck/*` **patch + minor** bumps: opens one PR on
  `renovate/@orangecheck-(family)`. Renovate does **not** merge it. The
  consumer's own CI does: its `merge-renovate` job `needs` the gating jobs
  and rebase-merges the PR with `GITHUB_TOKEN` once they pass. Vercel then
  auto-deploys. A red gating job skips the merge and the PR stays open.
- Why CI merges instead of Renovate: this token cannot read check runs
  (403), so Renovate would merge on Vercel's status alone, before CI has
  run. It did exactly that to twelve repos on 2026-09-16. A ruleset
  cannot stop it either: Renovate acts as an org admin, and the admin
  bypass lets its merge through.
- For `@orangecheck/*` **major** bumps: opens a PR labelled
  `major-bump` for human review (these change wire shape).
- A **minor below 1.0** (`0.6.x` → `0.7.0`) is treated like a major: semver
  promises nothing there and Renovate marks it breaking (`matchIsBreaking`).
  Every such minor in a repo goes into one PR of its own
  (`renovate/@orangecheck-0.x-minors`), labelled `major-bump`, which no
  `merge-renovate` job matches: a person reads each CHANGELOG against what
  the repo imports and merges it. A 0.x patch stays in the family PR, and the
  family PR has no PR limit, so waiting PRs never hold it back.
- 1-day **stability window** — Renovate waits 24 h after a publish
  before opening any PR, family, 0.x minor or major. A
  yanked-within-24h publish never reaches a consumer.
- **Third-party release age.** The window above covers `@orangecheck/*`
  only, and a family bump can make yarn resolve a third-party range again,
  to a release of any age. So a Renovate PR's gating job starts with the
  `release-age` action (`.github/actions/release-age`, named at `@main`;
  the rule is `scripts/fanout-thirdparty.py --gate`). Before any checkout,
  it reads each lockfile the PR changed through the API and posts
  `oc/release-age` on the head:
  - success, when each third-party version new to a lockfile is a day old;
  - pending, `T held: ...`, while one is younger, T being when the last of
    them comes of age (a failed read holds for 30 minutes);
  - failure, for a person, when one comes from outside its registry, has
    no publish time, runs code at install, or lacks the npm provenance the
    release before it on its major line had.

  The step fails on a hold, so nothing installs the PR's lockfile and no
  merge job runs. `renovate.yml`'s first step ticks the rebase box of each
  held PR whose T has passed: Renovate then gives it a new head, and the
  repo's CI judges that head again and merges it the usual way. The
  workflow's last step fails while a PR in a gated repo (`GATED` in the
  script) has failed for over a day, been open two days without passing,
  or gone two hours unjudged. A release that must go in young goes in by
  hand, on a person's branch with its diff read, never by merging the held
  PR.

  A job loads each action it names when it starts, whether or not the step
  runs. So moving or removing `.github/actions/release-age` fails every
  gated job on every run, not only on Renovate's PRs; a case in
  `scripts/fanout-thirdparty-test.py` holds its path.
- Bundles every `@orangecheck/*` update visible at run time into one
  PR per consumer (`groupName: "@orangecheck/* (family)"`).

Result: net manual work on a routine publish — **zero**.

## Repos under management

The 22 repos listed in [`renovate-global.json`](./renovate-global.json) —
every repo that pins `@orangecheck/*` via npm, this one included. Add a new site by
appending it to that file _and_ dropping a `renovate.json` in its
repo (copy any existing one: it is the four `extends` and three limits),
_and_ adding the `merge-renovate` job to the
end of its CI workflow with `needs` naming its gating jobs. Without that
job the family PR opens and never merges.

`oc-packages` itself is also under management, and extends the same
rule set from its own [`renovate.json`](./renovate.json). Its family PR
is merged by `packages.yml`'s `merge-renovate` job after every package
builds; anything else opens for visibility and waits for a human. A
third-party bump that lands here propagates to every consumer via the
next npm publish, so each one is a deliberate decision.

## One-time setup (operator)

Renovate needs cross-repo write access, which the default
`GITHUB_TOKEN` does not grant. Provision a token once:

1. Mint a fine-grained PAT — https://github.com/settings/personal-access-tokens/new
   - **Resource owner:** `orangecheck`
   - **Repository access:** _All repositories_ (or just the 22 in
     `renovate-global.json`, this repo among them)
   - **Repository permissions:**
     - `Contents` → **Read and write**
     - `Issues` → **Read and write** (Renovate's initRepo GraphQL
       query asks for `repository.issues`, which 403s on private
       repos without this — the `:dependencyDashboard` extend also
       needs it to maintain the per-repo dashboard issue)
     - `Pull requests` → **Read and write**
     - `Commit statuses` → **Read and write** (without it Renovate
       pushes the branch, 403s reading `commits/{sha}/statuses`, logs
       "Error updating branch" and never opens the PR — so nothing
       auto-merges and the run still reports success)
     - `Workflows` → **Read and write** (so Renovate can update
       workflow files when those have dep refs)
     - `Dependabot alerts` → Read (optional — lets Renovate flag
       vulnerable deps in PR descriptions)
     - `Metadata` → Read (granted automatically)
   - **Organization permissions:** `Members` → Read-only
   - This list follows Renovate's own table for fine-grained tokens:
     https://docs.renovatebot.com/modules/platform/github/
   - **Expiration:** 1 year (renew via the calendar reminder you
     will set on the date you mint this token)
2. Copy the token. On `oc-packages`, save it as the
   **`RENOVATE_TOKEN`** repo secret —
   https://github.com/orangecheck/oc-packages/settings/secrets/actions/new
3. Trigger a first run manually to verify:
   `gh workflow run renovate.yml -R orangecheck/oc-packages` — or use
   the **Run workflow** button on the Actions tab. Set the `dryRun`
   input to `full` for the first run to preview what Renovate would
   do without actually opening any PRs / pushing any branches.

That is the entire setup. After this, you can ignore the workflow
unless it stops succeeding.

## Tuning

Change the family's behaviour in [`renovate-family.json`](./renovate-family.json):
every repo reads it on the next run (land it like any change here).

- Hotfix: lower `"minimumReleaseAge"` in its family rule, for the one
  release, and restore it after. A repo's own `renovate.json` does not
  need touching. That speeds only patches and minors at or above 1.0: a
  hotfix shipped as a 0.x minor or a major still waits on its own rule's
  window, and on a person. Either way the branch waits for the daily
  window; a hotfix that cannot wait is bumped by hand in the repo.
- Hold a release back from some repos until they are ready for it: a rule
  with `"matchRepositories"`, `"matchPackageNames"` and `"allowedVersions"`
  (for example `"<=1.18.2"`), with a description naming the unit that lifts
  it. The repo's own unit bumps the package and takes its name out of the
  rule. Holds today: none.

Tweak one repo's behaviour in that repo's `renovate.json`:

- Stop merging family bumps in one repo: delete that repo's
  `merge-renovate` job. (Renovate's own `automerge` is `false` everywhere
  and must stay that way — see "What it does".)
- Tighten the stability window:
  `"minimumReleaseAge": "3 days"`.
- Exclude a specific package:
  add a rule with `"matchPackageNames": ["@orangecheck/sdk"]` +
  `"enabled": false`.

Tweak global behaviour (which repos are processed, schedule) in
[`renovate-global.json`](./renovate-global.json) and
[`.github/workflows/renovate.yml`](./.github/workflows/renovate.yml).

## Why self-hosted instead of the Renovate SaaS app

The Mend Renovate GitHub App is free for OSS and a small free tier
for private use. Most OC consumer sites are private (per the family
privacy rule). Self-hosted via this workflow keeps Renovate free at
the family's scale, keeps the access token under OC control, and
fits the family's "we self-host the load-bearing infrastructure"
posture (alongside oc-btcpay-infra, oc-relay-ochk, etc.).
