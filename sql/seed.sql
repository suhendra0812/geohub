-- GeoHub Portal seed data (idempotent)
-- Run by the backend on startup.

-- Default admin / current user
-- Password for every seeded account defaults to: geohub2024
INSERT INTO users (id, username, email, password_hash, display_name, access_level, is_active)
VALUES
    ('00000000-0000-0000-0000-000000000001','suhendra','suhendra@geohub.id','$2b$10$rDd2r2q910abFTU.JtzjceLei.IkFAHlhIrPAcbg9gkCjbR9pF/ES','Suhendra','admin',TRUE),
    ('00000000-0000-0000-0000-000000000002','dewi.kartika','dewi@geohub.id','$2b$10$rDd2r2q910abFTU.JtzjceLei.IkFAHlhIrPAcbg9gkCjbR9pF/ES','Dewi Kartika','publisher',TRUE),
    ('00000000-0000-0000-0000-000000000003','andi.p','andi@geohub.id','$2b$10$rDd2r2q910abFTU.JtzjceLei.IkFAHlhIrPAcbg9gkCjbR9pF/ES','Andi Prasetyo','publisher',TRUE),
    ('00000000-0000-0000-0000-000000000004','rina.s','rina@geohub.id','$2b$10$rDd2r2q910abFTU.JtzjceLei.IkFAHlhIrPAcbg9gkCjbR9pF/ES','Rina Susanti','member',TRUE),
    ('00000000-0000-0000-0000-000000000005','budi.s','budi@geohub.id','$2b$10$rDd2r2q910abFTU.JtzjceLei.IkFAHlhIrPAcbg9gkCjbR9pF/ES','Budi Santoso','member',TRUE),
    ('00000000-0000-0000-0000-000000000006','lena.w','lena@geohub.id','$2b$10$rDd2r2q910abFTU.JtzjceLei.IkFAHlhIrPAcbg9gkCjbR9pF/ES','Lena Wulandari','viewer',FALSE)
ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash;

INSERT INTO user_roles (user_id, role_id)
SELECT u.id, r.id FROM users u, roles r
WHERE (u.username = 'suhendra' AND r.name = 'admin')
   OR (u.username IN ('dewi.kartika','andi.p') AND r.name = 'editor')
   OR (u.username IN ('rina.s','budi.s','lena.w') AND r.name = 'viewer')
ON CONFLICT DO NOTHING;

-- Organization
INSERT INTO organizations (id, name, description, location, website, founded, logo_emoji, storage_used_bytes)
VALUES (
    '10000000-0000-0000-0000-000000000001','GeoHub Indonesia',
    'Platform geospasial terpadu untuk pemerintah, lembaga riset, dan publik Indonesia.',
    'Jakarta, Indonesia','https://geohub.id','15 Januari 2024','🌐',4509715661
)
ON CONFLICT (id) DO NOTHING;

-- Assets
INSERT INTO assets (id, title, description, asset_type, owner_id, owner_name, access, tags, view_count, favorited, shared)
SELECT a.id::uuid, a.title, a.description, a.asset_type, u.id, COALESCE(u.display_name,'admin_org'), a.access, a.tags, a.view_count, a.favorited, a.shared
FROM (VALUES
    ('20000000-0000-0000-0000-000000000001','Peta Administrasi Indonesia 2024','Batas wilayah provinsi dan kabupaten seluruh Indonesia','layer','suhendra','public',ARRAY['administrasi','indonesia','vektor'],1240,TRUE,TRUE),
    ('20000000-0000-0000-0000-000000000002','Kawasan IKN Nusantara','Layer batas kawasan Ibu Kota Nusantara dan zona pengembangannya','layer','suhendra','org',ARRAY['ikn','nusantara','kalimantan'],874,TRUE,FALSE),
    ('20000000-0000-0000-0000-000000000003','Map Studio: Peta Energi Terbarukan','Visualisasi potensi energi surya dan angin di Indonesia','map','suhendra','public',ARRAY['energi','lingkungan'],532,FALSE,TRUE),
    ('20000000-0000-0000-0000-000000000004','Data Gempa Bumi Real-time','Feed data seismik dari BMKG','dataset','suhendra','public',ARRAY['gempa','bmkg','live'],3100,FALSE,TRUE),
    ('20000000-0000-0000-0000-000000000005','Rencana Tata Ruang Wilayah','Layer RTRW dari 10 kota besar di Indonesia','layer','admin_org','org',ARRAY['tata ruang','kota','perencanaan'],420,FALSE,FALSE),
    ('20000000-0000-0000-0000-000000000006','Jalur Pelayaran Indonesia','Rute pelayaran domestik dan internasional di perairan Indonesia','layer','suhendra','public',ARRAY['maritim','pelayaran','laut'],298,FALSE,TRUE)
) AS a(id,title,description,asset_type,owner_username,access,tags,view_count,favorited,shared)
LEFT JOIN users u ON u.username = a.owner_username
WHERE a.id::uuid NOT IN (SELECT id FROM assets);

