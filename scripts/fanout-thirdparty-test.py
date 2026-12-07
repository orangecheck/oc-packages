#!/usr/bin/env python3
"""Cases for fanout-thirdparty.py, against stand-ins for GitHub's API, the npm registry and PyPI.

    python3 -I scripts/fanout-thirdparty-test.py

FANOUT_SCRIPT points it at another copy of the script, so a mutant can be run against these cases.
"""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import urllib.parse
from pathlib import Path

sys.dont_write_bytecode = True
SCRIPT = Path(os.environ.get("FANOUT_SCRIPT") or Path(__file__).resolve().parent / "fanout-thirdparty.py")
spec = importlib.util.spec_from_file_location("fanout", SCRIPT)
f = importlib.util.module_from_spec(spec)
spec.loader.exec_module(f)

when = f.when
PUB = "2026-12-07T02:04:19.141Z"  # the young release most cases age against: @noble/hashes 1.8.2


def entry(specs, name, version, registry=True):
    base = name.split("/")[-1]
    resolved = (f"https://registry.yarnpkg.com/{name}/-/{base}-{version}.tgz#0" if registry
                else f"https://codeload.github.com/x/{base}/tar.gz/{version}")
    head = ", ".join(f'"{s}"' if s.startswith("@") or " " in s else s for s in specs)
    return f'{head}:\n  version "{version}"\n  resolved "{resolved}"\n  integrity sha512-x\n  dependencies:\n    y "^1"\n'


def lock(*entries):
    return "# yarn lockfile v1\n\n\n" + "\n".join(entries)


def npm_lock(packages, version=3, root="1.0.0"):
    """An npm lockfile from {path: (version, extra fields)}; a registry tarball unless extra says otherwise."""
    out = {"": {"name": "x", "version": root}}
    for path, (v, extra) in packages.items():
        name = path.rsplit("node_modules/", 1)[-1]
        out[path] = {"version": v, "resolved": f"https://registry.npmjs.org/{name}/-/{name.split('/')[-1]}-{v}.tgz",
                     "integrity": "sha512-x", **extra}
    return json.dumps({"name": "x", "lockfileVersion": version, "requires": True, "packages": out}, indent=2)


PYPI_SRC = '{ registry = "https://pypi.org/simple" }'


def uv_lock(*packages, version=1, project="0.1.0"):
    """A uv.lock from (name, version, source) triples, after the project's own virtual package."""
    out = [f"version = {version}", 'requires-python = ">=3.11"', "",
           "[[package]]", 'name = "example"', f'version = "{project}"', 'source = { virtual = "." }', ""]
    for name, v, source in packages:
        out += ["[[package]]", f'name = "{name}"', f'version = "{v}"', f"source = {source}", ""]
    return "\n".join(out)


def release_json(*files):
    """PyPI's JSON for one release, from (packagetype, upload time) per file."""
    return {"urls": [{"packagetype": t, "upload_time_iso_8601": u} for t, u in files]}


BASE = [entry(["@orangecheck/wallet-adapter@^0.9.0"], "@orangecheck/wallet-adapter", "0.9.0"),
        entry(["@noble/hashes@1.8.0", "@noble/hashes@^1.8.0"], "@noble/hashes", "1.8.0"),
        entry(["jose@^6.2.0"], "jose", "6.2.1")]


class World:
    """GitHub's API and the registries. prs: {repo#n: (merged_at, head_ref, before, after)}, or (merged_at, head_ref,
    {path: (before, after)}) for a PR that changed several files; a None side is a 404. Lockfiles are served raw and
    only at the PR's merge base (f-) and head (a sha from head()): a read at its base branch tip (b-) or anywhere
    else fails the case. meta: {repo#n: {field: value}} overrides a PR's REST fields; meta["filler"] = {repo: k}
    puts k newer non-renovate PRs ahead of the repo's real ones in its closed-PR list; meta["extra_files"] =
    {repo#n: k} and meta["extra_repos"] = k put k other names ahead of the real ones; meta["fail"] = {path prefix:
    HTTP code} fails those calls, and meta["registry_fail"] = {name} that package's registry read; meta["search"]
    is the pages of nodes the GraphQL search answers. Every list is served 100 a page, so a reader that stops
    after the first misses the rest, and an archived repo is listed whose read fails the case. Writes fail the case
    unless meta["writable"]; each one is kept in writes. A call the stand-in refuses fails the case even when the
    script turns it into an unread line. packuments: {name: packument}; pypi: {(name, version): release json}."""

    PR_QUERY = {"state": ["closed"], "sort": ["updated"], "direction": ["desc"]}

    def __init__(self, prs, packuments, meta=None, pypi=None):
        self.prs = {k: v if len(v) == 3 else (v[0], v[1], {"yarn.lock": (v[2], v[3])}) for k, v in prs.items()}
        self.meta, self.packuments, self.pypi = meta or {}, packuments, pypi or {}
        self.fetched, self.pages, self.refused, self.writes, self.summary, self.record = [], [], [], [], "", None
        self.heads = {self.head(k): k for k in self.prs}

    @staticmethod
    def head(key):
        return hashlib.sha1(key.encode()).hexdigest()

    def api(self, path, raw=False, method="GET", body=None):
        try:
            return self.serve(path, raw, method, body)
        except AssertionError as e:
            self.refused.append(str(e))
            raise

    def serve(self, path, raw, method, body):
        for prefix, code in self.meta.get("fail", {}).items():
            if path.startswith(prefix):
                raise f.Unread(f"{method} {path}: HTTP {code}")
        if path == "graphql":
            assert method == "POST" and not raw, path
            return self.search(body)
        if method != "GET":
            assert self.meta.get("writable") and not raw, f"a write in a case that allows none: {method} {path}"
            self.writes.append((method, path, body))
            return {}
        where, _, q = path.partition("?")
        query = urllib.parse.parse_qs(q)

        def paged(items):
            assert query.pop("per_page", None) == ["100"], f"{path} is not read 100 a page"
            page = int(query.pop("page")[0])
            assert (page - 1) * 100 <= len(items), f"asked {where} for page {page} past its last"
            return items[(page - 1) * 100:page * 100], page

        if where == f"orgs/{f.ORG}/repos":
            names = [f"oc-{i:04d}" for i in range(self.meta.get("extra_repos", 0))]
            names += sorted({k.split("#")[0] for k in self.prs})
            items, _ = paged([{"name": n, "archived": False} for n in names] + [{"name": "oc-gone", "archived": True}])
            assert not query, path
            return items
        parts = where.split("/")
        assert parts[:2] == ["repos", f.ORG] and parts[2] != "oc-gone", f"read {path}"
        repo, rest = parts[2], "/".join(parts[3:])
        if rest == "pulls":
            rows = [(10000 + i, "feature/x", "2026-12-07T02:59:00Z", "2026-12-07T03:00:00Z")
                    for i in range(self.meta.get("filler", {}).get(repo, 0))]
            rows += [(int(k.split("#")[1]), ref, m, self.meta.get(k, {}).get("updated_at", m))
                     for k, (m, ref, _) in self.prs.items() if k.startswith(repo + "#")]
            rows.sort(key=lambda r: when(r[3]), reverse=True)
            items, page = paged(rows)
            assert query == self.PR_QUERY, path
            self.pages.append((repo, page))
            return [{"number": n, "head": {"ref": ref}, "merged_at": m, "updated_at": u} for n, ref, m, u in items]
        if rest.startswith("pulls/"):
            key = f"{repo}#{parts[4]}"
            if key not in self.prs:
                raise f.Unread(f"GET {path}: HTTP 404")
            merged, ref, files = self.prs[key]
            extra = [f"src/f{i:04d}.ts" for i in range(self.meta.get("extra_files", {}).get(key, 0))]
            if rest.endswith("/files"):
                items, _ = paged([{"filename": x} for x in extra + list(files)])
                assert not query and len(parts) == 6, path
                return items
            assert not query and len(parts) == 5, path
            return {"number": int(parts[4]), "state": "closed" if merged else "open", "merged_at": merged,
                    "changed_files": len(extra) + len(files), "head": {"sha": self.head(key), "ref": ref},
                    "base": {"sha": f"b-{key}", "ref": "main"}, **self.meta.get(key, {})}
        if rest.startswith("compare/"):
            base, head = rest[len("compare/"):].split("...")
            assert base.startswith(f"b-{repo}#") and head == self.head(base[2:]) and not query, rest
            return {"merge_base_commit": {"sha": f"f-{base[2:]}"}}
        if rest.startswith("contents/"):
            file, ref = urllib.parse.unquote(rest[len("contents/"):]), query.get("ref", [""])[0]
            key = ref[2:] if ref.startswith("f-") else self.heads.get(ref, "")
            assert raw and key.startswith(repo + "#") and list(query) == ["ref"], f"read {file} at {ref}"
            text = self.prs[key][2][file][0 if ref.startswith("f-") else 1]
            if text is None:
                raise f.Unread(f"GET {path}: HTTP 404")
            return text
        raise AssertionError(f"unexpected call {method} {path}")

    def search(self, body):
        pages = self.meta.get("search", [[]])
        assert body["variables"]["q"] == "org:orangecheck is:pr is:open label:renovate", body
        i = int(body["variables"]["after"] or 0)
        return {"data": {"search": {"pageInfo": {"hasNextPage": i + 1 < len(pages), "endCursor": str(i + 1)},
                                    "nodes": pages[i]}}}

    def fetch_json(self, url):
        if url.startswith(f.PYPI):
            name, version = (urllib.parse.unquote(x) for x in url[len(f.PYPI):].split("/")[:2])
            self.fetched.append(f"{name}=={version}")
            if (name, version) not in self.pypi:
                raise f.Absent(f"{url}: HTTP 404")
            return self.pypi[(name, version)]
        name = url[len(f.REGISTRY):].replace("%2F", "/")
        self.fetched.append(name)
        if name in self.meta.get("registry_fail", ()):
            raise f.Unread(f"{url}: HTTP 503")
        if name not in self.packuments:
            raise f.Absent(f"{url}: HTTP 404")
        return self.packuments[name]


