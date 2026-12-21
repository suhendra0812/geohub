export { getToken, isTokenExpired, withToken, ApiError } from './api/http'

export type {
  LoginPayload,
  MfaChallenge,
  MfaStatus,
  Providers,
  SessionInfo,
  ApiKeyInfo
} from './api/auth'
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
  needsMfa,
  verifyMfa,
  fetchProviders,
  getMfa,
  setupMfa,
  enableMfa,
  disableMfa
} from './api/auth'

export type {
  AssetCreatePayload,
  AssetQuery,
  EffectiveAccess,
  ContentFolder,
  DatasetSchema,
  SchemaField,
  SchemaFieldStats,
  FieldDataType,
  FieldDomain
} from './api/assets'
export {
  fetchSchema,
  saveSchema,
  fetchFolders,
  createFolder,
  renameFolder,
  deleteFolder,
  moveAssets,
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
  downloadUrl
} from './api/assets'

export type { TeamMember } from './api/teams'
export {
  fetchTeams,
  toggleTeam,
  createTeam,
  fetchTeam,
  setTeamMember,
  removeTeamMember,
  deleteTeam
} from './api/teams'

export type { Org, AuditEntry } from './api/organization'
export {
  fetchOrganization,
  fetchMembers,
  createMember,
  updateMember,
  fetchPrivilegeCatalog,
  fetchAudit
} from './api/organization'

export { fetchActivity, fetchNotifications, markNotificationsRead } from './api/activity'
export type { NotificationsPayload, NotificationItem } from './api/activity'

export { PORTAL_APPS } from './api/apps'

export type { FeatureVersion, FeatureHistory, SyncConflict } from './api/history'
export {
  fetchFeatureHistory,
  fetchFeaturesAsOf,
  restoreFeature,
  diffVersions,
  listConflicts,
  applyConflict,
  dismissConflict
} from './api/history'

export type { AssetRelation, RelatedResult } from './api/relations'
export {
  listRelations,
  createRelation,
  deleteRelation,
  relationCounts,
  fetchRelated,
  isTable,
  putShareWithRelated,
  deleteShareWithRelated,
  setAccessWithRelated,
  deleteAssetWithRelated
} from './api/relations'

export type {
  DsConfigField,
  DataSourceKind,
  DsResource,
  DsField,
  DsInfo,
  DsPreview,
  ImportSchedule,
  ImportConfig,
  ImportRun,
  ImportRuns
} from './api/datasources'
export {
  SCHEDULES,
  listDataSourceKinds,
  createDataSource,
  updateDataSourceSettings,
  putDataSourceSecrets,
  testDataSource,
  listDsResources,
  describeDsResource,
  previewDsResource,
  importDsResource,
  refreshImport,
  listImportRuns,
  updateImport,
  detachImport,
  importConfig,
  isImported
} from './api/datasources'

export type { SsoSettings, SsoInput, SsoTestResult } from './api/sso'
export { getSso, saveSso, removeSso, testSso } from './api/sso'
