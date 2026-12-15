FROM rust:latest AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates/ethereum-core/Cargo.toml crates/ethereum-core/Cargo.toml
COPY crates/ethereum-core/src crates/ethereum-core/src
COPY crates/transaction-decoder/Cargo.toml crates/transaction-decoder/Cargo.toml
COPY crates/transaction-decoder/src crates/transaction-decoder/src
COPY crates/analytics/Cargo.toml crates/analytics/Cargo.toml
COPY crates/analytics/src crates/analytics/src
COPY crates/fee-engine/Cargo.toml crates/fee-engine/Cargo.toml
COPY crates/fee-engine/src crates/fee-engine/src
COPY services/api/Cargo.toml services/api/Cargo.toml
COPY services/api/src services/api/src
RUN cargo build --release --locked -p blocksignal-api

FROM debian:stable-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system app && useradd --system --gid app --home-dir /nonexistent app
COPY --from=build /src/target/release/blocksignal-api /usr/local/bin/blocksignal-api
USER app
ENV API_BIND=0.0.0.0:8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 CMD curl --fail --silent http://127.0.0.1:8080/health || exit 1
ENTRYPOINT ["/usr/local/bin/blocksignal-api"]