def packument(name, *versions):
    """versions: (version, published, extra version fields)."""
    return {"name": name, "time": {v: t for v, t, _ in versions},
            "versions": {v: {"name": name, "version": v, **x} for v, _, x in versions}}


PROV = {"dist": {"attestations": {"url": "x", "provenance": {"predicateType": "https://slsa.dev/provenance/v1"}}}}
REGISTRY = {"@noble/hashes": packument("@noble/hashes", ("1.8.0", "2025-04-07T12:00:00.000Z", PROV), ("1.8.2", PUB, PROV)),
            "jose": packument("jose", ("6.2.1", "2026-10-01T00:00:00.000Z", {}), ("6.3.0", "2026-12-05T09:42:21.781Z", PROV))}
RUN_ENV = {"GITHUB_SERVER_URL": "https://github.com", "GITHUB_REPOSITORY": "orangecheck/oc-a", "GITHUB_RUN_ID": "7"}


def run(world, *argv, at=None):
    """The script's exit code and printed lines, with the world standing in; at fixes its clock. The job summary
    and a --release record land in world.summary and world.record."""
    out, argv = io.StringIO(), list(argv)
    saved = f.api, f.fetch_json, f.now
    f.api, f.fetch_json = world.api, world.fetch_json
    if at:
        f.now = lambda: when(at)
    with tempfile.TemporaryDirectory() as tmp:
        summary, record = Path(tmp) / "summary.md", Path(tmp) / "record.txt"
        if "--release" in argv:
            argv += ["--record", str(record)]
        env = dict(RUN_ENV, GITHUB_STEP_SUMMARY=str(summary))
        kept = {k: os.environ.get(k) for k in env}
        os.environ.update(env)
        try:
            with contextlib.redirect_stdout(out):
                code = f.cli(argv)
        finally:
            f.api, f.fetch_json, f.now = saved
            for k, v in kept.items():
                os.environ.pop(k) if v is None else os.environ.__setitem__(k, v)
        world.summary = summary.read_text() if summary.exists() else ""
        world.record = record.read_text().splitlines() if record.exists() else None
    assert not world.refused, f"the stand-in refused {world.refused}"
    return code, out.getvalue().splitlines()


def line(lines, prefix):
    hits = [l for l in lines if l.startswith(prefix + " ")]
    assert len(hits) == 1, f"want one line for {prefix}, got {hits} in {lines}"
    return hits[0]


def bumped(*extra, hashes="1.8.2", jose="6.2.1"):
    """A wallet-adapter 0.9.1 lockfile: the family move plus the transitive ones named."""
    return lock(entry(["@orangecheck/wallet-adapter@^0.9.1"], "@orangecheck/wallet-adapter", "0.9.1"),
                entry(["@noble/hashes@1.8.0", "@noble/hashes@^1.8.0"], "@noble/hashes", hashes),
                entry(["jose@^6.2.0"], "jose", jose), *extra)


CASES = []


def case(fn):
    CASES.append(fn)
    return fn


@case
def a_version_minutes_old_at_merge_is_flagged_on_every_repo_that_took_it():
    w = World({"oc-agent-web#74": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), bumped()),
               "oc-docs#600": ("2026-12-07T02:34:05Z", "renovate/x", lock(*BASE), bumped(jose="6.3.0")),
               "oc-www#99": ("2026-12-07T02:33:04Z", "renovate/x", lock(*BASE), bumped(hashes="1.8.0"))}, REGISTRY)
    code, out = run(w, "oc-agent-web:74", "oc-docs:600", "oc-www:99")
    assert code == 1, out
    h = line(out, "@noble/hashes@1.8.2")
    assert "FLAG under 24h at merge" in h and "youngest 0.2h at merge" in h, h
    assert h.endswith("(2) oc-agent-web#74, oc-docs#600"), h
    j = line(out, "jose@6.3.0")
    assert "  ok  " in j and "youngest 40.9h at merge" in j and "provenance yes" in j, j
    assert not any("wallet-adapter" in l for l in out), out
    assert out[-1].startswith("summary: 3 PRs read (3 lockfiles), 2 third-party versions added or moved, 1 flagged"
                              " (1 under 24h"), out


@case
def age_is_taken_at_each_merge_and_the_youngest_decides():
    old = "2026-12-08T08:00:00Z"  # 30h after publish
    w = World({"oc-a#1": (old, "renovate/x", lock(*BASE), bumped()),
               "oc-b#2": ("2026-12-07T04:04:19Z", "renovate/x", lock(*BASE), bumped())}, REGISTRY)
    code, out = run(w, "oc-a:1", "oc-b:2")
    assert code == 1, out
    h = line(out, "@noble/hashes@1.8.2")
    assert "youngest 2.0h at merge" in h and "FLAG under 24h" in h, h


@case
def the_bound_is_24h_at_merge_on_either_side():
    w = World({"oc-a#1": ("2026-12-08T01:34:19Z", "renovate/x", lock(*BASE), bumped())}, REGISTRY)
    code, out = run(w, "oc-a:1")
    h = line(out, "@noble/hashes@1.8.2")
    assert code == 1 and "youngest 23.5h at merge" in h and "FLAG under 24h" in h, out
    w = World({"oc-a#1": ("2026-12-08T03:04:19Z", "renovate/x", lock(*BASE), bumped())}, REGISTRY)
    code, out = run(w, "oc-a:1")
    assert code == 0, out
    h = line(out, "@noble/hashes@1.8.2")
    assert "youngest 25.0h at merge" in h and h.split("  ")[-2] == "ok", h
    code, out = run(w, "oc-a:1", "--min-age-hours", "26")
    assert code == 1 and "FLAG under 26h at merge" in line(out, "@noble/hashes@1.8.2"), out


@case
def exactly_24h_at_merge_is_not_under_24h_and_passes():
    w = World({"oc-a#1": ("2026-12-08T02:04:19.141Z", "renovate/x", lock(*BASE), bumped())}, REGISTRY)
    code, out = run(w, "oc-a:1")
    h = line(out, "@noble/hashes@1.8.2")
    assert code == 0 and "youngest 24.0h at merge" in h and h.split("  ")[-2] == "ok", out


