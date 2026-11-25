# syntax=docker/dockerfile:1.7
# Build context: repository root (uses the Cargo workspace).
#   docker build -f apps/api/Dockerfile -t geohub-api .

FROM rust:1.98-bookworm AS build
WORKDIR /src
ARG APP_VERSION=""
ENV APP_VERSION=${APP_VERSION}
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY apps/api ./apps/api
# Optional extra CA (e.g. a TLS-inspecting corporate proxy), never disabling TLS:
#   docker build --secret id=extra_ca,src=path/to/ca.pem ...
RUN --mount=type=secret,id=extra_ca,required=false \
    --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    if [ -s /run/secrets/extra_ca ]; then cat /run/secrets/extra_ca >> /etc/ssl/certs/ca-certificates.crt; fi && \
    cargo build --release --locked -p geohub-api && \
    cp target/release/geohub-api /geohub-api

# Small runtime: no shell, no package manager, non-root.
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /geohub-api /usr/local/bin/geohub-api
ENV BIND_ADDR=0.0.0.0:8080 LOG_FORMAT=json
EXPOSE 8080
USER nonroot
HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=20s CMD ["/usr/local/bin/geohub-api", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/geohub-api"]
