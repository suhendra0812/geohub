# GeoHub

Platform GIS web yang ringan dan cepat — terinspirasi ArcGIS Online, dengan
model keamanan granular, object storage, dan aplikasi lapangan PWA yang bisa
bekerja offline.

| Komponen | Teknologi | Lokasi |
|---|---|---|
| API | Rust 1.98 · axum 0.8 · sqlx 0.9 (Tokio) | [`apps/api`](apps/api) |
| Mesin kebijakan akses | Rust murni, tanpa I/O, 23 unit test | [`crates/policy`](crates/policy) |
| Web + PWA | React 18 · Vite 6 · MapLibre GL · Workbox | [`apps/web`](apps/web) |
| Database | PostgreSQL 17 + PostGIS 3.5 | `docker-compose.yml` |
| Object storage | S3-compatible (default: RustFS 1.0, Rust) | `docker-compose.yml` |

Hanya **4 kontainer** (db, storage, api, web). Image API ~50 MB (distroless,
non-root, read-only filesystem). Vector tile dibuat langsung oleh PostGIS lewat
API, jadi tidak perlu tile server terpisah.

## Nomenklatur

GeoHub memakai istilahnya sendiri. Padanan kasar dengan ArcGIS Online:

| GeoHub | ArcGIS Online | Keterangan |
|---|---|---|
| **Asset** | Item | Satu model untuk semua konten |
| `dataset` | Hosted Feature Layer | Data vektor di tabel `features` |
| `map` | Web Map | Konfigurasi peta (layer, basemap, view) |
| `service` | Map/Feature Service (eksternal) | WMS/WFS/WMTS |
| `tile`, `file`, `app`, `form` | Tile layer, file, app, Survey | |
| **Workspace** | My Content | Folder pribadi satu tingkat, seperti My Content |
| **Team** | Group | Peran anggota: `member` / `manager` |
| **Organization** | Organization | |
| Peran `viewer` · `member` · `publisher` · `admin` | Viewer · User · Publisher · Administrator | |
| **Map Studio** | Map Viewer | |
| **GeoHub Field** | Field Maps / Survey123 | PWA offline |
| **App Builder** | Experience Builder / Dashboards | Aplikasi web dari widget, aset tipe `app` |

## Fitur

- **Konten**: CRUD aset, pencarian full-text (`websearch_to_tsquery`), filter tipe/tag/bbox, favorit, jumlah view.
- **Data terhosting**: semua fitur vektor di satu tabel PostGIS (indeks GIST), berversi, dengan kursor perubahan global untuk sinkron.
- **Keamanan granular** (lihat [SECURITY.md](SECURITY.md)):
  - peran + hak akses per pengguna (grant/revoke individual);
  - berbagi per aset ke pengguna/tim dengan izin `view`/`edit`/`manage` dan **tanggal kedaluwarsa**;
  - **kebijakan baris & kolom** pada dataset (deny-by-default), ditegakkan di REST, vector tile, ekspor dan sinkron;
  - Argon2id, access token 15 menit + refresh token berotasi per perangkat (cookie HttpOnly), pencabutan sesi seketika;
  - API key pribadi (bisa hanya-baca, berkedaluwarsa, hanya hash yang disimpan);
  - penguncian akun setelah gagal login berulang, rate limit, audit log append-only.