@case
def a_spec_moved_onto_a_version_already_locked_is_listed():
    before = lock(*BASE, entry(["@noble/curves@1.9.7"], "@noble/curves", "1.9.7"),
                  entry(["@noble/curves@^1.9.0"], "@noble/curves", "1.9.1"))
    after = lock(*BASE[1:], entry(["@orangecheck/wallet-adapter@^0.9.1"], "@orangecheck/wallet-adapter", "0.9.1"),
                 entry(["@noble/curves@1.9.7", "@noble/curves@^1.9.0"], "@noble/curves", "1.9.7"))
    reg = dict(REGISTRY, **{"@noble/curves": packument("@noble/curves", ("1.9.7", "2025-08-01T00:00:00.000Z", {}))})
    code, out = run(World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", before, after)}, reg), "oc-a:1")
    assert code == 0, out
    assert "provenance no" in line(out, "@noble/curves@1.9.7"), out


@case
def every_yarn_lock_a_pr_changed_is_read_and_named_by_its_directory():
    two = {"app-design/yarn.lock": (lock(*BASE), bumped()), "auth-client/yarn.lock": (lock(*BASE), bumped(jose="6.3.0")),
           "app-design/package.json": (None, None), "new/yarn.lock": (None, lock(BASE[2]))}
    w = World({"oc-packages#562": ("2026-12-07T03:04:18Z", "renovate/x", two)}, REGISTRY)
    code, out = run(w, "oc-packages:562")
    assert code == 1, out
    h = line(out, "@noble/hashes@1.8.2")
    assert h.endswith("(2) oc-packages#562:app-design, oc-packages#562:auth-client") and "youngest 1.0h" in h, h
    assert line(out, "jose@6.3.0").endswith("(1) oc-packages#562:auth-client"), out
    assert line(out, "jose@6.2.1").endswith("(1) oc-packages#562:new"), out
    assert out[-1].startswith("summary: 1 PRs read (3 lockfiles), 3 third-party"), out


@case
def a_lockfile_this_cannot_read_is_unread_and_none_changed_is_clean():
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", {"pnpm-lock.yaml": (None, None),
                                                                     "py/Cargo.lock": (None, None)}),
               "oc-b#2": ("2026-12-07T02:18:56Z", "renovate/x", {"yarn.lock": (lock(*BASE), None)}),
               "oc-c#3": ("2026-12-07T02:18:56Z", "renovate/x", {"package.json": (None, None)})}, REGISTRY)
    code, out = run(w, "oc-a:1", "oc-b:2")
    assert code == 2, out
    assert "unread: oc-a#1 changed pnpm-lock.yaml, py/Cargo.lock, which this does not read" in out, out
    assert any(l.startswith("unread: GET repos/orangecheck/oc-b/contents/yarn.lock?ref=") and l.endswith("HTTP 404")
               for l in out), out
    code, out = run(w, "oc-c:3")
    assert code == 0 and out == ["read: oc-c#3 merged 2026-12-07T02:18:56Z, 0 lockfiles",
                                 "summary: 1 PRs read (0 lockfiles), 0 third-party versions added or moved, 0 flagged"
                                 " (0 under 24h at merge, 0 with an install script, 0 with provenance dropped,"
                                 " 0 not from their registry),"
                                 " 0 unread"], out


@case
def an_npm_lockfile_is_read_by_path_and_its_links_and_bundled_files_are_not_entries():
    base = {"node_modules/@orangecheck/auth-core": ("2.36.0", {}), "node_modules/@noble/hashes": ("1.8.0", {}),
            "node_modules/x/node_modules/jose": ("6.2.1", {}), "packages/site": ("1.0.0", {"link": True}),
            "node_modules/x/node_modules/inner": ("9.9.9", {"inBundle": True, "resolved": None}),
            "node_modules/old": ("1.0.0", {})}
    after = dict(base, **{"node_modules/@orangecheck/auth-core": ("2.37.0", {}), "node_modules/@noble/hashes": ("1.8.2", {}),
                          "node_modules/x/node_modules/jose": ("6.3.0", {}), "packages/site": ("1.0.1", {"link": True}),
                          "node_modules/x/node_modules/inner": ("9.9.8", {"inBundle": True, "resolved": None}),
                          "node_modules/alias": ("1.8.2", {"name": "@noble/hashes",
                                                           "resolved": "https://registry.npmjs.org/@noble/hashes/-/hashes-1.8.2.tgz"})})
    del after["node_modules/old"]
    w = World({"oc-onboarding-examples#25": ("2026-12-07T02:18:56Z", "renovate/x",
                                             {"node-next/package-lock.json": (npm_lock(base), npm_lock(after, root="1.0.1"))})}, REGISTRY)
    code, out = run(w, "oc-onboarding-examples:25")
    assert code == 1, out
    h = line(out, "@noble/hashes@1.8.2")
    assert "FLAG under 24h" in h and h.endswith("(1) oc-onboarding-examples#25:node-next"), h
    assert line(out, "jose@6.3.0").split("  ")[-2] == "ok", out
    assert out[-1].startswith("summary: 1 PRs read (1 lockfiles), 2 third-party versions"), out
    v1 = {"node-next/package-lock.json": (npm_lock(base, version=1), npm_lock(after, version=1))}
    code, out = run(World({"oc-o#2": ("2026-12-07T02:18:56Z", "renovate/x", v1)}, REGISTRY), "oc-o:2")
    assert code == 2 and "unread: oc-o#2 node-next/package-lock.json: an npm lockfile v1, which this does not read" in out, out


@case
def a_pr_is_read_from_its_merge_base_to_its_head_and_must_be_merged():
    # A PR landed by rebase has a merge commit that holds only its last commit. The stand-in serves lockfiles
    # at the merge base and head alone, so any other ref fails every case; here the base branch has moved past
    # the merge base.
    w = World({"oc-packages#557": ("2026-12-09T00:08:01Z", "batch-1205", {"auth-client/yarn.lock": (lock(*BASE), bumped())}),
               "oc-a#2": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), bumped())},
              REGISTRY, meta={"oc-a#2": {"merged_at": None, "state": "open"}})
    code, out = run(w, "oc-packages:557")
    assert code == 0 and line(out, "@noble/hashes@1.8.2").endswith("(1) oc-packages#557:auth-client"), out
    assert "read: oc-packages#557 merged 2026-12-09T00:08:01Z, 1 lockfiles" in out, out
    code, out = run(w, "oc-a:2")
    assert code == 2 and "unread: oc-a#2 is open, not merged" in out, out


@case
def a_lockfile_that_does_not_parse_whole_is_unread():
    berry = '# This file is generated by running "yarn install" inside your project.\n\n__metadata:\n  version: 8\n\n"jose@npm:^6.2.0":\n  version: 6.3.0\n'
    tabbed = lock(*BASE).replace("\n  ", "\n\t")
    headless = lock(*BASE).replace("  version \"6.2.1\"\n", "")
    stray = lock(*BASE) + "\nnot an entry\n"
    for name, after, why in (("berry", berry, "no '# yarn lockfile v1' header"), ("tabbed", tabbed, "is tab-indented"),
                             ("headless", headless, "entry jose@^6.2.0 has no version"),
                             ("stray", stray, "is neither an entry header nor indented")):
        w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), after)}, REGISTRY)
        code, out = run(w, "oc-a:1")
        assert code == 2 and any(l.startswith("unread: oc-a#1 yarn.lock: ") and why in l for l in out), (name, out)
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(), lock())}, REGISTRY)
    code, out = run(w, "oc-a:1")
    assert code == 0 and "0 third-party versions" in out[-1], out
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", {"package-lock.json": (None, json.dumps({"lockfileVersion": 3}))})}, REGISTRY)
    code, out = run(w, "oc-a:1")
    assert code == 2 and "unread: oc-a#1 package-lock.json: no packages map" in out, out


@case
def a_family_name_from_outside_the_registry_is_flagged_not_skipped():
    after = bumped(entry(["@orangecheck/evil@github:x/evil"], "@orangecheck/evil", "1.0.0", registry=False), hashes="1.8.0")
    code, out = run(World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), after)}, REGISTRY), "oc-a:1")
    assert code == 1 and "FLAG not from the npm registry" in line(out, "@orangecheck/evil@1.0.0"), out


@case
def a_move_from_the_registry_to_a_git_source_at_the_same_version_is_listed():
    after = lock(BASE[0], BASE[1], entry(["jose@^6.2.0"], "jose", "6.2.1", registry=False))
    code, out = run(World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), after)}, REGISTRY), "oc-a:1")
    assert code == 1 and "FLAG not from the npm registry" in line(out, "jose@6.2.1"), out


