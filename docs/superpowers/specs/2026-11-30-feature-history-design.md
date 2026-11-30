# Riwayat fitur dataset — desain

Status: draf, menunggu persetujuan.

## Maksud

GeoHub sekarang hanya menyimpan keadaan terakhir setiap fitur, ditambah
`version`, `seq`, dan tanda `deleted`. Begitu atribut atau geometri diubah,
nilai lamanya hilang. Akibatnya tiga pertanyaan tidak bisa dijawab:
- siapa mengubah apa, dan kapan;
- seperti apa data ini pada tanggal tertentu;
- edit siapa yang kalah saat terjadi konflik sinkron.

Konsepnya diambil dari gratis-gis, yang mencatat setiap perubahan sebagai
log append-only. Penerapannya ditulis ulang sendiri: gratis-gis berlisensi
AGPL, jadi kodenya tidak disalin.

## Tujuan
1. **Riwayat per fitur.** Setiap create, update, dan delete tercatat
   sebagai snapshot lengkap (geometri dan atribut), beserta pelaku, waktu,
   dan versi.
2. **Baca per tanggal.** Fitur sebuah dataset bisa dibaca seperti pada
   waktu T.
3. **Kembalikan versi lama.** Sebuah versi lama bisa dipulihkan sebagai
   edit baru, jadi versi yang sekarang tidak hilang.
4. **Konflik sinkron disimpan di server.** Edit yang kalah bisa ditinjau,
   diterapkan, atau diabaikan oleh pengelola dataset.
5. **Kebijakan baris dan kolom tetap berlaku** di semua jalur baca baru
   ini, sama seperti jalur baca yang sudah ada.

## Bukan tujuan (sekarang)
- Mengganti tabel `features` dengan model log. Tile, sync, ekspor,
  kebijakan, dan Field tetap membaca `features`.
- Vector tile per tanggal, dan tampilan per tanggal di Map Studio atau
  App Builder. Untuk sekarang, baca per tanggal hanya tersedia lewat API
  dan tab Data.
- Retensi atau pemangkasan riwayat otomatis. Semua riwayat disimpan;
  pengaturan retensi bisa menyusul.
- Riwayat untuk aset non-dataset.

## Anti-tujuan
- **Riwayat tidak boleh membocorkan data.** Kolom yang disembunyikan
  kebijakan, atau baris di luar cakupan baca pengguna, tidak boleh
  terlihat lewat riwayat atau baca per tanggal.
- **Jalur tulis yang ada tidak boleh melambat secara berarti.** Jalur
  tulis yang dimaksud: sync, simpan layer di Map Studio, dan migrasi
  skema.

## Pendekatan yang dipertimbangkan
| | Pendekatan | Kelebihan | Kekurangan |
|---|---|---|---|
| **A (dipilih)** | Trigger PostgreSQL `AFTER INSERT OR UPDATE ON features` menulis snapshot ke tabel `feature_history`. | Semua jalur tulis tercatat otomatis, termasuk jalur yang ditambah nanti. Tidak ada kode tulis yang bisa "lupa". Satu transaksi dengan edit. | Logika sebagian ada di SQL. Pelaku diambil dari `updated_by`. |
| B | Kode Rust di setiap jalur tulis mencatat riwayat secara eksplisit. | Semua logika di Rust. | Ada 4+ jalur tulis (sync, replace, migrasi skema, impor); jalur baru mudah terlewat. |
| C | Model log append-only seperti gratis-gis (`features` jadi proyeksi). | Riwayat jadi sumber kebenaran. | Menulis ulang tile, sync, kebijakan, ekspor, dan Field. Risikonya besar untuk hasil yang hampir sama. |

Pengguna sudah menyetujui "riwayat dulu" dengan model yang tidak mengganti
`features`. Pilihan A dibanding B adalah keputusan saya: trigger menjamin
kelengkapan.

## Desain

### Data (migrasi `0003_feature_history.sql`)

