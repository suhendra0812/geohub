// Mock data for GeoHub portal UI
import { UserProfile, PortalAsset, PortalTeam, OrgMember, ActivityItem, AppDefinition } from '../types/portal';

export const CURRENT_USER: UserProfile = {
  id: 'u001',
  name: 'Suhendra',
  username: 'suhendra',
  email: 'suhendra@geohub.id',
  accessLevel: 'admin',
  organization: 'GeoHub Indonesia',
  joinedAt: '2024-01-15',
  lastLogin: new Date().toISOString()
};

export const MOCK_ASSETS: PortalAsset[] = [
  { id: 'a001', title: 'Peta Administrasi Indonesia 2024', description: 'Batas wilayah provinsi dan kabupaten seluruh Indonesia', type: 'layer', owner: 'suhendra', created: '2024-03-10', modified: '2024-08-20', access: 'public', tags: ['administrasi', 'indonesia', 'vektor'], viewCount: 1240, favorited: true, shared: true },
  { id: 'a002', title: 'Kawasan IKN Nusantara', description: 'Layer batas kawasan Ibu Kota Nusantara dan zona pengembangannya', type: 'layer', owner: 'suhendra', created: '2024-04-01', modified: '2024-08-15', access: 'org', tags: ['ikn', 'nusantara', 'kalimantan'], viewCount: 874, favorited: true, shared: false },
  { id: 'a003', title: 'Map Studio: Peta Energi Terbarukan', description: 'Visualisasi potensi energi surya dan angin di Indonesia', type: 'map', owner: 'suhendra', created: '2024-05-22', modified: '2024-08-10', access: 'public', tags: ['energi', 'lingkungan'], viewCount: 532, favorited: false, shared: true },
  { id: 'a004', title: 'Data Gempa Bumi Real-time', description: 'Feed data seismik dari BMKG — diperbarui setiap 5 menit', type: 'dataset', owner: 'suhendra', created: '2024-02-18', modified: '2024-08-28', access: 'public', tags: ['gempa', 'bmkg', 'live'], viewCount: 3100, favorited: false, shared: true },
  { id: 'a005', title: 'Rencana Tata Ruang Wilayah', description: 'Layer RTRW dari 10 kota besar di Indonesia', type: 'layer', owner: 'admin_org', created: '2024-01-30', modified: '2024-07-05', access: 'org', tags: ['tata ruang', 'kota', 'perencanaan'], viewCount: 420, favorited: false, shared: false },
  { id: 'a006', title: 'Jalur Pelayaran Indonesia', description: 'Rute pelayaran domestik dan internasional di perairan Indonesia', type: 'layer', owner: 'suhendra', created: '2024-06-12', modified: '2024-08-01', access: 'public', tags: ['maritim', 'pelayaran', 'laut'], viewCount: 298, favorited: false, shared: true },
];

export const MOCK_TEAMS: PortalTeam[] = [
  { id: 't001', name: 'Tim Pemetaan Nasional', description: 'Tim utama yang bertanggung jawab atas peta dasar dan referensi nasional', memberCount: 12, assetCount: 87, access: 'org', owner: 'suhendra', created: '2024-01-10', tags: ['pemetaan', 'nasional'], joined: true },
  { id: 't002', name: 'Analisis Lingkungan & Konservasi', description: 'Fokus pada data kawasan lindung, biodiversitas, dan perubahan tutupan lahan', memberCount: 8, assetCount: 43, access: 'public', owner: 'admin_org', created: '2024-02-20', tags: ['lingkungan', 'konservasi'], joined: true },
  { id: 't003', name: 'Smart City & Urban Planning', description: 'Pengembangan layer dan analitik untuk perencanaan kota cerdas', memberCount: 15, assetCount: 62, access: 'org', owner: 'urbanplanner', created: '2024-03-05', tags: ['kota', 'smart city'], joined: false },
  { id: 't004', name: 'Mitigasi Bencana & Risiko', description: 'Peta kerawanan bencana alam: banjir, gempa, longsor, tsunami', memberCount: 10, assetCount: 55, access: 'public', owner: 'bnpb_data', created: '2024-03-15', tags: ['bencana', 'kerawanan'], joined: false },
  { id: 't005', name: 'Infrastruktur & Konektivitas', description: 'Data jaringan jalan, jembatan, pelabuhan, dan bandar udara', memberCount: 9, assetCount: 34, access: 'org', owner: 'infra_team', created: '2024-04-08', tags: ['infrastruktur', 'transportasi'], joined: false },
  { id: 't006', name: 'Data Maritim & Kelautan', description: 'Batimetri, jalur pelayaran, zona ekonomi eksklusif, dan data laut', memberCount: 6, assetCount: 28, access: 'public', owner: 'suhendra', created: '2024-05-01', tags: ['maritim', 'laut'], joined: true },
];

