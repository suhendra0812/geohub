# Model keamanan GeoHub

Semua keputusan akses dibuat oleh satu modul murni, [`crates/policy`](crates/policy),
yang diuji unit secara menyeluruh dan dipakai oleh setiap jalur data (REST,
vector tile, sinkron offline, unduhan file). Tidak ada jalur yang membaca data
tanpa melewati modul ini.

## 1. Identitas & sesi

| Mekanisme | Detail |
|---|---|
| Kata sandi | Argon2id (default `argon2` crate). Hash bcrypt lama dari geohub-cms diverifikasi sekali lalu di-upgrade otomatis. Minimal 10 karakter. |
| Access token | JWT HS256, umur default 15 menit, hanya berisi `sub` + `sid` (id sesi). Peran, tim, dan hak akses dibaca ulang dari DB **setiap request**, sehingga perubahan peran/penonaktifan berlaku seketika. |
| Sesi | Satu baris `sessions` per perangkat. JWT ditolak jika sesinya dicabut/kedaluwarsa → logout & "cabut perangkat" langsung efektif. |
| Refresh token | 256-bit acak, dirotasi setiap dipakai, hanya SHA-256 yang disimpan. Dikirim sebagai cookie `HttpOnly; SameSite=Strict; Path=/api/auth` (+`Secure` di produksi). Access token disimpan **di memori** web app, bukan `localStorage`. |
| API key | `ghk_` + 256-bit, ditampilkan sekali, hanya hash disimpan, wajib kedaluwarsa (1–365 hari), bisa **hanya-baca**. Key tidak bisa membuat/mencabut key, mengubah kata sandi, atau mengelola sesi. Menonaktifkan akun mencabut semua key. |
| Brute force | Rate limit login per IP dan per username; akun terkunci 15 menit setelah 10 kegagalan; verifikasi dummy untuk username tak dikenal (anti user-enumeration lewat timing). |
| Bootstrap | Admin pertama dibuat dari env hanya bila DB kosong. Tidak ada kredensial bawaan. |

## 2. Peran & hak akses

Peran organisasi memberi hak akses default; admin dapat **menambah atau mencabut**
hak akses individual per pengguna.

| Hak akses | viewer | member | publisher | admin |
|---|:-:|:-:|:-:|:-:|
| `apikeys:manage` | ✓ | ✓ | ✓ | ✓ |
| `content:create`, `data:edit`, `field:collect`, `team:create`, `share:team`, `share:org` | | ✓ | ✓ | ✓ |
| `share:public`, `content:publish` | | | ✓ | ✓ |
| `users:admin`, `org:admin`, `audit:read`, `content:admin` | | | | ✓ |

API key hanya-baca kehilangan semua hak tulis secara otomatis.

## 3. Izin per aset

Izin: `none < view < edit < manage`.

1. Anonim: `view` hanya untuk aset `public`.
2. `public` → `view`; `org` → `view` untuk anggota organisasi yang sama.
3. Pemilik dan admin konten organisasi → `manage`.
4. Share ke **pengguna** atau **tim** (`view`/`edit`/`manage`), opsional **kedaluwarsa**. Share tidak pernah melintasi organisasi (divalidasi server + trigger FK kondisional).
5. API key hanya-baca dibatasi maksimal `view`.

Aset yang tidak boleh dilihat dilaporkan sebagai **404**, bukan 403, agar keberadaannya tidak bocor.
Mengubah visibilitas butuh `manage` + hak `share:org`/`share:public` yang sesuai.

## 4. Kebijakan baris & kolom (dataset)

Setiap aturan: `principal` (any / authenticated / user / team / role≥), `row_filter`
(AST: `eq ne gt gte lt lte in contains is_null bbox and or not`, nilai bisa
`{"$viewer":"id"|"username"|"org_id"|"teams"}`), `fields` (kolom terlihat), `editable`.

- Begitu dataset punya ≥1 aturan, **deny by default**: pengguna tanpa aturan yang cocok tidak melihat baris apa pun.
- Aturan yang cocok digabung: filter baris di-OR, kolom di-union.
- Edit hanya lewat aturan `editable` **dan** izin `edit` **dan** hak `data:edit`/`field:collect`.
- Hasil edit diverifikasi ulang di dalam transaksi: Anda tidak bisa memindahkan baris keluar/masuk cakupan yang boleh Anda ubah.
- Kolom tersembunyi tidak dapat dibaca maupun ditimpa (nilai lama dipertahankan).
- Pemilik/`manage` tidak dibatasi.
- Filter dikompilasi menjadi SQL **berparameter** — nama kolom dan nilai selalu di-bind, tidak pernah disisipkan. Batas kedalaman 8 dan 64 node.
- Diterapkan identik pada: `GET features`, vector tile (`ST_AsMVT`), sync pull/push, dan lampiran.

## 5. Object storage

- Byte file tidak melewati API. Klien meminta presigned URL (PUT 15 menit / GET 5 menit) setelah otorisasi.
- Key objek dibentuk server (`org/{org}/assets/{id}/{uuid}.{ext}`); `complete` menolak key yang bukan milik aset tersebut, lalu memverifikasi ukuran sebenarnya via `HEAD`.
- Allowlist content-type, batas ukuran (`MAX_UPLOAD_BYTES`), kuota per organisasi.
- Lampiran tertunda yang tidak diselesaikan dibersihkan otomatis setelah 24 jam.

## 6. Proxy OGC (anti-SSRF)

Hanya untuk pengguna terautentikasi; http(s) saja; tanpa kredensial di URL;
allowlist host opsional; semua alamat hasil DNS harus publik (IPv4/IPv6, termasuk
CGNAT, link-local, ULA, IPv4-mapped); koneksi **dipin** ke IP yang sudah divetting
(tanpa celah DNS rebinding); redirect tidak diikuti; respons maks 20 MB dan disajikan
dengan `CSP: sandbox`.

## 7. Audit

Tabel `audit_log` append-only (trigger menolak UPDATE/DELETE). Mencatat login
(berhasil/gagal), perubahan aset/visibilitas, share, kebijakan, edit/sinkron fitur,
unggah/unduh file, API key, sesi, tim, dan administrasi pengguna — beserta pelaku,
jenis kredensial (sesi/API key), IP, dan detail.

## 8. Hardening deployment

- API: image distroless non-root, `read_only: true`, `cap_drop: ALL`, `no-new-privileges`.
- Web: nginx-unprivileged; CSP, `X-Frame-Options: DENY`, `nosniff`, `Permissions-Policy`.
- API: CSP `default-src 'none'`, CORS same-origin secara default (`*` ditolak di produksi), batas body 2 MB (64 MB untuk endpoint data), timeout 60 detik.
- `X-Forwarded-For` hanya dipercaya bila `TRUST_PROXY=true`.
- Service worker tidak pernah meng-cache respons `/api/*`.

## Pelaporan kerentanan

Repositori ini privat. Laporkan temuan langsung ke pemelihara; jangan membuka issue publik.