**Tabel `feature_history`:**
- Kolom:
  - `id BIGSERIAL PK`
  - `feature_id UUID`
  - `asset_id UUID REFERENCES assets ON DELETE CASCADE`
  - `version INT`
  - `op TEXT CHECK (op IN ('create','update','delete'))`
  - `geom GEOMETRY(Geometry,4326)`
  - `props JSONB`
  - `actor UUID REFERENCES users ON DELETE SET NULL`
  - `at TIMESTAMPTZ`
- Unik pada `(feature_id, version)`.
- Indeks:
  - `(feature_id, version DESC)`
  - `(asset_id, at)`

**Trigger `features_history`** (AFTER INSERT OR UPDATE, FOR EACH ROW):
- INSERT → `create`.
- UPDATE dengan `deleted` false→true → `delete`. Snapshot memakai nilai
  OLD, supaya baris delete menyimpan isi terakhir sebelum dihapus.
- UPDATE lainnya, termasuk menghidupkan kembali fitur yang terhapus →
  `update`, dengan nilai NEW.
- UPDATE yang tidak mengubah `geom`, `props`, maupun `deleted` → tidak
  dicatat.
- Pelaku = `NEW.updated_by`, waktu = `NEW.updated_at`.
  - Trigger `features_bump` yang sudah ada menyetel `updated_at = now()`
    dan menaikkan `version` di setiap UPDATE. Beberapa edit dalam satu
    transaksi tetap mendapat versi berbeda, walaupun waktunya sama.
  - Semua jalur tulis menyetel `updated_by`. Migrasi skema ikut
    menyetelnya.

**Backfill.** Satu baris `create` untuk setiap fitur hidup yang sudah ada:
- pelaku = `created_by`;
- waktu = `updated_at`;
- versi = versi sekarang.

Jadi baca per tanggal benar mulai sekarang. Sebelum migrasi tidak ada
riwayat, dan UI menyebutkan itu.

**Tabel `sync_conflicts`:**
- Kolom:
  - `id UUID PK`
  - `asset_id`
  - `feature_id`
  - `op ('upsert'|'delete')`
  - `base_version`
  - `server_version`
  - `submitted JSONB` (geometri dan atribut yang dikirim, hanya field
    yang boleh ditulis pengirim)
  - `user_id`
  - `created_at`
  - `resolved_at`, `resolved_by`, `resolution ('applied'|'dismissed')`
- Indeks `(asset_id) WHERE resolved_at IS NULL`.

### Jalur tulis yang disesuaikan
- **`replace_all` (simpan layer di Map Studio).** Sekarang semua baris
  ditandai terhapus dulu, lalu di-upsert ulang. Dengan trigger, setiap
  simpan akan menghasilkan delete+update palsu untuk setiap fitur. Ubah
  menjadi:
  - hanya baris yang tidak ada di koleksi masuk yang ditandai terhapus;
  - baris yang tidak berubah tidak di-UPDATE (`WHERE` geom/props berbeda).

  Perbandingannya:
  - atribut dengan kesamaan `jsonb`, yang tidak peduli urutan kunci;
  - geometri dengan `ST_Equals`, ditambah pemeriksaan tipe yang sama.

  Simpan pertama bisa masih mencatat perubahan karena pembulatan 7
  desimal, setelah itu stabil *(keputusan saya)*.

  Hasil sampingan yang baik: `version`/`seq` tidak naik tanpa alasan, jadi
  klien Field tidak mengunduh ulang semuanya.
- **Migrasi skema (`schema.rs`).**
  - Ganti nama field juga mengganti kunci di `feature_history.props`.
  - Hapus field juga menghapus kunci itu dari riwayat *(diputuskan
    pengguna, 2026-11-30)*. Alasannya: hapus
    field berarti datanya dibuang, dan kebijakan kolom bekerja per nama
    field. Nilai lama dengan nama yang dipakai ulang tidak boleh muncul
    kembali.
  - Untuk ganti nama dan hapus, migrasi menyetel
    `SET LOCAL geohub.skip_history = 'on'` dan trigger melewatinya.
    Riwayat sudah diubah dengan cara yang sama, jadi snapshot terakhir
    tetap sama dengan baris `features`.
  - **Konversi tipe tidak melewati riwayat** *(keputusan saya)*: setiap
    fitur yang nilainya berubah mendapat satu versi `update`. Pelakunya
    pengguna yang mengubah skema; `UPDATE` di `schema.rs` ikut menyetel
    `updated_by`. Dengan begitu snapshot terakhir selalu sama dengan
    `features`, dan pembandingan versi maupun restore tidak menampilkan
    perbedaan palsu. Versi lama menyimpan nilai lama apa adanya.
  - Ganti nama ke nama yang sudah ada sudah ditolak oleh validasi skema
    yang ada. Validasi yang sama berlaku juga untuk riwayat.