@case
def expect_names_the_fan_out_and_any_other_count_is_unread():
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), bumped(hashes="1.8.0"))}, REGISTRY)
    assert run(w, "oc-a:1", "--expect", "1")[0] == 0
    code, out = run(w, "oc-a:1", "--expect", "2")
    assert code == 2 and "unread: read 1 PRs, expected 2" in out, out


@case
def by_package_pages_each_repo_until_the_window_and_keeps_only_its_merges():
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), bumped()),
               "oc-a#2": ("2026-12-07T01:59:59Z", "renovate/x", lock(*BASE), bumped()),
               "oc-a#3": ("2026-12-07T03:00:01Z", "renovate/x", lock(*BASE), bumped()),
               "oc-b#4": ("2026-12-07T02:20:00Z", "renovate/y", lock(*BASE), bumped())},
              REGISTRY, meta={"filler": {"oc-a": 100}})
    code, out = run(w, "--package", "@orangecheck/wallet-adapter", "--since", "2026-12-07T02:00:00Z",
                    "--until", "2026-12-07T03:00:00Z", "--expect", "2")
    assert code == 1, out
    assert line(out, "@noble/hashes@1.8.2").endswith("(2) oc-a#1, oc-b#4"), out
    assert out[-1].startswith("summary: 2 PRs read of 2 renovate PRs merged in the window (2 lockfiles)"), out
    assert ("oc-a", 2) in w.pages and ("oc-a", 3) not in w.pages and ("oc-b", 2) not in w.pages, w.pages


@case
def an_entry_is_judged_by_the_tarball_it_fetches_not_the_name_it_was_asked_for():
    # a lockfile edited so that jose's range fetches another package: the tarball names what installs
    after = lock(BASE[0], BASE[1], entry(["jose@^6.2.0"], "jose-evil", "6.3.0"))
    reg = dict(REGISTRY, **{"jose-evil": packument("jose-evil", ("6.3.0", "2026-12-07T02:10:00.000Z", {}))})
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), after)}, reg)
    code, out = run(w, "oc-a:1")
    assert code == 1 and "FLAG under 24h" in line(out, "jose-evil@6.3.0"), out
    assert not any(l.startswith("jose@") for l in out) and "jose" not in w.fetched, (out, w.fetched)


@case
def every_page_of_a_long_file_list_and_of_the_org_repo_list_is_read():
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), bumped())}, REGISTRY,
              meta={"extra_files": {"oc-a#1": 150}, "extra_repos": 120})
    code, out = run(w, "oc-a:1")
    assert code == 1 and line(out, "@noble/hashes@1.8.2").endswith("(1) oc-a#1"), out
    code, out = run(w, "--package", "@orangecheck/wallet-adapter", "--since", "2026-12-07T02:00:00Z",
                    "--until", "2026-12-07T03:00:00Z", "--expect", "1")
    assert code == 1 and out[-1].startswith("summary: 1 PRs read of 1 renovate PRs merged in the window"), out


@case
def a_repo_whose_pr_list_fails_is_unread_and_the_others_are_still_read():
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), bumped()),
               "oc-b#4": ("2026-12-07T02:20:00Z", "renovate/y", lock(*BASE), bumped())},
              REGISTRY, meta={"fail": {"repos/orangecheck/oc-a/pulls?": 502}})
    code, out = run(w, "--package", "@orangecheck/wallet-adapter", "--since", "2026-12-07T02:00:00Z",
                    "--until", "2026-12-07T03:00:00Z")
    assert code == 2 and line(out, "@noble/hashes@1.8.2").endswith("(1) oc-b#4"), out
    assert any(l.startswith("unread: oc-a's PR list: GET repos/orangecheck/oc-a/pulls?") for l in out), out


@case
def the_pr_walk_runs_by_last_update_past_an_older_merge_and_both_window_ends_count():
    # page 1 ends on #7, updated inside the window but merged a day before it; #8 is on page 2
    prs = {"oc-a#7": ("2026-12-06T10:00:00Z", "renovate/x", lock(*BASE), bumped()),
           "oc-a#8": ("2026-12-07T02:00:00Z", "renovate/x", lock(*BASE), bumped()),
           "oc-a#9": ("2026-12-07T03:00:00Z", "renovate/x", lock(*BASE), bumped()),
           "oc-a#10": ("2026-12-07T01:59:59Z", "renovate/x", lock(*BASE), bumped()),
           "oc-a#11": ("2026-12-07T03:00:01Z", "renovate/x", lock(*BASE), bumped())}
    w = World(prs, REGISTRY, meta={"filler": {"oc-a": 97}, "oc-a#7": {"updated_at": "2026-12-07T02:50:00Z"},
                                   "oc-a#9": {"updated_at": "2026-12-07T03:05:00Z"}})
    code, out = run(w, "--package", "@orangecheck/wallet-adapter", "--since", "2026-12-07T02:00:00Z",
                    "--until", "2026-12-07T03:00:00Z", "--expect", "2")
    assert code == 1 and line(out, "@noble/hashes@1.8.2").endswith("(2) oc-a#8, oc-a#9"), out
    assert out[-1].startswith("summary: 2 PRs read of 2 renovate PRs merged in the window"), out
    assert w.pages == [("oc-a", 1), ("oc-a", 2)], w.pages


@case
def by_package_passes_over_another_ecosystems_lockfile_only_where_the_package_did_not_move():
    # a PR that changed only another ecosystem's lockfile, and ones that changed both kinds
    jose_only = lock(BASE[0], BASE[1], entry(["jose@^6.2.0"], "jose", "6.3.0"))
    prs = {"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), bumped()),
           "oc-e#5": ("2026-12-07T02:20:00Z", "renovate/y", {"rust/Cargo.lock": (None, None)}),
           "oc-e#6": ("2026-12-07T02:21:00Z", "renovate/y", {"yarn.lock": (lock(*BASE), jose_only),
                                                             "py/Cargo.lock": (None, None)})}
    w = World(prs, REGISTRY)
    args = ("--package", "@orangecheck/wallet-adapter", "--since", "2026-12-07T02:00:00Z",
            "--until", "2026-12-07T03:00:00Z")
    code, out = run(w, *args, "--expect", "1")
    assert code == 1 and not any(l.startswith("unread:") for l in out), out
    assert out[-1].startswith("summary: 1 PRs read of 3 renovate PRs merged in the window"), out
    assert not any(l.startswith("jose@6.3.0 ") for l in out), out
    code, out = run(w, "oc-e:5")
    assert code == 2 and "unread: oc-e#5 changed rust/Cargo.lock, which this does not read" in out, out
    prs["oc-e#7"] = ("2026-12-07T02:22:00Z", "renovate/y", {"yarn.lock": (lock(*BASE), bumped()),
                                                             "py/Cargo.lock": (None, None)})
    # a pnpm lockfile beside a foreign one: one lockfile that could hold NAME keeps the PR unread
    prs["oc-e#8"] = ("2026-12-07T02:23:00Z", "renovate/y", {"yarn.lock": (lock(*BASE), jose_only),
                                                             "web/pnpm-lock.yaml": (None, None),
                                                             "py/Cargo.lock": (None, None)})
    # bun and deno lockfiles are npm's ecosystem too, so never foreign
    for n, other in ((9, "bun.lockb"), (10, "web/bun.lock"), (11, "deno.lock")):
        prs[f"oc-e#{n}"] = (f"2026-12-07T02:{20 + n}:00Z", "renovate/y", {"yarn.lock": (lock(*BASE), jose_only),
                                                                          other: (None, None)})
    code, out = run(World(prs, REGISTRY), *args)
    assert code == 2, out
    assert "unread: oc-e#7 changed py/Cargo.lock, which this does not read" in out, out
    assert "unread: oc-e#8 changed web/pnpm-lock.yaml, py/Cargo.lock, which this does not read" in out, out
    for n, other in ((9, "bun.lockb"), (10, "web/bun.lock"), (11, "deno.lock")):
        assert f"unread: oc-e#{n} changed {other}, which this does not read" in out, (other, out)


@case
def a_file_list_shorter_than_the_pr_is_unread():
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), bumped())}, REGISTRY,
              meta={"oc-a#1": {"changed_files": 3001}})
    code, out = run(w, "oc-a:1")
    assert code == 2 and "unread: oc-a#1: read 1 of its 3001 changed files" in out, out


