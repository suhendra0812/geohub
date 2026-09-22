FROM rust:1.98 as builder

ARG APP_VERSION
ENV APP_VERSION=${APP_VERSION}

WORKDIR /usr/src/app

# Leverage layer caching: copy manifests first, build deps stub, then real source.
COPY Cargo.toml Cargo.lock ./
RUN mkdir -p src && echo "fn main() {}" > src/main.rs && cargo build --release || true
COPY src ./src
# Prune stub build, then full release build with correct source.
RUN touch src/main.rs && cargo build --release

FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y ca-certificates curl && rm -rf /var/lib/apt/lists/*

COPY --from=builder /usr/src/app/target/release/geoportal-gis-server /usr/local/bin/

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=30s CMD curl -fsS http://localhost:8080/api/health | grep -q '"status"' || exit 1

CMD ["geoportal-gis-server"]
