import { get, send } from './http';

export interface SsoSettings {
  /** Where the provider in force comes from: saved here, the server's environment, or nowhere. */
  source: 'database' | 'environment' | 'none';
  enabled: boolean;
  issuer: string;
  client_id: string;
  has_secret: boolean;
  scopes: string;
  label: string;
  provision_org: string | null;
  link_by_email: boolean;
  updated_at?: string;
  /** What to register at the provider; null while GEOHUB_PUBLIC_URL is not set. */
  redirect_uri: string | null;
  environment: 'development' | 'production';
  secrets_available: boolean;
}

export interface SsoInput {
  enabled: boolean;
  issuer: string;
  client_id: string;
  /** Empty keeps the stored secret. */
  client_secret: string;
  scopes: string;
  label: string;
  provision_org: string;
  link_by_email: boolean;
}

export interface SsoTestResult {
  ok: boolean;
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  keys: number;
}

export const getSso = () => get<SsoSettings>('/api/organization/sso');
export const saveSso = (b: SsoInput) => send<SsoSettings>('PUT', '/api/organization/sso', b);
export const removeSso = () => send<SsoSettings>('DELETE', '/api/organization/sso');
export const testSso = (issuer: string) => send<SsoTestResult>('POST', '/api/organization/sso/test', { issuer });
