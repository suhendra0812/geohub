# Migrasi dari geohub-cms

GeoHub v1 adalah monorepo baru yang menggabungkan `geohub-cms` (root),
`geohub-cms-backend` (→ `apps/api`) dan `geohub-cms-frontend` (→ `apps/web`).
Riwayat commit kedua submodule dipertahankan.

## Perubahan yang memutus kompatibilitas

| geohub-cms | GeoHub v1 |
|---|---|
| Skema `sql/schema.sql` dijalankan tiap start | Migrasi berversi `apps/api/migrations` |
| Admin `suhendra` + hash bawaan di `seed.sql` | Admin dibuat dari `GEOHUB_ADMIN_*` saat DB kosong |
| `GET /api/assets` tanpa auth mengembalikan **semua** aset (termasuk privat) | Hanya aset yang boleh dilihat pemanggil |
| Data dataset disimpan di `assets.config.data` (blob, maks 2 MB) | Tabel `features` + `GET/PUT /api/assets/{id}/features`; `config.data` pada create/update dataset dipindahkan otomatis |
| Martin (`/tiles/dataset_*`) tanpa kontrol akses | `GET /api/tiles/{asset}/{z}/{x}/{y}.pbf` dengan kebijakan |
| Token JWT 24 jam di `localStorage` | Access 15 menit di memori + refresh cookie HttpOnly berotasi |
| `GET /api/teams/{id}/toggle` | `POST /api/teams/{id}/join` / `leave` |
| `/api/dashboards`, `/api/items`, `/api/maps` (data statis) | Aset bertipe `app`/`map` |
| Tipe aset `layer`, `application`, `document` | `service`, `app`, `file` (klien memetakan nilai lama) |
| Proxy OGC tanpa auth, DNS bisa di-rebind | Wajib login, IP dipin, tanpa redirect |
| `.npmrc` `strict-ssl=false` | Dihapus |

## Memindahkan data lama

Skema baru tidak di-upgrade di tempat dari DB lama. Jalur yang disarankan:

1. Jalankan GeoHub v1 dengan DB baru.
2. Ekspor aset lama (`SELECT title, description, asset_type, access, tags, config FROM assets`) lalu `POST /api/assets` per baris memakai akun pemilik — `config.data` milik dataset otomatis dipindah ke tabel `features`; tipe lama dipetakan seperti tabel di atas.
3. Login pengguna lama: hash bcrypt bisa disalin ke `users.password_hash`; akan di-upgrade ke Argon2id saat login pertama.