- **Sync push (`apply_op`).** Saat konflik terjadi, sisipkan baris ke
  `sync_conflicts`, lalu kembalikan respons `conflict` seperti sekarang.
  Protokolnya tidak berubah.

### API baru

Semua endpoint di bawah lewat `acl::dataset_access` dan memakai predikat
baris serta masker kolom yang sudah ada.

| Endpoint | Izin | Isi |
|---|---|---|
| `GET /api/assets/{id}/features/{fid}/history` | view | Daftar versi, terbaru dulu: `version`, `op`, `at`, pelaku (`id`, `username`), `geometry`, `properties`. |
| `GET /api/assets/{id}/features?as_of=<RFC3339>` | view | FeatureCollection seperti pada waktu T, dengan parameter `bbox`/`limit` yang sama. |
| `POST /api/assets/{id}/features/{fid}/restore` `{version}` | edit | Memulihkan versi itu sebagai edit baru lewat jalur `apply_op` yang sama. |
| `GET /api/assets/{id}/conflicts?status=open\|all` | manage | Daftar konflik: versi yang dikirim, versi server sekarang, pengirim. |
| `POST /api/assets/{id}/conflicts/{cid}/apply` | manage | Menerapkan versi yang kalah sebagai edit baru; `resolution='applied'`. |
| `POST /api/assets/{id}/conflicts/{cid}/dismiss` | manage | `resolution='dismissed'`. |

**Aturan kebijakan pada riwayat dan baca per tanggal:**
- **Masker kolom.** `properties` disaring dengan cara yang sama seperti
  `masked_props`.
- **Predikat baris.** Predikat baca dievaluasi terhadap **setiap
  snapshot** (`props`/`geom` riwayat). Versi yang tidak lolos tidak
  ditampilkan. Untuk baris `delete`, predikat dievaluasi terhadap isi
  terakhirnya. Prinsipnya: pengguna hanya melihat versi yang memang boleh
  ia lihat.
- **Kenapa per snapshot.** Baris sekarang tidak harus lolos predikat.
  - Fitur yang dipindah **ke dalam** cakupan pengguna: versi lamanya di luar
    cakupan tetap tersembunyi, karena snapshot itu tidak lolos.
  - Fitur yang dipindah **ke luar** cakupan: versi lama yang dulu boleh
    ia lihat tetap tampil, tapi versi sesudah pemindahan tidak.
  - Pembandingan nilai lama → baru hanya dihitung antar-versi yang
    terlihat, jadi isi versi yang tersembunyi tidak bocor lewat diff.
  - Predikat yang dipakai selalu kebijakan saat ini.
- **Baca per tanggal (`as_of`).** Untuk setiap fitur diambil snapshot
  terakhir dengan `at <= T`.
  - Jika snapshot itu `delete`, fitur dianggap **tidak ada** pada T.
  - Predikat baris dan masker kolom dievaluasi terhadap snapshot itu.
  - Respons membawa `history_start`, yaitu waktu migrasi riwayat. Untuk T
    sebelum waktu itu hasilnya hanya perkiraan: fitur yang terakhir
    diubah sebelum T benar, sedangkan yang diubah sesudah T tidak muncul.
    UI menampilkan peringatan itu.
  - `limit`/`bbox` sama seperti baca biasa.
- **Fitur tidak ditemukan.** Jika tidak ada versi yang lolos, respons 404,
  sama seperti fitur yang tidak ada.
