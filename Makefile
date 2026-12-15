UV_CACHE_DIR ?= /private/tmp/blocksignal-uv-cache
DATA_DIR ?= datasets
START ?=
END ?=

.PHONY: setup doctor dev download-quickstart download-research validate-data normalize build-analytics build-duckdb build-families build-labels train-baseline test lint build clean

setup:
	UV_CACHE_DIR=$(UV_CACHE_DIR) uv sync
	cd apps/web && pnpm install --frozen-lockfile

doctor:
	@python3 --version
	@uv --version
	@pnpm --version
	@cargo --version
	@cd apps/web && pnpm typecheck
	@cd services/api && cargo check

dev:
	cd apps/web && pnpm dev

download-quickstart:
	UV_CACHE_DIR=$(UV_CACHE_DIR) uv run blocksignal download --profile quickstart --data-dir $(DATA_DIR) $(if $(START),--start $(START),) $(if $(END),--end $(END),)

download-research:
	UV_CACHE_DIR=$(UV_CACHE_DIR) uv run blocksignal download --profile research --data-dir $(DATA_DIR) $(if $(START),--start $(START),) $(if $(END),--end $(END),)

validate-data:
	UV_CACHE_DIR=$(UV_CACHE_DIR) uv run blocksignal validate --data-dir $(DATA_DIR)

normalize:
	UV_CACHE_DIR=$(UV_CACHE_DIR) uv run blocksignal normalize-all --data-dir $(DATA_DIR)

build-analytics:
	UV_CACHE_DIR=$(UV_CACHE_DIR) uv run blocksignal aggregate-timing --data-dir $(DATA_DIR)

build-duckdb:
	UV_CACHE_DIR=$(UV_CACHE_DIR) uv run blocksignal build-duckdb --data-dir $(DATA_DIR)

build-families:
	UV_CACHE_DIR=$(UV_CACHE_DIR) uv run blocksignal build-families --data-dir $(DATA_DIR)

build-labels: normalize
	@echo "Lifecycle labels are limited to archive inclusion metadata; right-censoring and competing-risk labels require a verified observation cutoff."

train-baseline:
	UV_CACHE_DIR=$(UV_CACHE_DIR) uv run blocksignal train-baseline --data-dir $(DATA_DIR)

test:
	UV_CACHE_DIR=$(UV_CACHE_DIR) uv run pytest
	cd services/api && cargo test --workspace --lib --bins
	cd apps/web && pnpm typecheck

lint:
	cd services/api && cargo fmt --all --check && cargo clippy --workspace -- -D warnings
	cd apps/web && pnpm typecheck

build:
	cd services/api && cargo build --release --workspace
	cd apps/web && pnpm build

clean:
	rm -rf apps/web/.next services/api/target .venv
