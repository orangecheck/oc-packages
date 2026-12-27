# Changelog

All notable changes to **`@orangecheck/mcp`** will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- A message or description that ends with an address now ends with the address,
  with no full stop after it, so a client that links it opens the page: the
  project key and setup messages, the docs tool's example, the quickstart section
  link, the docs resources and the site inputs. A test holds every source file to it.

## [0.2.1] — 2026-12-12

- `integration_guide` follows the docs quickstart's sign-in steps as they now
  read: create a project (its key and signing secret in your server's
  environment), add the sign-in button, keep the token in an httpOnly cookie
  and sign out, check the session, choose who can sign in, verify your domain,
  then the checklist. Every stack's session route reads the token from the
  `Authorization` header. The App Router, Express and Hono take their own
  routes from the quickstart, and Python takes the FastAPI routes from the
  Python SDK page, so no step needs a note any more. Godot's steps verify the
  domain too.
- `check_setup` reads the checklist under its new heading, and its findings
  link the sign-in button step and the verify-your-domain step. An unverified
  domain says what waits on it: once your server holds `OC_PROJECT_KEY` and
  `OC_SIGNING_SECRET`, writes from signed-in people answer
  `503 revocations_unavailable`; sign-in and reads work.
- `get_project_config` and `check_setup` name the key's prefix and no longer
  read the project's mode from it: a project keeps its key when it goes live
  or back to test. Its Overview on ochk.app says which mode it is in, and so
  does `get_project` when this server is signed in.
- `read_doc` follows the two ids the quickstart keeps for links already
  shipped, `#2--add-the-sign-in-popup` and
  `#5--check-it-before-real-people-sign-in`, to the sections they now name.
- `check_domain_verification` and `get_project_config` link the
  verify-your-domain step.

## [0.2.0] — 2026-12-09

- `orangecheck-mcp login [--write]`, `status` and `logout`: a sign-in to your
  orangecheck account through ochk.io in the browser, kept by
  `@orangecheck/me-client/cli` in the keychain (or a `0600` file where there is
  none). `logout` ends it at ochk.io, and exits 1 when ochk.io could not be
  told. `OC_ISSUER` and `OC_API`, or `--issuer` and `--api`, point it
  elsewhere. A sign-in is kept for the API it was made for: pointed at another,
  `status` says so and exits 1, `sign_in_status` says so, and no project tool
  is listed.
- Project tools, each listed only while the sign-in allows it:
  `list_projects`, `get_project`, `list_project_events`,
  `list_offered_projects` and `get_balance` (`login`); `create_test_project`,
  `set_project_domain`, `verify_project_domain`, `set_who_can_sign_in`,
  `set_sign_in_methods` and `send_test_event` (`login --write`).
  `sign_in_status` is always listed.
- None reveals or rotates a signing secret, takes a project live, deletes or
  hands over a project, or moves money.
- Signed-in requests to ochk.io and me.ochk.io say
  `User-Agent: orangecheck-mcp/<version>`, as the docs reads do.
- Depends on `@orangecheck/me-client` `^0.71.0`.

## [0.1.1] — 2026-11-21

- A site the checks read is fetched over a connection to the addresses its
  lookup returned and checked, through an undici dispatcher, with no second
  lookup. TLS still verifies the certificate for the site's own name.
- Requires Node 20.18.1 or later (undici 7.30.2).

## [0.1.0] — 2026-11-21

First release: a stdio MCP server that needs no credential.

- Tools: `search_docs`, `list_docs`, `read_doc`, `get_project_config`,
  `check_domain_verification`, `check_setup`, `integration_guide` (nextjs-pages,
  nextjs-app, express, hono, python, godot). All read-only.
- Resources: the docs index and every docs page as `orangecheck://docs/{route}`.
- Prompts: `set_up_sign_in`, `pre_launch_check`.
- Guides copy every code block from the page they cite and say when an excerpt
  is gone, rather than filling the gap.
- Site checks refuse IP addresses and hosts that resolve to private or local
  addresses, and follow redirects only to the domain or its www twin.
- Built on `@modelcontextprotocol/server` 2.4.0, which answers clients of every
  protocol version from 2024-10-07 on.
