-- Relations between datasets: a spatial parent (e.g. hydrants) and a child
-- table without geometry (e.g. inspections). Each child record stores the
-- parent feature id in the field named `child_key`. That field carries
-- `"relation": "<relation id>"` in the child's `config.schema` so the schema
-- editor can lock it while the relation exists.

CREATE TABLE asset_relations (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    parent_id  UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    child_id   UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    child_key  TEXT NOT NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (child_id, child_key),
    CHECK (parent_id <> child_id)
);
CREATE INDEX asset_relations_parent_idx ON asset_relations(parent_id);

-- Removing a relation (directly, or by cascade when either asset is deleted)
-- turns the key back into an ordinary field. A cascade never runs API code,
-- so this lives in the database. When the child itself is being deleted the
-- UPDATE finds no row and does nothing.
CREATE FUNCTION asset_relations_unmark() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE assets
       SET config = jsonb_set(config, '{schema}', (
             SELECT COALESCE(jsonb_agg(CASE WHEN f->>'relation' = OLD.id::text THEN f - 'relation' ELSE f END ORDER BY i), '[]'::jsonb)
               FROM jsonb_array_elements(config->'schema') WITH ORDINALITY AS e(f, i)))
     WHERE id = OLD.child_id
       AND jsonb_typeof(config->'schema') = 'array';
    RETURN NULL;
END $$;

CREATE TRIGGER asset_relations_unmark AFTER DELETE ON asset_relations
    FOR EACH ROW EXECUTE FUNCTION asset_relations_unmark();
