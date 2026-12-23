# Hosted rasters

Since 0.9.0. Related: [Map Studio](map-studio.md), [file import](file-import.md), [access control](access-control.md).

## Purpose

Host an orthophoto or a DEM as a `raster` asset and show it as a layer in Map Studio, without a raster tile server.

## How it works

- **Upload**: *Buat Baru → Raster* (`/catalogue/asset/add-raster`) creates a `raster` asset and uploads a GeoTIFF with the asset file flow (`/upload`, `/upload/complete`), then calls `POST /api/assets/{id}/raster`. The upload is capped by `MAX_UPLOAD_BYTES` (512 MB by default).
- **Processing** (`routes::rasters`): a background task, under the shared ingest permits and timeout, copies the object to the scratch directory and runs `geohub-ingest raster`. It reprojects the file to EPSG:3857, writes a DEFLATE-compressed Cloud Optimized GeoTIFF (terrio, no GDAL) and checks it with `validate_cog`. The API stores the COG in place of the upload, sets the asset's `extent` and records `config.raster`: `status` (`processing`, `ready` or `error`), `message`, `width`, `height`, `bands`, `data_type`, `nodata`, `bounds` (EPSG:4326), `source_epsg`, `overviews`, `min` and `max` of the first band.
- **The original is not kept.** The COG replaces the upload, so a download returns the EPSG:3857 COG.
- **A file without a CRS** fails with a message asking for one; the asset page then offers *Proses* with a source CRS. A file that is not a raster ends in `error`. A `processing` asset older than one hour can be processed again.
- **Reading**: `GET /api/assets/{id}/raster/cog` forwards `Range` requests to storage and streams the answer. It checks the asset's access on every request (404 when the caller has none, or the raster is not `ready`) and answers `Cache-Control: private, max-age=60`. There is no bucket CORS to configure, because the browser only talks to the API.
- **Map Studio**: a `ready` raster is listed in the catalog next to the datasets. The layer is a MapLibre `raster` source on `cog://<origin>/api/assets/<id>/raster/cog`, read in the browser with `@geomatico/maplibre-cog-protocol` (geotiff.js). The protocol fetches with its own `fetch`, so the web client passes it the session's access token as `Authorization` and renews it on each token refresh. A single-band numeric raster (not `Byte`) gets a `#color:BrewerSpectral9,<min>,<max>,c` ramp; imagery draws as stored. The layer keeps its extent, so *Zoom* works after a reload.
- **Style** (Map Studio, *Gaya* tab): a single-band raster can use a color ramp (the COG protocol's `#color:ramp,min,max` fragment, so changing it rebuilds the source); every hosted raster has brightness, contrast, saturation, hue and resampling (MapLibre raster paint). Imagery with several bands keeps its own colors. The settings are saved in the map as `rasterStyle`.
- **Audit**: `raster.processed` and `raster.error`.

## Decisions

- **COG read in the browser, not tiles built on the server.** No GDAL in the image, no tile server, and the file is served from object storage. A pre-rendered PMTiles archive was rejected: it freezes the styling and drops the pixel values a DEM needs.
- **EPSG:3857 only.** The browser protocol does not reproject, so the API converts once at upload.
- **Reads go through the API,** not a presigned URL: access follows the asset on every request and the bucket needs no CORS rules for `Range`. The cost is that the API streams the bytes.

## Limits

- Access is per asset (ACL); rasters have no row or field policies.
- Not yet: raster layers in App Builder's linked Map widget (it shares the renderer, untested), a color ramp chooser, band math, hillshade and 3D terrain, files above the upload cap, and removing the object when an asset is deleted while it is processing.
- Memory: reprojection runs in the `geohub-ingest` child under its memory and CPU limits; very large rasters can hit them. Measure before raising `MAX_UPLOAD_BYTES`.