-- Teams
INSERT INTO teams (id, name, description, owner_id, owner_name, access)
SELECT t.id::uuid, t.name, t.description, u.id, COALESCE(u.display_name,'admin_org'), t.access
FROM (VALUES
    ('30000000-0000-0000-0000-000000000001','Tim Pemetaan Nasional','Tim utama yang bertanggung jawab atas peta dasar dan referensi nasional','suhendra','org'),
    ('30000000-0000-0000-0000-000000000002','Analisis Lingkungan & Konservasi','Fokus pada data kawasan lindung, biodiversitas, dan perubahan tutupan lahan','suhendra','public'),
    ('30000000-0000-0000-0000-000000000003','Smart City & Urban Planning','Pengembangan layer dan analitik untuk perencanaan kota cerdas','suhendra','org'),
    ('30000000-0000-0000-0000-000000000004','Mitigasi Bencana & Risiko','Peta kerawanan bencana alam: banjir, gempa, longsor, tsunami','suhendra','public'),
    ('30000000-0000-0000-0000-000000000005','Infrastruktur & Konektivitas','Data jaringan jalan, jembatan, pelabuhan, dan bandar udara','suhendra','org'),
    ('30000000-0000-0000-0000-000000000006','Data Maritim & Kelautan','Batimetri, jalur pelayaran, zona ekonomi eksklusif, dan data laut','suhendra','public')
) AS t(id,name,description,owner_username,access)
LEFT JOIN users u ON u.username = t.owner_username
WHERE t.id::uuid NOT IN (SELECT id FROM teams);

-- Team members (current user joined some teams)
INSERT INTO team_members (team_id, user_id)
SELECT '30000000-0000-0000-0000-000000000001'::uuid, id FROM users WHERE username='suhendra'
ON CONFLICT DO NOTHING;
INSERT INTO team_members (team_id, user_id)
SELECT '30000000-0000-0000-0000-000000000002'::uuid, id FROM users WHERE username='suhendra'
ON CONFLICT DO NOTHING;
INSERT INTO team_members (team_id, user_id)
SELECT '30000000-0000-0000-0000-000000000006'::uuid, id FROM users WHERE username='suhendra'
ON CONFLICT DO NOTHING;

-- Activity
INSERT INTO activity_log (id, user_id, user_name, action, target, target_type)
VALUES
    ('40000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','Suhendra','uploadedLayer','Kawasan IKN Nusantara','layer'),
    ('40000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000002','Dewi Kartika','sharedMap','Map Studio: Peta Energi Terbarukan','map'),
    ('40000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000003','Andi Prasetyo','joinedTeam','Tim Pemetaan Nasional','team'),
    ('40000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000004','Rina Susanti','favoritedAsset','Peta Administrasi Indonesia 2024','layer'),
    ('40000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000001','Suhendra','updatedDataset','Data Gempa Bumi Real-time','dataset')
ON CONFLICT (id) DO NOTHING;

-- Dashboards
INSERT INTO dashboards (id, title, description, owner_name, widgets)
VALUES
    ('50000000-0000-0000-0000-000000000001','GeoHub Overview','Ringkasan aktivitas dan kinerja platform GeoHub','Suhendra',8),
    ('50000000-0000-0000-0000-000000000002','National Asset Distribution','Distribusi aset geospasial nasional','Dewi Kartika',6),
    ('50000000-0000-0000-0000-000000000003','Disaster Risk Monitoring','Pemantauan risiko bencana secara real-time','Andi Prasetyo',10),
    ('50000000-0000-0000-0000-000000000004','Mapping Team Performance','Kinerja tim pemetaan dan kontribusi anggota','Suhendra',5)
ON CONFLICT (id) DO NOTHING;

-- Notifications for current user
INSERT INTO notifications (id, user_id, message, read)
VALUES
    ('60000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','Member baru bergabung ke Tim Pemetaan Nasional',FALSE),
    ('60000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','Dataset Anda telah dipublikasikan',TRUE),
    ('60000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','Sistem: update keamanan selesai',FALSE)
ON CONFLICT (id) DO NOTHING;