- **Object storage**: unggah/unduh langsung dari browser ke S3 via presigned URL; API hanya mengotorisasi dan memverifikasi. Kuota penyimpanan per organisasi. Lampiran foto/audio per fitur.
- **Vector tiles**: `GET /api/tiles/{asset}/{z}/{x}/{y}.pbf` (ST_AsMVT) dengan kebijakan yang sama.
- **GeoHub Field (PWA)**: instalabel, unduh dataset untuk offline (IndexedDB), tangkap titik/garis/poligon dengan GPS, formulir otomatis dari skema dataset, foto, antrean edit, sinkron otomatis, deteksi konflik per fitur.
- **Map Studio**: editor peta ala ArcGIS Map Viewer — per layer ada Filter, Style (tunggal / kategori / gradasi warna atau ukuran), Pop-up bertemplat, Label, Fields (alias, format, urutan), Ekspresi (field hasil rumus) dan Sumber; tabel atribut dibuka dari layer dan menempel di bawah peta. Panel **Edit** (bilah kanan): buat fitur dari templat (satu per kategori style), gambar di peta lalu isi formulir atribut (alias, wajib, daftar pilihan, rentang, nilai bawaan dari skema dataset); klik fitur di peta untuk mengubah atribut dan geometri atau menghapusnya. Dataset hosted disimpan per fitur lewat API sync berversi (kebijakan baris/kolom berlaku, perubahan orang lain tidak tertimpa).
- **App Builder**: rakit aplikasi web dan dashboard tanpa kode di atas grid drag & drop (react-grid-layout) dengan tata letak desktop dan ponsel terpisah. Template: Blank Canvas, Map Viewer, Showcase Map, KPI Dashboard, Operations Dashboard, Data Editor, Data Explorer, Analytic Report. 21 widget: peta, legenda, daftar layer, galeri basemap, pencarian, penanda, koordinat, tabel, detail, daftar, filter, editor, ekspor, grafik (13 jenis, Apache ECharts), KPI, gauge, teks, gambar, sematan, tombol, pemisah. Filter, seleksi, dan luasan peta saling tertaut antarwidget; semua data tetap melewati izin dan kebijakan baris/kolom dataset. Aplikasi publik bisa dibuka tanpa login di `/apps/view/{id}`.
- **Detail aset** (`/workspace/item/:id`, menu Kelola → *Detail aset*): *Ringkasan* (pratinjau peta, deskripsi, daftar layer, metadata), *Data* untuk dataset/formulir (tabel atribut dengan cari, urut, dan halaman; daftar field), dan *Pengaturan* (info umum, berbagi, keamanan data, file, hapus).
- **Skema dataset**: *Detail aset → Data → Field* untuk menambah, mengganti nama, mengubah tipe, mewajibkan, mendeskripsikan, memberi nilai bawaan, dan membatasi nilai (daftar pilihan / rentang) setiap field. Ganti nama dan hapus ikut mengubah data tersimpan dan kebijakan baris/kolom dalam satu transaksi; perubahan yang berisiko (hapus field yang dipakai filter kebijakan, ubah tipe yang tidak bisa dikonversi, wajib saat masih ada data kosong) ditolak dengan penjelasan. GeoHub Field memakai daftar pilihan, rentang, dan nilai bawaan ini di formulirnya.
- **Riwayat fitur**: setiap buat/ubah/hapus fitur dataset tercatat lengkap (pelaku, waktu, versi). *Detail aset → Data*: tombol riwayat per baris menampilkan linimasa beserta field yang berubah dan tombol *Kembalikan versi ini* (disimpan sebagai versi baru); *Lihat per tanggal* menampilkan tabel seperti pada waktu tertentu (`GET /api/assets/{id}/features?as_of=…`). Kebijakan baris/kolom berlaku pada setiap versi.
- **Konflik sinkron**: edit dari GeoHub Field yang kalah karena data server sudah berubah disimpan di server; pengelola dataset meninjaunya di *Pengaturan → Konflik sinkron* (perbandingan dikirim vs. di server) lalu *Terapkan* atau *Abaikan*.
- **Workspace & folder**: konten sendiri bisa dikelompokkan ke folder pribadi satu tingkat (ala ArcGIS Online My Content). Pindahkan lewat centang + dialog atau seret ke folder; menghapus folder mengembalikan isinya ke folder utama. Pindah folder tidak mengubah tanggal “diubah”.
- **OGC**: impor WMS/WFS/WMTS lewat proxy yang dikeraskan terhadap SSRF.

## Mulai cepat

```sh
cp .env.example .env      # ganti semua secret; isi GEOHUB_ADMIN_PASSWORD (≥12 karakter)
docker compose up -d --build
```

- Web: <http://localhost:5173> (login dengan `GEOHUB_ADMIN_USERNAME` / `GEOHUB_ADMIN_PASSWORD`)
- Field app: <http://localhost:5173/field> → "Install app" di browser ponsel
- API health: <http://localhost:5173/health>

Admin pertama dan organisasi dibuat otomatis **hanya** saat database belum berisi
pengguna. Tidak ada kredensial bawaan di dalam image. Hapus
`GEOHUB_ADMIN_PASSWORD` dari `.env` setelah start pertama.

### Pengembangan lokal

```sh
docker compose up -d db storage                       # PostGIS + RustFS
cd apps/api && cargo run                              # API di :8080 (baca .env / env vars)
cd apps/web && npm ci && npm run dev                  # Vite di :5173, proxy /api → :8080
```

Variabel API untuk run lokal: `DATABASE_URL`, `JWT_SECRET`, `S3_ENDPOINT`,
`S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `GEOHUB_ADMIN_*` (lihat
[`apps/api/src/config.rs`](apps/api/src/config.rs)).

### Pengujian

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace                                 # unit test (policy, auth, SSRF, rate limit)

# end-to-end terhadap stack yang berjalan
GEOHUB_E2E_URL=http://127.0.0.1:8080 GEOHUB_E2E_PASSWORD=... cargo test -p geohub-api --test e2e

cd apps/web && npm run typecheck && npm run build
```

Tes E2E memverifikasi: login/refresh/logout, berbagi ke tim, kebijakan baris+kolom
(REST **dan** isi vector tile), sinkron offline (create/update/konflik/penolakan),
akses anonim, API key hanya-baca, unggah/unduh presigned ke object storage, guard
SSRF, dan audit log.

## Struktur repositori

```
apps/api        Rust API (axum) + migrasi SQL + tes E2E
apps/web        React + Vite + PWA (Map Studio, Workspace, Field, Admin)
crates/policy   Model otorisasi murni (peran, berbagi, kebijakan baris/kolom → SQL berparameter)
docs/           Arsitektur & catatan desain
```

Riwayat git dari `geohub-cms-backend` dan `geohub-cms-frontend` dipertahankan
(diimpor dengan `git subtree` ke `apps/api` dan `apps/web`).

Dokumentasi lebih lanjut: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ·
[SECURITY.md](SECURITY.md) · [docs/MIGRATION.md](docs/MIGRATION.md).
