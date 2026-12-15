# CI verification

The CI workflow runs Python, Rust and web checks on pull requests and pushes
to main. Separate jobs cover browser behavior, fee parity, container builds
and dependency security.

## Browser tests

Install dependencies with `pnpm install --frozen-lockfile`, then run
`pnpm --dir apps/web exec playwright install chromium` and
`pnpm --dir apps/web test:e2e`. The tests build the web app, start a
production server on port 3100, and use synthetic coverage and timing
fixtures with mocked fee and health responses. Failed runs retain browser
traces in the CI artifact.

## Fee parity

Run `python3 scripts/check_fee_parity.py` with Rust installed. The script
compares the Rust fee engine against an independent Python integer reference
for execution fees, base fee changes, formatting and blob fees. The cases
are deterministic and do not require a trained model or external data.

## Containers

With Docker Compose running, use `bash scripts/check_containers.sh`.
The script validates the Compose configuration, builds all three images,
checks their runtime user IDs, runs the pipeline help command, and waits for
the API and web health checks. It uses a separate Compose project and
removes its containers and network on exit. The default host ports 3000 and
8080 must be available.

## Dependency audits

CI runs Cargo, pnpm and Python dependency audits. The Python audit uses the
frozen lockfile export, including development dependencies. The pnpm check
fails on high or critical findings.

The Cargo lockfile contains an affected optional signing dependency through
Alloy. `scripts/check_rust_audit.sh` verifies that the affected
`crypto-bigint` version is absent from the complete workspace dependency
tree across features and targets before excluding that advisory from the
lockfile audit. If the dependency becomes active, the check fails and the
dependency must be upgraded before the exclusion can be removed.