@case
def a_crash_is_unread_and_exits_2():
    reg = dict(REGISTRY, **{"@noble/hashes": packument("@noble/hashes", ("1.8.2", "yesterday", PROV))})
    code, out = run(World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), bumped())}, reg), "oc-a:1")
    assert code == 2 and any(l.startswith("unread: crashed: ValueError") for l in out), out

@case
def an_install_script_or_a_binding_is_flagged_at_any_age():
    for extra, word in (({"scripts": {"postinstall": "node x.js", "test": "t"}}, "postinstall"),
                        ({"scripts": {"preinstall": "x"}}, "preinstall"),
                        ({"scripts": {"install": "node-gyp rebuild"}}, "install"),
                        ({"hasInstallScript": True}, "hasInstallScript"),
                        ({"gypfile": True}, "gyp")):
        reg = dict(REGISTRY, **{"tiny": packument("tiny", ("2.0.0", "2020-01-01T00:00:00.000Z", extra))})
        after = bumped(entry(["tiny@^2"], "tiny", "2.0.0"), hashes="1.8.0")
        code, out = run(World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), after)}, reg), "oc-a:1")
        t = line(out, "tiny@2.0.0")
        assert code == 1 and f"install {word}" in t and "FLAG install script" in t, (word, out)


@case
def an_entry_from_outside_the_registry_is_flagged_and_not_looked_up():
    after = bumped(entry(["gitdep@github:x/gitdep#v1"], "gitdep", "1.0.0", registry=False), hashes="1.8.0")
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), after)}, REGISTRY)
    code, out = run(w, "oc-a:1")
    assert code == 1 and "FLAG not from the npm registry" in line(out, "gitdep@1.0.0"), out
    assert "gitdep" not in w.fetched, w.fetched


@case
def an_alias_is_judged_as_the_package_it_installs():
    after = bumped(entry(["hashes-old@npm:@noble/hashes@1.8.2"], "@noble/hashes", "1.8.2"), hashes="1.8.0")
    code, out = run(World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), after)}, REGISTRY), "oc-a:1")
    assert code == 1 and "FLAG under 24h" in line(out, "@noble/hashes@1.8.2"), out


@case
def anything_unread_exits_2_even_with_a_flag():
    after = bumped(entry(["ghost@^1"], "ghost", "1.0.0"))
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), after)}, REGISTRY)
    code, out = run(w, "oc-a:1", "oc-missing:5")
    assert code == 2, out
    assert any(l.startswith("unread: https://registry.npmjs.org/ghost") for l in out), out
    assert any(l.startswith("unread: GET repos/orangecheck/oc-missing/pulls/5: HTTP 404") for l in out), out
    assert "1 flagged" in out[-1] and out[-1].endswith("2 unread"), out


@case
def by_package_reads_only_renovate_prs_that_moved_it():
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), bumped()),
               "oc-b#2": ("2026-12-07T02:20:00Z", "feature/y", lock(*BASE), bumped()),
               "oc-c#3": ("2026-12-07T02:21:00Z", "renovate/z", lock(*BASE), lock(*BASE[:2], entry(["jose@^6.2.0"], "jose", "6.3.0")))},
              REGISTRY)
    code, out = run(w, "--package", "@orangecheck/wallet-adapter", "--since", "2026-12-07T02:00:00Z",
                    "--until", "2026-12-07T03:00:00Z")
    assert code == 1, out
    assert line(out, "@noble/hashes@1.8.2").endswith("(1) oc-a#1"), out
    assert not any(l.startswith("jose@") for l in out), out
    assert out[-1].startswith("summary: 1 PRs read"), out


@case
def by_package_with_nothing_found_is_not_clean():
    w = World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), bumped())}, REGISTRY)
    code, out = run(w, "--package", "@orangecheck/legal", "--since", "2026-12-07T02:00:00Z")
    assert code == 2 and "unread: no PR merged in the window from a renovate/ branch moved @orangecheck/legal" in out, out


@case
def bad_arguments_stop_before_any_read():
    for argv in ([], ["oc-a:1", "--package", "x", "--since", "2026"], ["--package", "x"], ["oc-a"],
                 ["--gate", "oc-a:1"], ["--gate", "oc-a:1", "--head", "abc"], ["--head", "a" * 40],
                 ["--gate", "oc-a", "--head", "a" * 40], ["--release"], ["--record", "x"], ["oc-a:1", "--dry-run"],
                 ["--release", "--record", "x", "--gate", "oc-a:1", "--head", "a" * 40],
                 ["--release", "--record", "x", "oc-a:1"]):
        p = subprocess.run([sys.executable, "-I", str(SCRIPT), *argv], capture_output=True, text=True)
        assert p.returncode == 2 and "usage:" in p.stderr, (argv, p.returncode, p.stderr)



@case
def a_uv_lock_is_read_and_its_versions_aged_on_pypi():
    before = uv_lock(("orangecheck", "3.23.0", PYPI_SRC), ("anyio", "4.6.0", PYPI_SRC))
    after = uv_lock(("orangecheck", "3.24.0", PYPI_SRC), ("anyio", "4.6.0", PYPI_SRC), ("sniffio", "1.3.2", PYPI_SRC),
                    project="0.2.0")
    pypi = {("sniffio", "1.3.2"): release_json(("sdist", "2026-12-07T01:00:00Z"), ("bdist_wheel", "2026-12-07T01:30:00Z"))}
    w = World({"oc-onboarding-examples#30": ("2026-12-07T05:00:00Z", "renovate/x",
                                             {"python-fastapi/uv.lock": (before, after)})}, REGISTRY, pypi=pypi)
    code, out = run(w, "oc-onboarding-examples:30")
    s = line(out, "sniffio@1.3.2")
    assert code == 1 and "youngest 4.0h at merge" in s and "provenance n/a" in s and "install none" in s, out
    assert s.endswith("FLAG under 24h at merge  (1) oc-onboarding-examples#30:python-fastapi"), s
    assert not any(l.startswith(("orangecheck@", "anyio@", "example@")) for l in out) and w.fetched == ["sniffio==1.3.2"], out


@case
def a_dropped_provenance_is_flagged_after_the_fact_too():
    old = "2020-01-01T00:00:00.000Z"
    reg = dict(REGISTRY, dropper=packument("dropper", ("2.0.0", old, PROV), ("2.0.1", old, {})))
    after = bumped(entry(["dropper@^2"], "dropper", "2.0.1"), hashes="1.8.0")
    code, out = run(World({"oc-a#1": ("2026-12-07T02:18:56Z", "renovate/x", lock(*BASE), after)}, reg), "oc-a:1")
    d = line(out, "dropper@2.0.1")
    assert code == 1 and "provenance no" in d and d.endswith("FLAG provenance dropped  (1) oc-a#1"), out
    assert "(0 under 24h at merge, 0 with an install script, 1 with provenance dropped, 0 not from" in out[-1], out


def gated(prs, meta=None, **kw):
    return World(prs, kw.pop("registry", REGISTRY), meta=dict(meta or {}, writable=True), **kw)


def gate(world, key, at):
    """Run --gate on one PR at a time: its exit code, the one status it posted, and its printed lines."""
    repo, n = key.split("#")
    code, out = run(world, "--gate", f"{repo}:{n}", "--head", world.head(key), at=at)
    posts = [(p, b) for m, p, b in world.writes if m == "POST"]
    assert posts and all(p == f"repos/orangecheck/{repo}/statuses/{world.head(key)}" for p, _ in posts), world.writes
    assert len(world.writes) == 1, world.writes
    status = posts[0][1]
    assert status["context"] == "oc/release-age" and len(status["description"]) <= 140, status
    world.writes.clear()
    return code, status, out


@case
def the_gate_passes_versions_a_day_old_and_posts_how_old_on_the_head():
    w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped(jose="6.3.0"))})
    code, s, out = gate(w, "oc-a#1", "2026-12-08T03:04:19.141Z")
    assert code == 0 and s == {"state": "success", "context": "oc/release-age",
                               "description": "2 new third-party versions, youngest 25.0h",
                               "target_url": "https://github.com/orangecheck/oc-a/actions/runs/7"}, s
    assert out[-1] == "oc/release-age: success: 2 new third-party versions, youngest 25.0h", out
    assert "- @noble/hashes@1.8.2  published 2026-12-07T02:04:19Z  25.0h old  provenance yes  install none  pass" \
           "  (oc-a#1)" in w.summary.splitlines(), w.summary
    assert "jose@6.3.0" in w.summary and "wallet-adapter" not in w.summary, w.summary


