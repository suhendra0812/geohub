-- Hosted rasters: a Cloud Optimized GeoTIFF in EPSG:3857, read by the map through a range proxy.
ALTER TABLE assets DROP CONSTRAINT assets_asset_type_check;
ALTER TABLE assets ADD CONSTRAINT assets_asset_type_check
    CHECK (asset_type IN ('map', 'dataset', 'service', 'tile', 'file', 'app', 'form', 'datasource', 'raster'));
