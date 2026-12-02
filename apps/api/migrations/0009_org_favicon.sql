-- Browser tab icon for the organization. Same storage as the logo and hero:
-- small, served publicly, typed by content on upload.
ALTER TABLE org_branding ADD COLUMN favicon BYTEA, ADD COLUMN favicon_type TEXT;
