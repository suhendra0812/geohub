export { getToken, isTokenExpired, withToken, ApiError } from './api/http';

export type { LoginPayload, SessionInfo, ApiKeyInfo } from './api/auth';
export {
  login,
  logout,
  fetchMe,
  restoreSession,
  cachedProfile,
  listSessions,
  revokeSession,
  listApiKeys,
  createApiKey,
  revokeApiKey,
  changePassword,
} from './api/auth';

export type { AssetCreatePayload, AssetQuery, EffectiveAccess } from './api/assets';
export {
  fetchAssets,
  searchAssets,
  createAsset,
  fetchAsset,
  updateAsset,
  deleteAsset,
  setFavorite,
  fetchFeatures,
  replaceFeatures,
  tileUrl,
  listShares,
  putShare,
  deleteShare,
  listPolicies,
  createPolicy,
  deletePolicy,
  effectiveAccess,
  uploadAssetFile,
  downloadUrl,
} from './api/assets';

export type { TeamMember } from './api/teams';
export { fetchTeams, toggleTeam, createTeam, fetchTeam, setTeamMember, removeTeamMember, deleteTeam } from './api/teams';

export type { Org, AuditEntry } from './api/organization';
export { fetchOrganization, fetchMembers, createMember, updateMember, fetchPrivilegeCatalog, fetchAudit } from './api/organization';

export { fetchActivity, fetchDashboards, fetchNotifications, markNotificationsRead } from './api/activity';
export type { Dashboard, NotificationsPayload, NotificationItem } from './api/activity';

export { PORTAL_APPS } from './api/apps';
