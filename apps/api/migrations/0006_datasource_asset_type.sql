-- Data sources are assets too.
ALTER TABLE assets DROP CONSTRAINT assets_asset_type_check;
ALTER TABLE assets ADD CONSTRAINT assets_asset_type_check
    CHECK (asset_type IN ('map', 'dataset', 'service', 'tile', 'file', 'app', 'form', 'datasource'));
