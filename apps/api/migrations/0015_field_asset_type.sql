-- Field deployments: an asset that offers one map (config.mapId) to GeoHub Field.
ALTER TABLE assets DROP CONSTRAINT assets_asset_type_check;
ALTER TABLE assets ADD CONSTRAINT assets_asset_type_check
    CHECK (asset_type IN ('map', 'dataset', 'service', 'tile', 'file', 'app', 'form', 'datasource', 'raster', 'field'));
