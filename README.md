# GeoHub CMS — Backend (GIS Server)

Backend dari GeoHub CMS, dibangun dengan **Rust (axum)**. Menyediakan REST API
untuk frontend, mencakup health check, katalog item, peta, dan endpoint tile
(stub).

Repository ini adalah **git submodule** dari `geohub-cms`. Lihat repo utama
untuk cara menjalankan seluruh stack.

## Fitur

- REST API dengan **axum** + **tokio**
- Endpoint health check: `GET /health`, `GET /api/health`
- Katalog & peta (sementara data statis):
  - `GET /api/items` — katalog dataset
  - `GET /api/maps` — daftar peta
- Endpoint tile stub: `GET /tiles/:tileset/:z/:x/:y`
- CORS diaktifkan untuk semua origin
- Logging dengan `tracing` / `tracing-subscriber`

## Struktur

```
backend/
├── Cargo.toml
├── .env.example
├── docker/initdb/    # skrip inisialisasi PostGIS (dipakai service `db`)
├── migrations/       # skema SQL (migrasi)
├── sql/              # skema SQL referensi
└── src/
    └── main.rs       # entrypoint & routes
```

## Menjalankan

### Prasyarat

- [Rust](https://www.rust-lang.org/tools/install) (edition 2021), atau Docker
  untuk menjalankan via compose.

### Via Docker Compose (disarankan, dari repo utama)

```sh
# Database + backend
docker compose up backend
```

### Langsung (dari folder ini)

```sh
cp .env.example .env   # sesuaikan DATABASE_URL sesuai kebutuhan
cargo run
```

Server berjalan di `http://localhost:8080`.

## Konfigurasi (Environment Variables)

| Variabel     | Default                          | Keterangan                    |
|--------------|----------------------------------|-------------------------------|
| `DATABASE_URL` | `postgres://geoportal:geoportal_pass@db:5432/geoportal` | DSN koneksi PostgreSQL/PostGIS |
| `RUST_LOG`   | `info`                           | Level log tracing             |

DSN dapat di-override saat `docker compose up`:

```sh
docker compose up backend -e DATABASE_URL=postgres://user:pass@db:5432/mydb
```

## Endpoint Ringkas

| Method | Path                        | Keterangan                |
|--------|-----------------------------|---------------------------|
| GET    | `/health`                   | Health check              |
| GET    | `/api/health`               | Health check (alias)      |
| GET    | `/api/items`                | Katalog dataset           |
| GET    | `/api/maps`                 | Daftar peta               |
| GET    | `/tiles/:tileset/:z/:x/:y`  | Tile (belum diimplementasi) |
