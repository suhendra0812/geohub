# GeoHub CMS — Frontend (Geoportal Portal)

Frontend dari GeoHub CMS, dibangun dengan **React + Vite + TypeScript** dan
**MapLibre GL** untuk peta. Menyediakan antarmuka portal dan studio peta.

Repository ini adalah **git submodule** dari `geohub-cms`. Lihat repo utama
untuk cara menjalankan seluruh stack.

## Fitur

- Portal Geoportal: Home, Workspace, Enterprise, Insight Board, Teams
- **Map Studio** berbasis MapLibre GL dengan:
  - Basemap, navigasi, skala, fullscreen, geolokasi
  - Styling layer, atribut tabel, inspeksi fitur
  - Alat ukur (jarak/luas), mode draw
- i18n (Indonesia & Inggris)
- Layanan: `basemaps`, `datasets`, `gisUtils`, `mockData`

## Struktur

```
frontend/
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── main.tsx
    ├── App.tsx
    ├── components/    # Navbar, Sidebar, LayerStyler, MapTools, dll
    ├── layouts/       # PortalLayout, MapStudioLayout
    ├── pages/         # HomePage, WorkspacePage, dll
    ├── services/      # basemaps, datasets, gisUtils, mockData
    ├── i18n/          # terjemahan
    ├── types/         # tipe TypeScript
    └── styles.css
```

## Menjalankan

### Prasyarat

- [Node.js](https://nodejs.org) 18+ (npm), atau Docker via compose.

### Via Docker Compose (disarankan, dari repo utama)

```sh
# Frontend saja (independen, tanpa perlu backend jalan)
docker compose up frontend
```

### Langsung (dari folder ini)

```sh
npm install
npm run dev   # dev server di http://localhost:5173
```

Build produksi:

```sh
npm run build
npm run preview
```

## Konfigurasi Backend URL (Env Variable)

Frontend **tidak bergantung** pada backend untuk bisa berjalan. Alamat backend
dibaca dari variabel lingkungan `VITE_BACKEND_URL`, dipakai oleh:

- Proxy dev **Vite** (`vite.config.ts`)
- Health check aplikasi (`src/App.tsx` via helper `backendUrl`)

| Variabel | Default (local) | Keterangan                          |
|----------|-----------------|-------------------------------------|
| `VITE_BACKEND_URL` | `http://localhost:8080` | Base URL backend (tanpa trailing `/`) |

```sh
VITE_BACKEND_URL=http://localhost:8080 npm run dev
```

Via Docker Compose, gunakan `BACKEND_URL` (diteruskan ke `VITE_BACKEND_URL`):

```sh
docker compose up frontend -e BACKEND_URL=http://host.docker.internal:8080
```

## Proxy Dev (vite.config.ts)

Proxy mengarahkan permintaan berikut ke backend:

- `/health`
- `/api`
- `/tiles`