- **Restore dan apply** memakai pemeriksaan tulis `apply_op`, termasuk
  aturan hasil tetap dalam baris yang boleh ditulis. Jika ditolak, respons
  `denied` dengan pesan.
- **Isi restore** *(keputusan saya)*:
  - Yang dipulihkan adalah atribut dan geometri versi yang dipilih.
  - Kunci yang tidak ada di skema sekarang dibuang. Nilai lain dipakai apa
    adanya.
  - Versi `delete` tidak bisa dipilih.
  - Restore fitur yang sedang terhapus berarti menghidupkannya kembali
    dengan isi versi itu.
  - Pemeriksaan versi dasar tidak dilakukan: restore selalu menjadi versi
    baru di atas versi terakhir.
- **Apply konflik** *(keputusan saya)*:
  - Edit yang kalah diterapkan sebagai versi baru di atas keadaan server
    sekarang, tanpa pemeriksaan versi.
  - Pemeriksaan tulis yang berlaku adalah milik **pengelola yang
    menerapkan**, karena dialah yang bertindak.
  - Konflik `delete` pada fitur yang sudah terhapus dianggap sudah
    diterapkan.
  - Daftar konflik maksimal 200 per halaman.
- **Riwayat masuk audit.** Restore dan resolusi konflik dicatat ke audit
  log (`features.restored`, `conflict.applied`, `conflict.dismissed`).

### UI web

**Detail aset → Data (tabel):**
- Menu baris "Riwayat" membuka panel samping:
  - linimasa versi (waktu, pengguna, jenis);
  - field yang berubah dibanding versi sebelumnya, nilai lama → baru;
  - catatan "geometri berubah" jika geometrinya berubah;
  - tombol "Kembalikan versi ini" bagi yang punya izin edit.
- Kontrol "Lihat per tanggal" (pemilih tanggal-waktu):
  - tabel menampilkan data `as_of`, hanya baca;
  - ada pita "Menampilkan data per …" dengan tombol kembali ke sekarang;
  - jika tanggal yang dipilih sebelum riwayat dimulai, muncul catatan
    "Riwayat tersedia sejak <tanggal migrasi>".

**Detail aset → Pengaturan → "Konflik sinkron"** (hanya pengelola, dan
hanya untuk dataset):
- daftar konflik terbuka;
- perbandingan versi kiriman dengan versi server;
- tombol Terapkan atau Abaikan;
- penanda jumlah konflik terbuka pada sub-navigasi.

Teks UI memakai `tx(id, en)`.

### Pengujian
- **e2e** (`apps/api/tests/e2e.rs`):
  - create → update → delete menghasilkan 3 versi dengan isi yang benar;
  - `as_of` di antara langkah mengembalikan isi yang sesuai;
  - restore membuat versi baru;
  - simpan layer tanpa perubahan tidak menambah riwayat;
  - ganti nama dan hapus field ikut memperbarui riwayat;
  - konflik sync tercatat dan bisa diterapkan atau diabaikan.
- **e2e kebijakan:**
  - pengguna dengan kebijakan kolom tidak melihat field tersembunyi di
    riwayat maupun `as_of`;
  - pengguna dengan kebijakan baris tidak melihat versi di luar
    cakupannya, termasuk versi lama sebelum fitur dipindah keluar dari
    cakupan.
- Typecheck dan build web berjalan seperti di CI sekarang.

## Batasan
- Tidak commit `.env`/`.certs`. Repo tetap privat.
- Pekerjaan dilakukan di branch terpisah, bukan langsung di `main`.
- Migrasi hanya menambah objek baru dan tidak mengubah kolom `features`.
  Rollback = drop trigger dan tabel baru.

## Diserahkan ke pembuat
- Bentuk JSON tepat dari respons history dan conflicts, mengikuti gaya
  respons yang sudah ada.
- Detail tampilan panel riwayat dan perbandingan konflik, mengikuti gaya
  `asset-details.css`.
- Batas `limit` untuk riwayat per fitur. Usulan: 200 versi terbaru, dengan
  paging `before_version`.