@case
def the_gate_holds_a_young_version_and_its_t_leads_the_description():
    w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped())})
    code, s, _ = gate(w, "oc-a#1", "2026-12-07T02:18:56Z")
    assert code == 1 and s["state"] == "pending", s
    assert s["description"] == "2026-12-08T02:05Z held: @noble/hashes@1.8.2 0.2h old", s
    code, s, _ = gate(w, "oc-a#1", "2026-12-08T02:04:19.140Z")
    assert code == 1 and s["description"].startswith("2026-12-08T02:05Z held: @noble/hashes@1.8.2 24.0h old"), s
    code, s, _ = gate(w, "oc-a#1", "2026-12-08T02:04:19.141Z")
    assert code == 0 and s["state"] == "success", s
    code, s, _ = run_min_age(w, "oc-a#1", "2026-12-08T03:04:19.141Z", "26")
    assert code == 1 and s["description"] == "2026-12-08T04:05Z held: @noble/hashes@1.8.2 25.0h old", s


def run_min_age(world, key, at, hours):
    repo, n = key.split("#")
    code, out = run(world, "--gate", f"{repo}:{n}", "--head", world.head(key), "--min-age-hours", hours, at=at)
    (_, _, status), = world.writes
    world.writes.clear()
    return code, status, out


@case
def the_prs_t_is_the_latest_of_its_young_versions():
    reg = dict(REGISTRY, late=packument("late", ("2.0.0", "2026-12-07T05:00:00.000Z", {})))
    w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped(entry(["late@^2"], "late", "2.0.0")))}, registry=reg)
    code, s, _ = gate(w, "oc-a#1", "2026-12-07T06:00:00Z")
    assert code == 1 and s["description"] == ("2026-12-08T05:00Z held: @noble/hashes@1.8.2 3.9h old;"
                                              " late@2.0.0 1.0h old"), s


@case
def each_person_reason_fails_the_gate_at_any_age_and_outranks_a_hold():
    old = "2020-01-01T00:00:00.000Z"
    reg = dict(REGISTRY, tiny=packument("tiny", ("2.0.0", old, {"scripts": {"postinstall": "node x.js"}})),
               dropper=packument("dropper", ("2.0.0", old, PROV), ("2.0.1", old, {})),
               ghost=packument("ghost", ("1.0.0", old, {})))
    for added, why in ((entry(["gitdep@github:x/gitdep#v1"], "gitdep", "1.0.0", registry=False),
                        "gitdep@1.0.0 not from the npm registry"),
                       (entry(["tiny@^2"], "tiny", "2.0.0"), "tiny@2.0.0 install script"),
                       (entry(["dropper@^2"], "dropper", "2.0.1"), "dropper@2.0.1 provenance dropped"),
                       (entry(["ghost@^1"], "ghost", "1.0.1"), "ghost@1.0.1 has no publish time"),
                       (entry(["nobody@^1"], "nobody", "1.0.0"), "nobody@1.0.0 has no publish time")):
        for hashes, at in (("1.8.0", "2030-01-01T00:00:00Z"), ("1.8.2", "2026-12-07T03:00:00Z")):
            w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped(added, hashes=hashes))}, registry=reg)
            code, s, _ = gate(w, "oc-a#1", at)
            assert code == 2 and s["state"] == "failure" and s["description"] == f"for a person: {why}", (why, s)
    assert "gitdep" not in w.fetched, w.fetched


@case
def provenance_is_dropped_only_against_the_release_before_on_its_major_line():
    old, P = "2020-01-01T00:00:00.000Z", PROV
    versions = [("1.8.4", old, {}), ("1.9.0", old, P), ("1.8.5", "2021-01-01T00:00:00.000Z", {}), ("1.9.1", old, {}),
                ("2.0.0", old, {}), ("2.0.1-rc.1", old, P), ("2.0.1", old, {}), ("2.1.0-rc.1", old, P), ("2.2.0", old, {}),
                ("3.0.0", old, {})]
    vs = {v: x for v, _, x in versions}
    assert [f.previous(vs, v) for v in ("1.8.5", "1.9.1", "2.0.0", "2.0.1", "2.0.1-rc.1", "2.2.0", "3.0.0", "x")] == \
           ["1.8.4", "1.9.0", None, "2.0.0", "2.0.0", "2.0.1", None, None]
    reg = dict(REGISTRY, p=packument("p", *versions))
    for version, code_ in (("1.8.5", 0), ("1.9.1", 2), ("2.0.1", 0), ("2.2.0", 0), ("3.0.0", 0)):
        w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped(entry(["p@*"], "p", version), hashes="1.8.0"))},
                  registry=reg)
        code, s, _ = gate(w, "oc-a#1", "2030-01-01T00:00:00Z")
        assert code == code_, (version, s)
    reg = dict(REGISTRY, p=packument("p", ("1.0.0", old, P), ("1.0.1", old, P)))
    w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped(entry(["p@*"], "p", "1.0.1"), hashes="1.8.0"))},
              registry=reg)
    assert gate(w, "oc-a#1", "2030-01-01T00:00:00Z")[0] == 0


@case
def a_moved_range_and_a_family_version_are_not_judged():
    before = lock(*BASE, entry(["@noble/curves@1.9.7"], "@noble/curves", "1.9.7"),
                  entry(["@noble/curves@^1.9.0"], "@noble/curves", "1.9.1"))
    after = lock(*BASE[1:], entry(["@orangecheck/wallet-adapter@^0.9.1"], "@orangecheck/wallet-adapter", "0.9.1"),
                 entry(["@noble/curves@1.9.7", "@noble/curves@^1.9.0"], "@noble/curves", "1.9.7"))
    w = gated({"oc-a#1": (None, "renovate/x", before, after)})
    code, s, _ = gate(w, "oc-a#1", "2026-12-07T02:18:56Z")
    assert code == 0 and s["description"] == "no new third-party versions" and w.fetched == [], (s, w.fetched)


@case
def a_family_name_from_outside_its_registry_fails_the_gate_for_a_person():
    after = bumped(entry(["@orangecheck/evil@github:x/evil"], "@orangecheck/evil", "1.0.0", registry=False), hashes="1.8.0")
    w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), after)})
    code, s, _ = gate(w, "oc-a#1", "2030-01-01T00:00:00Z")
    assert code == 2 and s["description"] == "for a person: @orangecheck/evil@1.0.0 not from the npm registry", s
    git = '{ git = "https://github.com/x/orangecheck?rev=v3#abc" }'
    uv = {"uv.lock": (uv_lock(("orangecheck", "3.23.0", PYPI_SRC)), uv_lock(("orangecheck", "3.24.0", git)))}
    w = gated({"oc-e#1": (None, "renovate/x", uv)})
    code, s, _ = gate(w, "oc-e#1", "2030-01-01T00:00:00Z")
    assert code == 2 and s["description"] == "for a person: orangecheck@3.24.0 not from PyPI" and w.fetched == [], s


@case
def a_name_that_only_starts_like_the_familys_is_judged():
    reg = dict(REGISTRY, **{"@orangecheck-x/a": packument("@orangecheck-x/a", ("1.0.0", PUB, {}))})
    after = bumped(entry(["@orangecheck-x/a@^1"], "@orangecheck-x/a", "1.0.0"), hashes="1.8.0")
    w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), after)}, registry=reg)
    code, s, _ = gate(w, "oc-a#1", "2026-12-07T03:04:19.141Z")
    assert code == 1 and s["description"] == "2026-12-08T02:05Z held: @orangecheck-x/a@1.0.0 1.0h old", s
    before = uv_lock(("orangecheck", "3.23.0", PYPI_SRC))
    after = uv_lock(("orangecheck", "3.23.0", PYPI_SRC), ("orangecheck-x", "1.0", PYPI_SRC))
    w = gated({"oc-e#1": (None, "renovate/x", {"uv.lock": (before, after)})},
              pypi={("orangecheck-x", "1.0"): release_json(("bdist_wheel", "2026-12-07T02:00:00Z"))})
    code, s, _ = gate(w, "oc-e#1", "2026-12-07T03:00:00Z")
    assert code == 1 and s["description"] == "2026-12-08T02:00Z held: orangecheck-x@1.0 1.0h old", s


