#!/usr/bin/env python3
"""Judge the third-party versions Renovate PRs add to their lockfiles: before a merge, or after a fan-out.

Renovate's minimumReleaseAge covers the @orangecheck/* packages alone. A family bump still makes yarn resolve
some ranges in the bumped package's tree again, to the newest version each admits, so a family PR can carry a
third-party release of any age. This reads every lockfile a PR changed, at the PR's head and at its merge base,
which is what the PR itself changed however it is merged, and asks the registry when each version was
published, whether it has npm provenance and whether it runs code at install: npm anonymously, and PyPI for a
uv.lock. It reads yarn.lock (v1), v2 or v3 package-lock.json and npm-shrinkwrap.json, and uv.lock (v1); a
monorepo's per-package lockfiles print as repo#PR:dir. Any other lockfile (yarn berry, pnpm, bun, npm v1,
another ecosystem's), or one that does not parse whole, is unread.

    fanout-thirdparty.py --gate REPO:PR --head SHA
    fanout-thirdparty.py --release --record FILE [--dry-run]
    fanout-thirdparty.py REPO:PR [REPO:PR ...] [--expect N]
    fanout-thirdparty.py --package NAME --since ISO [--until ISO] [--expect N]

--gate, the release-age action's step, judges each version new to a lockfile at SHA, the PR's head: a (name,
version, source) that lockfile did not hold at the merge base under any range. A range moved onto a version the
lockfile already held adds nothing, and family versions from their own registry are left to Renovate's window.
It posts oc/release-age on SHA and exits
  0  success: every new version is at least --min-age-hours (24) old;
  1  pending, "T held: ...": one is younger, and T is when the last of them comes of age. A GitHub or registry
     read that failed is the same short hold, its T 30 minutes ahead;
  2  failure, for a person: a version from outside its registry, one the registry has no publish time for, one
     that runs code at install (an npm install script or binding.gyp, or a PyPI release with no wheel), one
     without npm provenance where the release before it on its major line had it, or a lockfile this does not
     read. Age never clears these.
The full list goes to the job summary, since GitHub cuts a status description at 140 characters.

--release, a step of oc-packages' renovate.yml before Renovate runs, finds the org's open renovate/ PRs with one
GraphQL search and ticks the rebase box of each whose oc/release-age is pending with its T passed, so that run of
Renovate gives the PR a new head and its CI judges it again. It writes to FILE one line for each PR in a gated
repo (GATED) whose status has failed for over a day, that has been open over two days without success, or whose
head has gone two hours with no status, and for any read that failed. It exits 0 unless FILE cannot be written;
the workflow's last step fails on a line in FILE. --dry-run says what it would tick and ticks nothing.

The last two forms read merged PRs after the fact. The second lists every unarchived org repo's closed PRs (REST,
not search, so nothing waits on an index) and keeps those merged in the window from a renovate/ branch whose
lockfiles moved NAME; another ecosystem's lockfile there (FOREIGN_LOCKS, which cannot hold an npm package) is
passed over where NAME did not move. They print one line per package@version a PR added or moved, with the
lockfiles that took it and its age at merge, one line per PR read, then a summary. Exit 1 if any entry was under
--min-age-hours old at its PR's merge or needs a person as above; exit 2 if anything could not be read, or if
--expect names a PR count other than the one read, so an incomplete check never reads as clean.

GitHub is read with GH_TOKEN, or with `gh auth token` where that is unset (gh prefers a GITHUB_TOKEN in the
environment, so unset a stale one). Only --gate (a commit status) and --release without --dry-run (a PR body)
write anything.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tomllib
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

ORG = "orangecheck"
API = "https://api.github.com/"
REGISTRY = "https://registry.npmjs.org/"
PYPI = "https://pypi.org/pypi/"
PYPI_SIMPLE = "https://pypi.org/simple"
SOURCES = {"npm": "the npm registry", "pypi": "PyPI"}
CONTEXT = "oc/release-age"
# Repos whose gating job runs the release-age action. Each joins as its step lands, so --release never names a
# repo that cannot have a status.
GATED = ("oc-packages", "oc-me-demo-web", "oc-agent-web", "oc-analytics-web", "oc-app-web", "oc-attest-web",
         "oc-bot-web", "oc-btc-web", "oc-chat-web", "oc-cosign-web", "oc-forge-web", "oc-globe-web", "oc-lock-web",
         "oc-me-web", "oc-onboarding-examples", "oc-pledge-web", "oc-stamp-web", "oc-vault-extension", "oc-vault-web",
         "oc-vote-web", "oc-www", "oc-docs")
SHORT_HOLD = timedelta(minutes=30)
FAILED_TOO_LONG = timedelta(hours=24)
OPEN_TOO_LONG = timedelta(hours=48)
SILENT_TOO_LONG = timedelta(hours=2)
UNTICKED, TICKED = "- [ ] <!-- rebase-check -->", "- [x] <!-- rebase-check -->"
INSTALL_SCRIPTS = ("preinstall", "install", "postinstall")
FOREIGN_LOCKS = ("poetry.lock", "Pipfile.lock", "pdm.lock", "Cargo.lock", "go.sum", "Gemfile.lock",
                 "composer.lock", "flake.lock", "mix.lock", "pubspec.lock")
LOCKISH = re.compile(r"(\.lockb?|lock\.json|lock\.ya?ml|shrinkwrap\.json|^go\.sum)$")
TARBALL = re.compile(r"^https://registry\.(?:yarnpkg\.com|npmjs\.org)/((?:@[^/]+/)?[^/]+)/-/[^/]+\.tgz")
SEMVER = re.compile(r"^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$")
HELD = re.compile(r"(\d{4}-\d\d-\d\dT\d\d:\d\dZ) held: ")


class Unread(Exception):
    """Something the check needs could not be read; the run cannot call itself clean."""


class Unreadable(Unread):
    """A lockfile this cannot read whole, or a PR's file list cut short: reading again will not change it."""


