# Arsitektur

```
 Browser / PWA (React, MapLibre, Workbox, IndexedDB)
   │  same-origin /api/*                     │ presigned PUT/GET (langsung)
   ▼                                         ▼
 web (nginx-unprivileged) ──/api──▶ api (Rust/axum) ──S3 SigV4──▶ storage (RustFS / S3 apa pun)
                                        │
                                        ▼
                               db (PostgreSQL 17 + PostGIS 3.5)
```

## Prinsip

1. **Ringan**: 4 kontainer, satu binary Rust (image ~50 MB), tidak ada tile server/queue/cache terpisah. Data GeoJSON dan MVT dirakit di PostgreSQL (`jsonb_build_object`, `ST_AsMVT`) dan dialirkan apa adanya — API tidak mem-parse ulang.
2. **Satu jalur otorisasi**: setiap pembacaan data melewati `acl::dataset_access` → `geohub_policy::data_access`, lalu predikat SQL dari `Filter::to_sql`.
3. **Byte besar tidak lewat API**: file & lampiran via presigned URL.
4. **Offline-first di lapangan**: perubahan ditulis lokal dulu, sinkron per-op dengan versi optimistis.

## API (`apps/api`)

| Modul | Tanggung jawab |
|---|---|
| `config` | Konfigurasi dari env; menolak konfigurasi tidak aman di produksi |
| `auth` | Argon2id, JWT, refresh/API key, extractor `Auth`/`MaybeAuth`, `ReqMeta` |
| `acl` | Jembatan DB ↔ `geohub-policy` (izin aset, kebijakan, predikat SQL) |
| `routes::assets` | Konten, pencarian, share, kebijakan, favorit, pratinjau akses |
| `routes::features` | Baca/replace GeoJSON, protokol sinkron pull/push |
| `routes::tiles` | MVT per aset |
| `routes::files` | Presigned upload/download, lampiran fitur |
| `routes::teams`, `routes::admin` | Tim, organisasi, pengguna, audit, aktivitas, notifikasi |
| `routes::ogc` | Proxy OGC anti-SSRF |
| `storage` | Klien S3 sans-IO (`rusty-s3`) — signing saja, HTTP lewat `reqwest` |

Migrasi: `apps/api/migrations/*.sql` dijalankan otomatis saat start (`sqlx::migrate!`).

## Model data

- `assets` — satu tabel untuk semua tipe konten; `config` JSONB untuk definisi (skema dataset, konfigurasi peta, OGC), `extent`, `storage_key`, `search` (tsvector via trigger).
- `features` — `(id, asset_id, geom 4326, props jsonb, version, seq, deleted)`. `seq` adalah sequence global yang naik setiap perubahan (trigger), dipakai sebagai kursor sinkron. Penghapusan = tombstone agar klien offline ikut menghapus.
- `feature_history` — snapshot lengkap setiap create/update/delete fitur, ditulis oleh trigger `features_history` (AFTER INSERT/UPDATE pada `features`), jadi semua jalur tulis tercatat. Snapshot `delete` menyimpan isi terakhir sebelum dihapus. Riwayat per fitur dan baca `as_of` memakai predikat baris dan masker kolom yang sama, dievaluasi terhadap setiap snapshot. Ganti nama/hapus field ikut mengubah riwayat (`SET LOCAL geohub.skip_history`), ubah tipe dicatat sebagai versi baru. `history_meta.started_at` menandai awal pencatatan.
- `sync_conflicts` — edit sinkron yang kalah (versi dasar usang), disimpan untuk ditinjau pengelola: terapkan sebagai versi baru atau abaikan.
- `asset_shares`, `asset_policies` — otorisasi granular.
- `sessions`, `api_keys` — kredensial (hash saja).
- `audit_log` — append-only.
- `attachments` — metadata file di object storage per fitur.

## Protokol sinkron (GeoHub Field)

1. **Unduh**: `GET /api/assets/{id}` (skema) lalu `GET /api/assets/{id}/sync?since=0` (berhalaman, `has_more`).
2. **Edit lokal**: ditulis ke IndexedDB + antrean; edit beruntun pada fitur yang sama digabung.
3. **Push**: `POST /api/assets/{id}/sync {ops:[{op, id, base_version, geometry, properties}]}` — tiap op transaksi sendiri → `ok | conflict(+server) | denied | error`.
4. **Pull**: `GET …/sync?since={cursor}` — perubahan termasuk tombstone; kursor disimpan per dataset.
5. **Lampiran**: diunggah setelah fiturnya ada di server (presigned PUT → `complete`).

Konflik tidak pernah ditimpa diam-diam: salinan server dipertahankan dan ditampilkan di tab *Masalah*. Server juga menyimpan edit yang kalah di `sync_conflicts`, sehingga pengelola dataset bisa menerapkannya nanti dari *Detail aset → Pengaturan → Konflik sinkron*.

## Web (`apps/web`)

- Shell portal (~95 KB JS) dimuat duluan; Map Studio, Field, Admin, dll. di-*lazy load*. MapLibre & editor (≈590 KB gzip) hanya diunduh di rute peta.
- Access token di memori; refresh otomatis single-flight saat 401.
- Service worker (Workbox): precache app shell, cache basemap (CacheFirst, 30 hari) agar peta tetap tampil offline di area yang pernah dibuka; **tidak** meng-cache `/api`.

## Kinerja — catatan

- Listing aset: satu query dengan `count(*) OVER ()`, indeks GIN full-text.
- Baca fitur: satu query, JSON dirakit di DB, batas 50k/req (gunakan tile untuk data besar).
- Tile: indeks GIST parsial (`WHERE NOT deleted`), batas 100k fitur/tile, `Cache-Control: public` hanya untuk data publik tanpa kebijakan.
- Rilis Rust: LTO thin, `codegen-units=1`, `panic=abort`, strip.