@case
def a_version_another_lockfile_holds_is_still_new_to_this_one():
    two = {"a/yarn.lock": (bumped(), bumped()), "b/yarn.lock": (lock(*BASE), bumped())}
    w = gated({"oc-a#1": (None, "renovate/x", two)})
    code, s, _ = gate(w, "oc-a#1", "2026-12-07T03:04:19.141Z")
    assert code == 1 and s["description"] == "2026-12-08T02:05Z held: @noble/hashes@1.8.2 1.0h old", s
    assert "(oc-a#1:b)" in w.summary and "oc-a#1:a" not in w.summary, w.summary


@case
def a_lockfile_or_file_list_this_cannot_read_fails_for_a_person():
    berry = '__metadata:\n  version: 8\n\n"jose@npm:^6.2.0":\n  version: 6.3.0\n'
    for files, meta, why in (({"pnpm-lock.yaml": (None, None)}, {}, "oc-a#1 changed pnpm-lock.yaml, which this does not read"),
                             ({"yarn.lock": (lock(*BASE), berry)}, {}, "oc-a#1 yarn.lock: no '# yarn lockfile v1' header"),
                             ({"uv.lock": (None, uv_lock(version=2))}, {}, "oc-a#1 uv.lock: a uv.lock version 2"),
                             ({"yarn.lock": (lock(*BASE), bumped())}, {"oc-a#1": {"changed_files": 3001}},
                              "oc-a#1: read 1 of its 3001 changed files")):
        w = gated({"oc-a#1": (None, "renovate/x", files)}, meta)
        code, s, _ = gate(w, "oc-a#1", "2030-01-01T00:00:00Z")
        assert code == 2 and s["description"].startswith(f"for a person: {why}"), (why, s)


@case
def the_gate_passes_over_no_other_ecosystems_lockfile():
    for other in ("Cargo.lock", "python/poetry.lock"):
        files = {"yarn.lock": (lock(*BASE), bumped(hashes="1.8.0")), other: ("a", "b")}
        w = gated({"oc-a#1": (None, "renovate/x", files)})
        code, s, _ = gate(w, "oc-a#1", "2030-01-01T00:00:00Z")
        assert code == 2 and s["description"] == f"for a person: oc-a#1 changed {other}, which this does not read", s


@case
def a_failed_read_is_a_short_hold_30_minutes_ahead_unless_something_waits_longer():
    at = "2026-12-07T10:00:00.500Z"
    for meta in ({"fail": {"repos/orangecheck/oc-a/compare/": 502}}, {"fail": {"repos/orangecheck/oc-a/pulls/1": 504}},
                 {"oc-a#1": {"head": {"sha": "0" * 40, "ref": "renovate/x"}}}):
        w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped(hashes="1.8.0"))}, meta)
        code, s, out = gate(w, "oc-a#1", at)
        assert code == 1 and s["description"] == "2026-12-07T10:31Z held: a read failed", (meta, s)
        assert any(l.startswith("unread: ") for l in out), out
    w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped(jose="6.3.0", hashes="1.8.0"))}, {"registry_fail": {"jose"}})
    code, s, _ = gate(w, "oc-a#1", at)
    assert code == 1 and s["description"] == "2026-12-07T10:31Z held: jose@6.3.0 unread", s
    w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped(jose="6.3.0"))}, {"registry_fail": {"jose"}})
    code, s, _ = gate(w, "oc-a#1", at)
    assert code == 1 and s["description"] == "2026-12-08T02:05Z held: @noble/hashes@1.8.2 7.9h old; jose@6.3.0 unread", s
    reg = dict(REGISTRY, tiny=packument("tiny", ("2.0.0", "2020-01-01T00:00:00.000Z", {"gypfile": True})))
    w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped(entry(["tiny@^2"], "tiny", "2.0.0"), jose="6.3.0"))},
              {"registry_fail": {"jose"}}, registry=reg)
    code, s, _ = gate(w, "oc-a#1", at)
    assert code == 2 and s["description"] == "for a person: tiny@2.0.0 install script", s


@case
def a_uv_lock_with_only_the_family_package_passes_and_pypi_judges_the_rest():
    before = uv_lock(("orangecheck", "3.23.0", PYPI_SRC), ("anyio", "4.6.0", PYPI_SRC))
    fam = uv_lock(("orangecheck", "3.24.0", PYPI_SRC), ("anyio", "4.6.0", PYPI_SRC))
    w = gated({"oc-e#1": (None, "renovate/x", {"python-fastapi/uv.lock": (before, fam)})})
    code, s, _ = gate(w, "oc-e#1", "2026-12-07T03:00:00Z")
    assert code == 0 and s["description"] == "no new third-party versions" and w.fetched == [], (s, w.fetched)
    wheel = release_json(("sdist", "2026-12-07T01:00:00Z"), ("bdist_wheel", "2026-12-07T01:30:00Z"))
    sdist = release_json(("sdist", "2020-01-01T00:00:00Z"))
    git = '{ git = "https://github.com/x/y?rev=v1#abc" }'
    for added, at, code_, desc in ((("sniffio", "1.3.2", PYPI_SRC), "2026-12-07T03:00:00Z", 1,
                                    "2026-12-08T01:00Z held: sniffio@1.3.2 2.0h old"),
                                   (("sniffio", "1.3.2", PYPI_SRC), "2026-12-08T01:00:00Z", 0,
                                    "1 new third-party version, youngest 24.0h"),
                                   (("oldsrc", "0.9", PYPI_SRC), "2026-12-08T01:00:00Z", 2,
                                    "for a person: oldsrc@0.9 install script"),
                                   (("gitpy", "1.0", git), "2026-12-08T01:00:00Z", 2, "for a person: gitpy@1.0 not from PyPI"),
                                   (("gone", "1.0", PYPI_SRC), "2026-12-08T01:00:00Z", 2,
                                    "for a person: gone@1.0 has no publish time")):
        after = uv_lock(("orangecheck", "3.24.0", PYPI_SRC), ("anyio", "4.6.0", PYPI_SRC), added)
        w = gated({"oc-e#1": (None, "renovate/x", {"python-fastapi/uv.lock": (before, after)})},
                  pypi={("sniffio", "1.3.2"): wheel, ("oldsrc", "0.9"): sdist, ("gone", "1.0"): release_json()})
        code, s, _ = gate(w, "oc-e#1", at)
        assert code == code_ and s["description"] == desc, (added, s)
    assert "install no wheel" in w.summary or "gone==1.0" in w.summary, w.summary


@case
def a_long_hold_is_cut_to_140_characters_with_its_t_first_and_the_summary_keeps_all():
    young = [(f"young-{i:02d}", "2026-12-07T02:00:00.000Z") for i in range(12)]
    reg = dict(REGISTRY, **{n: packument(n, ("1.0.0", t, {})) for n, t in young})
    w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped(*(entry([f"{n}@^1"], n, "1.0.0") for n, _ in young)))},
              registry=reg)
    code, s, _ = gate(w, "oc-a#1", "2026-12-07T03:00:00Z")
    d = s["description"]
    assert code == 1 and len(d) == 140 and d.startswith("2026-12-08T02:05Z held: ") and d.endswith("..."), d
    assert f.held_until(d) == when("2026-12-08T02:05:00Z"), d
    assert all(f"{n}@1.0.0" in w.summary for n, _ in young), w.summary
    assert f.short("x" * 140) == "x" * 140 and f.short("x" * 141) == "x" * 137 + "...", "short"


@case
def a_status_that_cannot_be_posted_keeps_the_verdict_and_says_so():
    w = World({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped())}, REGISTRY,
              meta={"writable": True, "fail": {"repos/orangecheck/oc-a/statuses/": 403}})
    code, out = run(w, "--gate", "oc-a:1", "--head", w.head("oc-a#1"), at="2026-12-07T03:00:00Z")
    assert code == 1 and any(l.startswith("::error::could not post oc/release-age: POST repos/") for l in out), out
    assert out[-1].startswith("oc/release-age: pending: 2026-12-08T02:05Z held:"), out


