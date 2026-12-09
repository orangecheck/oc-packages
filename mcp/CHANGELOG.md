# Changelog

All notable changes to **`@orangecheck/mcp`** will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/).

## [Unreleased]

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
