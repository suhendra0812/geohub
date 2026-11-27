-- Personal content folders (ArcGIS Online "My Content" style): one level,
-- owned by a user. An item lives in at most one of its owner's folders;
-- NULL folder_id = the owner's root folder.

CREATE TABLE folders (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    owner_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title      TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX folders_owner_title_uq ON folders (owner_id, lower(title));
CREATE TRIGGER folders_touch BEFORE UPDATE ON folders FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

ALTER TABLE assets ADD COLUMN folder_id UUID REFERENCES folders(id) ON DELETE SET NULL;
CREATE INDEX assets_folder_idx ON assets (folder_id) WHERE folder_id IS NOT NULL;

-- "Modified" should mean the content changed: moving between folders and the
-- view counter no longer bump updated_at.
DROP TRIGGER assets_touch ON assets;
CREATE TRIGGER assets_touch
    BEFORE UPDATE OF org_id, owner_id, asset_type, title, description, tags, access, config,
                     extent, storage_key, size_bytes, content_type, thumbnail_key
    ON assets FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