@case
def a_gate_that_crashes_fails_for_a_person():
    reg = dict(REGISTRY, **{"@noble/hashes": packument("@noble/hashes", ("1.8.2", "yesterday", PROV))})
    w = gated({"oc-a#1": (None, "renovate/x", lock(*BASE), bumped())}, registry=reg)
    code, s, out = gate(w, "oc-a#1", "2026-12-07T03:00:00Z")
    assert code == 2 and s["description"] == "for a person: the gate crashed: ValueError", s
    assert any(l.startswith("crashed: ValueError") for l in out), out


AT = "2026-12-08T03:00:00Z"
BOX = f"\n\n---\n\n - [ ] <!-- rebase-check -->If you want to rebase/retry this PR, check this box\n"


def node(repo, number, state=None, desc="", status_at="2026-12-08T02:00:00Z", created="2026-12-07T05:00:00Z",
         committed="2026-12-08T02:00:00Z", body="Update x." + BOX, ref="renovate/@orangecheck-(family)", bare=False):
    """One open PR as the GraphQL search gives it; bare gives a head with no status object at all."""
    status = None if bare else {"context": {"state": state, "description": desc, "createdAt": status_at} if state else None}
    return {"number": number, "createdAt": created, "body": body, "headRefName": ref, "repository": {"name": repo},
            "commits": {"nodes": [{"commit": {"oid": "c" * 40, "committedDate": committed, "status": status}}]}}


def release(pages, *argv, meta=None, at=AT):
    w = World({}, REGISTRY, meta=dict(meta or {}, search=pages, writable=True))
    code, out = run(w, "--release", *argv, at=at)
    assert code == 0 and w.record is not None, (code, out)
    return w, out


@case
def the_release_ticks_a_held_pr_once_its_t_has_passed():
    held = "2026-12-08T03:00Z held: @noble/hashes@1.8.2 0.9h old"
    w, out = release([[node("oc-packages", 562, "PENDING", held)], [node("oc-www", 99, "PENDING", held)]])
    assert [(m, p) for m, p, _ in w.writes] == [("PATCH", "repos/orangecheck/oc-packages/pulls/562"),
                                                ("PATCH", "repos/orangecheck/oc-www/pulls/99")], w.writes
    assert w.writes[0][2] == {"body": "Update x." + BOX.replace("- [ ]", "- [x]")}, w.writes[0][2]
    assert w.record == [] and "ticked oc-packages#562, held until 2026-12-08T03:00Z" in out, (w.record, out)


@case
def the_release_leaves_a_pr_before_its_t_ticked_passed_or_not_renovates():
    later, past = "2026-12-08T03:01Z held: x", "2026-12-08T02:00Z held: x"
    w, out = release([[node("oc-packages", 1, "PENDING", later),
                       node("oc-packages", 2, "PENDING", past, body="Update x." + BOX.replace("- [ ]", "- [x]")),
                       node("oc-packages", 3, "SUCCESS", "2 new third-party versions, youngest 30.0h"),
                       node("oc-packages", 4, "FAILURE", "for a person: x install script"),
                       node("oc-packages", 5, "PENDING", past, ref="feature/x")]])
    assert w.writes == [] and w.record == [], (w.writes, w.record)
    w, out = release([[node("oc-packages", 6, "PENDING", past)]], "--dry-run")
    assert w.writes == [] and out == ["would tick oc-packages#6, held until 2026-12-08T02:00Z"], (w.writes, out)


@case
def the_release_records_a_gated_prs_overlong_wait_and_never_names_another_repo():
    states = [dict(state="FAILURE", desc="for a person: x", status_at="2026-12-07T02:59:00Z"),
              dict(state="FAILURE", desc="for a person: x", status_at="2026-12-07T03:01:00Z"),
              dict(state="PENDING", desc="2026-12-08T09:00Z held: x", created="2026-12-06T02:59:00Z"),
              dict(state="SUCCESS", desc="ok", created="2026-12-01T00:00:00Z", committed="2026-12-01T00:00:00Z"),
              dict(state="PENDING", desc="2026-12-08T09:00Z held: x", created="2026-12-06T03:01:00Z"),
              dict(committed="2026-12-08T00:59:00Z"), dict(committed="2026-12-08T01:01:00Z"),
              dict(committed="2026-12-08T00:59:00Z", bare=True),
              dict(state="PENDING", desc="held: 2026-12-08T02:00Z x"),
              dict(state="PENDING", desc="2026-12-08T02:00Z held: x", body="Update x.")]
    nodes = [node(repo, i, **s) for repo in ("oc-packages", "oc-me-demo-web", "oc-www")
             for i, s in enumerate(states, 1)]
    w, out = release([nodes])
    assert w.writes == [], w.writes
    assert w.record == [
        "oc-packages#1: oc/release-age has failed since 2026-12-07T02:59:00Z: for a person: x",
        "oc-packages#3: open since 2026-12-06T02:59:00Z without oc/release-age success",
        "oc-packages#6: head cccccccccccc has had no oc/release-age for over 2 hours",
        "oc-packages#8: head cccccccccccc has had no oc/release-age for over 2 hours",
        "oc-packages#9: oc/release-age is pending with no time to release it",
        "oc-packages#10: held past its time with no rebase box to tick",
        "oc-me-demo-web#1: oc/release-age has failed since 2026-12-07T02:59:00Z: for a person: x",
        "oc-me-demo-web#3: open since 2026-12-06T02:59:00Z without oc/release-age success",
        "oc-me-demo-web#6: head cccccccccccc has had no oc/release-age for over 2 hours",
        "oc-me-demo-web#8: head cccccccccccc has had no oc/release-age for over 2 hours",
        "oc-me-demo-web#9: oc/release-age is pending with no time to release it",
        "oc-me-demo-web#10: held past its time with no rebase box to tick"], w.record
    assert [l for l in out if l.startswith("recorded: ")] == [f"recorded: {r}" for r in w.record], out


@case
def the_release_records_any_failure_and_still_exits_0():
    past = "2026-12-08T02:00Z held: x"
    w, out = release([[node("oc-packages", 1, "PENDING", past)]], meta={"fail": {"repos/orangecheck/oc-packages/pulls/1": 502}})
    assert w.record == ["oc-packages#1: its rebase box could not be ticked: PATCH repos/orangecheck/oc-packages/pulls/1:"
                        " HTTP 502"], w.record
    w, out = release([[]], meta={"fail": {"graphql": 502}})
    assert w.record == ["the release step could not read: POST graphql: HTTP 502"], w.record
    w, out = release([[node("oc-packages", 2, "FAILURE", "for a person: x", status_at="yesterday")]])
    assert w.record == ["the release step crashed: ValueError: Invalid isoformat string: 'yesterday'"], w.record


@case
def the_release_reads_every_page_of_the_search_and_skips_what_is_not_a_pr():
    past = "2026-12-08T02:00Z held: x"
    w, out = release([[{}, node("oc-a", 1, "SUCCESS", "ok")], [node("oc-b", 2, "PENDING", past)]])
    assert [p for _, p, _ in w.writes] == ["repos/orangecheck/oc-b/pulls/2"] and w.record == [], (w.writes, w.record)


@case
def only_a_leading_t_releases_a_hold():
    assert f.held_until("2026-12-08T02:05Z held: a@1 0.2h old; 2026-12-09T00:00Z") == when("2026-12-08T02:05:00Z")
    for d in ("held: 2026-12-08T02:05Z", " 2026-12-08T02:05Z held: x", "2026-12-08T02:05Z pending", "", None):
        assert f.held_until(d) is None, d


@case
def the_action_the_gated_workflows_name_runs_this_script():
    # A job loads every action it names at setup, whatever the step's if, so a moved action fails every gated job.
    root = Path(__file__).resolve().parent.parent
    home = root / ".github" / "actions" / "release-age"
    action = (home / "action.yml").read_text()
    run = 'python3 -I "$GITHUB_ACTION_PATH/../../../scripts/fanout-thirdparty.py" --gate "$REPO:$PR" --head "$HEAD"'
    assert run in action and "GH_TOKEN: ${{ github.token }}" in action, action
    assert (home / "../../../scripts/fanout-thirdparty.py").resolve() == root / "scripts" / "fanout-thirdparty.py"


def main():
    failed = 0
    for fn in CASES:
        try:
            fn()
            print(f"ok    {fn.__name__}")
        except Exception as e:  # a crash fails the case too, so a mutant that only crashes still reads as caught
            failed += 1
            print(f"FAIL  {fn.__name__}: {type(e).__name__}: {e}")
    print(f"{len(CASES) - failed} passed, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
