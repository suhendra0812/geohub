# syntax=docker/dockerfile:1.7
# Build context: repository root (uses the Cargo workspace).
#   docker build -f apps/api/Dockerfile -t geohub-api .

FROM rust:1.98-bookworm AS build
WORKDIR /src
ARG APP_VERSION=""
ENV APP_VERSION=${APP_VERSION}
# geohub-ingest (terrio) is a heavy cold build (see profile.release.package.terrio in Cargo.toml).
# If the builder still runs out of memory, lower the parallelism, e.g. --build-arg BUILD_JOBS=1.
# Empty = one job per CPU.
ARG BUILD_JOBS=""
# Cargo profile of the image. CI passes "ci", a much faster build for the end-to-end run.
ARG CARGO_PROFILE=release
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY apps/api ./apps/api
COPY apps/ingest ./apps/ingest
# Optional extra CA (e.g. a TLS-inspecting corporate proxy), never disabling TLS:
#   docker build --secret id=extra_ca,src=path/to/ca.pem ...
RUN --mount=type=secret,id=extra_ca,required=false \
    --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    if [ -s /run/secrets/extra_ca ]; then cat /run/secrets/extra_ca >> /etc/ssl/certs/ca-certificates.crt; fi && \
    cargo build --profile "$CARGO_PROFILE" --locked ${BUILD_JOBS:+--jobs "$BUILD_JOBS"} -p geohub-api -p geohub-ingest && \
    cp "target/$CARGO_PROFILE/geohub-api" "target/$CARGO_PROFILE/geohub-ingest" / && mkdir -p /export-tmp

# Small runtime: no shell, no package manager, non-root.
# geohub-api runs geohub-ingest from its own directory (GEOHUB_INGEST_BIN overrides it).
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /geohub-api /geohub-ingest /usr/local/bin/
# Scratch for file exports (GEOHUB_EXPORT_TMP): owned by nonroot, so the named volume mounted
# here starts writable.
COPY --from=build --chown=nonroot:nonroot /export-tmp /var/tmp/geohub-export
ENV BIND_ADDR=0.0.0.0:8080 LOG_FORMAT=json
EXPOSE 8080
USER nonroot
HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=20s CMD ["/usr/local/bin/geohub-api", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/geohub-api"]