class Absent(Unread):
    """The registry has no such package or version, or no publish time for it."""


def now():
    return datetime.now(timezone.utc)


def when(iso):
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(timezone.utc)


def stamp(t):
    return f"{t:%Y-%m-%dT%H:%M:%SZ}"


def family(name, eco):
    """A family package from its own registry is in Renovate's window, so it is never judged here."""
    return name.startswith("@orangecheck/") if eco == "npm" else name == "orangecheck"


def spec_name(spec):
    """The package a lockfile spec names: `a@^1`, `@s/a@^1`, or the target of `x@npm:@s/a@^1`."""
    if "@npm:" in spec:
        spec = spec.split("@npm:", 1)[1]
    at = spec.find("@", 1)
    return spec[:at] if at > 0 else spec


def parse_lock(text):
    """{spec: (name, version, 'npm', registry)} for a yarn 1 lockfile; registry is False for a non-registry entry.

    Raises Unreadable for anything it cannot read whole: no v1 header (yarn berry), a tab-indented line,
    a top-level line that is not an entry header, or an entry without a version."""
    if not text:
        return {}
    if not any(l.strip() == "# yarn lockfile v1" for l in text.splitlines()[:10]):
        raise Unreadable("no '# yarn lockfile v1' header (yarn berry?), which this does not read")
    out, specs, fields = {}, None, {}

    def close():
        if specs is None:
            return
        if "version" not in fields:
            raise Unreadable(f"entry {specs[0]} has no version")
        m = TARBALL.match(fields.get("resolved", ""))
        entry = (m.group(1) if m else spec_name(specs[0]), fields["version"], "npm", bool(m))
        out.update((s, entry) for s in specs)

    for n, line in enumerate(text.splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        if line[0] == "\t":
            raise Unreadable(f"line {n} is tab-indented")
        if not line.startswith(" "):
            close()
            if not line.rstrip().endswith(":"):
                raise Unreadable(f"line {n} is neither an entry header nor indented")
            specs, fields = [s.strip().strip('"') for s in line.rstrip().rstrip(":").split(", ")], {}
        elif line.startswith("  ") and not line.startswith("   "):
            key, _, value = line.strip().partition(" ")
            fields[key] = value.strip('"')
    close()
    return out


def parse_npm_lock(text):
    """{path: (name, version, 'npm', registry)} for an npm lockfile v2 or v3, from its packages map."""
    if not text:
        return {}
    try:
        doc = json.loads(text)
    except ValueError as e:
        raise Unreadable(f"not JSON: {e}") from e
    if doc.get("lockfileVersion", 1) < 2:
        raise Unreadable("an npm lockfile v1, which this does not read")
    if not isinstance(doc.get("packages"), dict):
        raise Unreadable("no packages map")
    out = {}
    for path, e in doc["packages"].items():
        if "node_modules/" not in path or e.get("link") or e.get("inBundle") or "version" not in e:
            continue  # the root, a workspace link, or a file that comes inside its parent's tarball
        m = TARBALL.match(e.get("resolved") or "")
        name = m.group(1) if m else e.get("name") or path.rsplit("node_modules/", 1)[1]
        out[path] = (name, e["version"], "npm", bool(m))
    return out


def parse_uv_lock(text):
    """{key: (name, version, 'pypi', registry)} for a uv.lock v1: every package but the project's own."""
    if not text:
        return {}
    try:
        doc = tomllib.loads(text)
    except tomllib.TOMLDecodeError as e:
        raise Unreadable(f"not TOML: {e}") from e
    if doc.get("version") != 1:
        raise Unreadable(f"a uv.lock version {doc.get('version')!r}, which this does not read")
    out = {}
    for p in doc.get("package") or []:
        source = p.get("source") or {}
        if "editable" in source or "virtual" in source:
            continue  # the project itself
        if "name" not in p or "version" not in p:
            raise Unreadable(f"package {p.get('name', '?')} has no version")
        key = f"{p['name']} {p['version']} {json.dumps(source, sort_keys=True)}"
        out[key] = (p["name"], p["version"], "pypi", source.get("registry") == PYPI_SIMPLE)
    return out


READERS = {"yarn.lock": parse_lock, "package-lock.json": parse_npm_lock, "npm-shrinkwrap.json": parse_npm_lock,
           "uv.lock": parse_uv_lock}


def moved(before, after):
    """Every entry after adds or resolves differently: what a PR added or moved."""
    return {e for spec, e in after.items() if before.get(spec) != e}


def new_versions(before, after):
    """Every entry after holds that before held under no spec: what a PR added to this lockfile."""
    return set(after.values()) - set(before.values())


def age_hours(published, at):
    return (at - published).total_seconds() / 3600


def install_scripts(version_doc):
    """Install-time scripts a version runs: its own, or node-gyp's implicit one for a binding.gyp."""
    scripts = [s for s in INSTALL_SCRIPTS if s in (version_doc.get("scripts") or {})]
    if version_doc.get("gypfile") and "install" not in scripts:
        scripts.append("gyp")
    if version_doc.get("hasInstallScript") and not scripts:
        scripts.append("hasInstallScript")
    return scripts


def has_provenance(version_doc):
    return bool((version_doc.get("dist") or {}).get("attestations"))


def previous(versions, version):
    """The highest release below version on its major line, prereleases left out; None when there is none."""
    m = SEMVER.match(version)
    if not m:
        return None
    key, best = tuple(map(int, m.groups()[:3])), None
    for v in versions:
        n = SEMVER.match(v)
        if not n or n.group(4):
            continue
        k = tuple(map(int, n.groups()[:3]))
        if k[0] == key[0] and k < key and (best is None or k > best[0]):
            best = (k, v)
    return best and best[1]


def judge(youngest, scripts, min_age, dropped=False):
    """The reasons an entry is flagged; empty when it is not. Every reason but the age is for a person."""
    reasons = []
    if youngest < min_age:
        reasons.append(f"under {min_age:g}h at merge")
    if scripts:
        reasons.append("install script")
    if dropped:
        reasons.append("provenance dropped")
    return reasons


def fetch_json(url):
    """An anonymous registry read: Absent on a 404, Unread on any other failure."""
    req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "fanout-thirdparty"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise (Absent if e.code == 404 else Unread)(f"{url}: HTTP {e.code}") from e
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        raise Unread(f"{url}: {e}") from e


def facts(entry, cache):
    """(published, scripts, provenance, dropped) for a registry entry; provenance is None for PyPI, which has none
    to compare. dropped: no provenance where the release before it on its major line had it."""
    name, version, eco, _ = entry
    if eco == "pypi":
        key = ("pypi", name, version)
        if key not in cache:
            cache[key] = fetch_json(f"{PYPI}{urllib.parse.quote(name)}/{urllib.parse.quote(version)}/json")
        files = cache[key].get("urls") or []
        times = [x["upload_time_iso_8601"] for x in files if x.get("upload_time_iso_8601")]
        if not times:
            raise Absent(f"{name}=={version}: PyPI has no files or no upload time for it")
        wheel = any(x.get("packagetype") == "bdist_wheel" for x in files)
        return min(when(t) for t in times), [] if wheel else ["no wheel"], None, False
    if name not in cache:
        cache[name] = fetch_json(REGISTRY + urllib.parse.quote(name, safe="@"))
    versions = cache[name].get("versions") or {}
    vdoc, published = versions.get(version), (cache[name].get("time") or {}).get(version)
    if not vdoc or not published:
        raise Absent(f"{name}@{version}: the registry has no such version or no publish time")
    prior = previous(versions, version)
    provenance = has_provenance(vdoc)
    dropped = prior is not None and has_provenance(versions[prior]) and not provenance
    return when(published), install_scripts(vdoc), provenance, dropped


_token = []


def gh_token():
    if not _token:
        token = os.environ.get("GH_TOKEN", "").strip()
        if not token:
            try:
                p = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True, timeout=30)
                token = p.stdout.strip() if p.returncode == 0 else ""
            except (OSError, subprocess.SubprocessError):
                token = ""
        if not token:
            raise Unread("no GitHub token: set GH_TOKEN, or sign gh in")
        _token.append(token)
    return _token[0]


