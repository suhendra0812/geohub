FROM rust:1.98 as builder

ARG APP_VERSION
ENV APP_VERSION=${APP_VERSION}

WORKDIR /usr/src/app

COPY Cargo.toml ./
COPY src ./src

RUN cargo build --release

FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y ca-certificates && rm -rf /var/lib/apt/lists/*

COPY --from=builder /usr/src/app/target/release/geoportal-gis-server /usr/local/bin/

EXPOSE 8080

CMD ["geoportal-gis-server"]