export const MOCK_MEMBERS: OrgMember[] = [
  { id: 'm001', name: 'Suhendra', username: 'suhendra', email: 'suhendra@geohub.id', accessLevel: 'admin', status: 'active', lastLogin: '2024-08-28T07:30:00Z', joinedAt: '2024-01-15' },
  { id: 'm002', name: 'Dewi Kartika', username: 'dewi.kartika', email: 'dewi@geohub.id', accessLevel: 'publisher', status: 'active', lastLogin: '2024-08-27T15:20:00Z', joinedAt: '2024-02-01' },
  { id: 'm003', name: 'Andi Prasetyo', username: 'andi.p', email: 'andi@geohub.id', accessLevel: 'publisher', status: 'active', lastLogin: '2024-08-26T09:10:00Z', joinedAt: '2024-02-10' },
  { id: 'm004', name: 'Rina Susanti', username: 'rina.s', email: 'rina@geohub.id', accessLevel: 'member', status: 'active', lastLogin: '2024-08-25T11:45:00Z', joinedAt: '2024-03-01' },
  { id: 'm005', name: 'Budi Santoso', username: 'budi.s', email: 'budi@geohub.id', accessLevel: 'member', status: 'active', lastLogin: '2024-08-20T08:00:00Z', joinedAt: '2024-03-15' },
  { id: 'm006', name: 'Lena Wulandari', username: 'lena.w', email: 'lena@geohub.id', accessLevel: 'viewer', status: 'invited', lastLogin: '—', joinedAt: '2024-08-27' },
];

export const MOCK_ACTIVITY: ActivityItem[] = [
  { id: 'act001', user: 'Suhendra', action: 'uploadedLayer', target: 'Kawasan IKN Nusantara', targetType: 'layer', timestamp: '2024-08-28T07:25:00Z' },
  { id: 'act002', user: 'Dewi Kartika', action: 'sharedMap', target: 'Map Studio: Peta Energi Terbarukan', targetType: 'map', timestamp: '2024-08-27T16:10:00Z' },
  { id: 'act003', user: 'Andi Prasetyo', action: 'joinedTeam', target: 'Tim Pemetaan Nasional', targetType: 'team', timestamp: '2024-08-27T10:05:00Z' },
  { id: 'act004', user: 'Rina Susanti', action: 'favoritedAsset', target: 'Peta Administrasi Indonesia 2024', targetType: 'layer', timestamp: '2024-08-26T14:30:00Z' },
  { id: 'act005', user: 'Suhendra', action: 'updatedDataset', target: 'Data Gempa Bumi Real-time', targetType: 'dataset', timestamp: '2024-08-26T09:00:00Z' },
];

export const PORTAL_APPS: AppDefinition[] = [
  { id: 'map-studio', name: 'Map Studio', description: 'Buat dan analisis peta interaktif dengan layer GIS', icon: '🗺️', route: '/apps/map-studio', color: '#0284c7', category: 'mapping', available: true },
  { id: 'insight-board', name: 'Insight Board', description: 'Visualisasi data geospasial dalam bentuk dashboard', icon: '📊', route: '/apps/insight-board', color: '#7c3aed', category: 'analytics', available: true },
];