def api(path, raw=False, method="GET", body=None):
    """One GitHub API call: its JSON, or with raw the file's text. Unread on any failure, its status named."""
    data = None if body is None else json.dumps(body).encode()
    headers = {"Accept": "application/vnd.github.raw" if raw else "application/vnd.github+json",
               "Authorization": f"Bearer {gh_token()}", "User-Agent": "fanout-thirdparty",
               "X-GitHub-Api-Version": "2022-11-28"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(API + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            text = r.read().decode()
    except urllib.error.HTTPError as e:
        raise Unread(f"{method} {path[:160]}: HTTP {e.code}") from e
    except (urllib.error.URLError, TimeoutError, OSError, UnicodeDecodeError) as e:
        raise Unread(f"{method} {path[:160]}: {e}") from e
    if raw:
        return text
    try:
        return json.loads(text) if text else None
    except ValueError as e:
        raise Unread(f"{method} {path[:160]}: not JSON") from e


def api_list(path):
    """Every item of a list endpoint, 100 a page, until a page comes back short."""
    out, page = [], 1
    while True:
        got = api(f"{path}{'&' if '?' in path else '?'}per_page=100&page={page}")
        if not isinstance(got, list):
            raise Unread(f"GET {path[:160]}: not a list")
        out += got
        if len(got) < 100:
            return out
        page += 1


def graphql(query, variables):
    got = api("graphql", method="POST", body={"query": query, "variables": variables}) or {}
    if got.get("errors") or not got.get("data"):
        raise Unread(f"GraphQL: {(got.get('errors') or [{}])[0].get('message', 'no data')}"[:300])
    return got["data"]


def pr_locks(repo, pull, package=None):
    """[(label, before, after)] and foreign for a PR read from pulls/N: each lockfile it changed, at its merge base and
    its head. Another lockfile it changed is Unreadable, except that with a package named, the FOREIGN_LOCKS ones
    come back in foreign for the caller to judge."""
    base, number, head = f"repos/{ORG}/{repo}", pull["number"], pull["head"]["sha"]
    files = [x["filename"] for x in api_list(f"{base}/pulls/{number}/files")]
    if len(files) != pull.get("changed_files"):
        raise Unreadable(f"{repo}#{number}: read {len(files)} of its {pull.get('changed_files')} changed files")
    leaf = lambda x: x.rsplit("/", 1)[-1]
    other = [x for x in files if LOCKISH.search(leaf(x)) and leaf(x) not in READERS]
    if other and (package is None or any(leaf(x) not in FOREIGN_LOCKS for x in other)):
        raise Unreadable(f"{repo}#{number} changed {', '.join(other)}, which this does not read")
    fork = ((api(f"{base}/compare/{pull['base']['sha']}...{head}") or {}).get("merge_base_commit") or {}).get("sha")
    if not fork:
        raise Unread(f"{repo}#{number}: no merge base for its head")
    locks = []
    for path in sorted(x for x in files if leaf(x) in READERS):
        url = f"{base}/contents/{urllib.parse.quote(path)}"
        try:
            before = api(f"{url}?ref={fork}", raw=True)
        except Unread as e:
            if "HTTP 404" not in str(e):
                raise
            before = ""  # new in this PR: every entry in it is added
        after = api(f"{url}?ref={head}", raw=True)
        label = f"{repo}#{number}" + (f":{path.rsplit('/', 1)[0]}" if "/" in path else "")
        try:
            locks.append((label, READERS[leaf(path)](before), READERS[leaf(path)](after)))
        except Unread as e:
            raise Unreadable(f"{repo}#{number} {path}: {e}") from e
    return locks, other


def renovate_prs(since, until):
    """([(repo, number)], [unread]) for every unarchived org repo's PR merged in the window from a renovate/
    branch; a repo whose list fails is unread and the rest are still listed."""
    repos = [r["name"] for r in api_list(f"orgs/{ORG}/repos") if not r.get("archived")]
    if not repos:
        raise Unread("the org listed no repos")
    lo, hi, out, unread = when(since), when(until), [], []
    for repo in repos:
        page = 1
        try:
            while True:
                listed = api(f"repos/{ORG}/{repo}/pulls?state=closed&sort=updated&direction=desc"
                             f"&per_page=100&page={page}")
                for p in listed:
                    if p.get("merged_at") and lo <= when(p["merged_at"]) <= hi and p["head"]["ref"].startswith("renovate/"):
                        out.append((repo, p["number"]))
                if len(listed) < 100 or when(listed[-1]["updated_at"]) < lo:  # updated_at >= merged_at
                    break
                page += 1
        except Unread as e:
            unread.append(f"{repo}'s PR list: {e}")
    return sorted(out), unread


def ceil_minute(t):
    floor = t.replace(second=0, microsecond=0)
    return floor if floor == t else floor + timedelta(minutes=1)


def short(text, limit=140):
    return text if len(text) <= limit else text[:limit - 3] + "..."


def gate(repo, number, head, min_age):
    """Judge one Renovate PR's head and post oc/release-age on it: (exit code, state, description)."""
    t0, person, held, ages, rows = now(), [], [], [], []

    def short_hold(why, detail):
        held.append((t0 + SHORT_HOLD, why))
        rows.append(f"unread: {detail}")

    try:
        pull = api(f"repos/{ORG}/{repo}/pulls/{number}")
        if pull["head"]["sha"] != head:
            raise Unread(f"{repo}#{number}'s head is now {pull['head']['sha'][:12]}: that head's run judges it")
        locks, _ = pr_locks(repo, pull)
        new = {}
        for label, before, after in locks:
            for e in new_versions(before, after):
                if not (e[3] and family(e[0], e[2])):
                    new.setdefault(e, []).append(label)
        cache = {}
        for e in sorted(new):
            name, version, eco, registry = e
            ident, where = f"{name}@{version}", ", ".join(sorted(new[e]))
            if not registry:
                person.append(f"{ident} not from {SOURCES[eco]}")
                rows.append(f"{ident}  not from {SOURCES[eco]}  person  ({where})")
                continue
            try:
                published, scripts, provenance, dropped = facts(e, cache)
            except Absent as x:
                person.append(f"{ident} has no publish time")
                rows.append(f"{ident}  {x}  person  ({where})")
                continue
            except Unread as x:
                short_hold(f"{ident} unread", x)
                continue
            age = age_hours(published, t0)
            reasons = judge(age, scripts, min_age, dropped)
            for_person = [r for r in reasons if not r.startswith("under ")]
            if for_person:
                person.append(f"{ident} {', '.join(for_person)}")
            elif reasons:
                held.append((published + timedelta(hours=min_age), f"{ident} {age:.1f}h old"))
            else:
                ages.append(age)
            verdict = "person" if for_person else "hold" if reasons else "pass"
            shown = "n/a" if provenance is None else "yes" if provenance else "no"
            rows.append(f"{ident}  published {stamp(published)}  {age:.1f}h old  provenance {shown}"
                        f"  install {','.join(scripts) or 'none'}  {verdict}  ({where})")
    except Unreadable as x:
        person.append(str(x))
        rows.append(f"unreadable: {x}")
    except Unread as x:
        short_hold("a read failed", x)
    except Exception as x:  # a crash is never a pass, and a retry will not mend it
        person.append(f"the gate crashed: {type(x).__name__}")
        rows.append(f"crashed: {type(x).__name__}: {x}")

    if person:
        code, state, desc = 2, "failure", "for a person: " + "; ".join(person)
    elif held:
        until = ceil_minute(max(t for t, _ in held))
        code, state, desc = 1, "pending", f"{until:%Y-%m-%dT%H:%MZ} held: " + "; ".join(x for _, x in held)
    else:
        n = len(ages)
        code, state = 0, "success"
        desc = (f"{n} new third-party version{'' if n == 1 else 's'}, youngest {min(ages):.1f}h" if ages
                else "no new third-party versions")
    status = {"state": state, "context": CONTEXT, "description": short(desc)}
    run = [os.environ.get(k, "") for k in ("GITHUB_SERVER_URL", "GITHUB_REPOSITORY", "GITHUB_RUN_ID")]
    if all(run):
        status["target_url"] = f"{run[0]}/{run[1]}/actions/runs/{run[2]}"
    try:
        api(f"repos/{ORG}/{repo}/statuses/{head}", method="POST", body=status)
    except Unread as x:
        rows.append(f"::error::could not post {CONTEXT}: {x}")
    rows.append(f"{CONTEXT}: {state}: {desc}")
    print("\n".join(rows))
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(f"### {CONTEXT} on {repo}#{number}\n\n" + "".join(f"- {r}\n" for r in rows))
    return code, state, desc


SEARCH = """query($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { number createdAt body headRefName repository { name }
      commits(last: 1) { nodes { commit { oid committedDate
        status { context(name: "oc/release-age") { state description createdAt } } } } } } }
  }
}"""


def open_renovate_prs():
    out, after = [], None
    for _ in range(10):
        found = graphql(SEARCH, {"q": f"org:{ORG} is:pr is:open label:renovate", "after": after})["search"]
        out += [n for n in found["nodes"] if n and "number" in n]
        if not found["pageInfo"]["hasNextPage"]:
            return out
        after = found["pageInfo"]["endCursor"]
    raise Unread("over 1,000 open Renovate PRs, more than one search returns")


def held_until(description):
    m = HELD.match(description or "")
    return when(m.group(1)) if m else None


def release(record, dry):
    """Tick each held PR whose time has come; write what has waited too long to record. Always 0 once written."""
    t0, notes = now(), []
    try:
        for pr in open_renovate_prs():
            repo, number, body = pr["repository"]["name"], pr["number"], pr.get("body") or ""
            if not pr.get("headRefName", "").startswith("renovate/"):
                continue
            commits = (pr.get("commits") or {}).get("nodes") or []
            commit = commits[-1]["commit"] if commits else {}
            status = (commit.get("status") or {}).get("context")
            state, gated = status and status.get("state"), repo in GATED
            note = lambda text: notes.append(f"{repo}#{number}: {text}")
            if state == "PENDING":
                until = held_until(status.get("description"))
                if until is None:
                    if gated:
                        note(f"{CONTEXT} is pending with no time to release it")
                elif until <= t0 and UNTICKED in body:
                    if dry:
                        print(f"would tick {repo}#{number}, held until {until:%Y-%m-%dT%H:%MZ}")
                    else:
                        try:
                            api(f"repos/{ORG}/{repo}/pulls/{number}", method="PATCH",
                                body={"body": body.replace(UNTICKED, TICKED, 1)})
                            print(f"ticked {repo}#{number}, held until {until:%Y-%m-%dT%H:%MZ}")
                        except Unread as e:
                            note(f"its rebase box could not be ticked: {e}")
                elif until <= t0 and TICKED not in body and gated:
                    note("held past its time with no rebase box to tick")
            if not gated:
                continue
            if state in ("FAILURE", "ERROR") and t0 - when(status["createdAt"]) > FAILED_TOO_LONG:
                note(f"{CONTEXT} has failed since {stamp(when(status['createdAt']))}: {status.get('description')}")
            elif state != "SUCCESS" and t0 - when(pr["createdAt"]) > OPEN_TOO_LONG:
                note(f"open since {stamp(when(pr['createdAt']))} without {CONTEXT} success")
            elif status is None and commit.get("committedDate") and \
                    t0 - when(commit["committedDate"]) > SILENT_TOO_LONG:
                note(f"head {commit.get('oid', '?')[:12]} has had no {CONTEXT} for over 2 hours")
    except Unread as e:
        notes.append(f"the release step could not read: {e}")
    except Exception as e:  # recorded, so the workflow's last step fails on it
        notes.append(f"the release step crashed: {type(e).__name__}: {e}")
    with open(record, "w", encoding="utf-8") as fh:
        fh.write("".join(f"{n}\n" for n in notes))
    for n in notes:
        print(f"recorded: {n}")
    return 0


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("prs", nargs="*", metavar="REPO:PR")
    ap.add_argument("--gate", metavar="REPO:PR")
    ap.add_argument("--head", metavar="SHA")
    ap.add_argument("--release", action="store_true")
    ap.add_argument("--record", metavar="FILE")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--package")
    ap.add_argument("--since")
    ap.add_argument("--until")
    ap.add_argument("--expect", type=int, help="the number of PRs the fan-out had; any other count read is unread")
    ap.add_argument("--min-age-hours", type=float, default=24.0)
    a = ap.parse_args(argv)
    if sum(map(bool, (a.prs, a.package, a.gate, a.release))) != 1 or (a.package and not a.since):
        ap.error("give REPO:PR pairs, --package with --since, --gate REPO:PR --head SHA, or --release --record FILE")
    if bool(a.gate) != bool(a.head) or bool(a.release) != bool(a.record) or (a.dry_run and not a.release):
        ap.error("--gate takes --head, and --release takes --record (and only it takes --dry-run)")
    if a.gate:
        repo, _, number = a.gate.partition(":")
        if not repo or not number.isdigit() or not re.fullmatch(r"[0-9a-f]{40}", a.head):
            ap.error(f"not REPO:PR and a full sha: {a.gate} {a.head}")
        return gate(repo, int(number), a.head, a.min_age_hours)[0]
    if a.release:
        return release(a.record, a.dry_run)

    unread, wanted, prs, candidates = [], [], [], 0
    if a.package:
        until = a.until or stamp(now())
        try:
            wanted, missed = renovate_prs(a.since, until)
            unread += missed
        except Unread as e:
            unread.append(str(e))
        candidates = len(wanted)
    else:
        for pair in a.prs:
            repo, _, number = pair.partition(":")
            if not repo or not number.isdigit():
                ap.error(f"not REPO:PR: {pair}")
            wanted.append((repo, int(number)))
    for repo, number in wanted:
        try:
            pull = api(f"repos/{ORG}/{repo}/pulls/{number}")
            if not pull.get("merged_at"):
                raise Unread(f"{repo}#{number} is {pull.get('state', '?')}, not merged")
            locks, foreign = pr_locks(repo, pull, a.package)
        except Unread as e:
            unread.append(str(e))
            continue
        if a.package and not any(e[0] == a.package for _, b, c in locks for e in moved(b, c)):
            continue  # not NAME's PR; a foreign lockfile cannot hold it
        if foreign:
            unread.append(f"{repo}#{number} changed {', '.join(foreign)}, which this does not read")
            continue
        prs.append((f"{repo}#{number}", when(pull["merged_at"]), locks))
    if a.package and not prs and not unread:
        unread.append(f"no PR merged in the window from a renovate/ branch moved {a.package}")
    if a.expect is not None and len(prs) != a.expect:
        unread.append(f"read {len(prs)} PRs, expected {a.expect}")

    taken = {}
    for _, merged_at, locks in prs:
        for label, before, after in locks:
            for e in moved(before, after):
                if not (e[3] and family(e[0], e[2])):
                    taken.setdefault(e, []).append((label, merged_at))

    cache, rows = {}, []
    for e, takers in taken.items():
        name, version, eco, registry = e
        where = ", ".join(sorted(label for label, _ in takers))
        if not registry:
            outside = f"not from {SOURCES[eco]}"
            rows.append(([outside], -1.0, f"{name}@{version}  {outside}", where))
            continue
        try:
            published, scripts, provenance, dropped = facts(e, cache)
        except Unread as x:
            unread.append(str(x))
            continue
        youngest = min(age_hours(published, m) for _, m in takers)
        reasons = judge(youngest, scripts, a.min_age_hours, dropped)
        shown = "n/a" if provenance is None else "yes" if provenance else "no"
        rows.append((reasons, youngest,
                     f"{name}@{version}  published {stamp(published)}  youngest {youngest:.1f}h at merge"
                     f"  provenance {shown}  install {','.join(scripts) or 'none'}", where))

    rows.sort(key=lambda r: (not r[0], r[1]))
    for reasons, _, text, where in rows:
        verdict = "FLAG " + "; ".join(reasons) if reasons else "ok"
        print(f"{text}  {verdict}  ({len(where.split(', '))}) {where}")
    for pr, merged_at, locks in sorted(prs):
        print(f"read: {pr} merged {stamp(merged_at)}, {len(locks)} lockfiles")
    for u in unread:
        print(f"unread: {u}")
    flagged = [r for r in rows if r[0]]
    count = lambda test: sum(1 for r in flagged if any(test(x) for x in r[0]))
    lockfiles = sum(len(locks) for _, _, locks in prs)
    found = f" of {candidates} renovate PRs merged in the window" if a.package else ""
    print(f"summary: {len(prs)} PRs read{found} ({lockfiles} lockfiles), {len(rows)} third-party versions added or"
          f" moved, {len(flagged)} flagged ({count(lambda x: x.startswith('under '))} under"
          f" {a.min_age_hours:g}h at merge, {count(lambda x: x == 'install script')} with an install script,"
          f" {count(lambda x: x == 'provenance dropped')} with provenance dropped,"
          f" {count(lambda x: x.startswith('not from '))} not from their registry), {len(unread)} unread")
    return 2 if unread else 1 if flagged else 0


def cli(argv):
    """main, with any crash printed as unread and exit 2: a crash must never read as clean or as a plain flag."""
    try:
        return main(argv)
    except Exception as e:
        print(f"unread: crashed: {type(e).__name__}: {e}")
        return 2


if __name__ == "__main__":
    sys.exit(cli(sys.argv[1:]))
