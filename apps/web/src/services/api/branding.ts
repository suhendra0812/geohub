import { ApiError, BASE, raw, request, send } from './http'

/** Organization branding as the API returns it. Empty strings mean "use the default". */
export interface Branding {
  org_id: string | null
  app_name: string
  hero_title: string
  hero_subtitle: string
  /** False when the logo already contains the name. */
  show_app_name: boolean
  /** One of lib/accents.ts. */
  accent: string
  logo_url: string | null
  hero_image_url: string | null
  favicon_url: string | null
  /** Name of a deployment that is not production ("DEV", "STAGING"). */
  environment: string | null
  api_version: string
}

export type BrandingImage = 'logo' | 'hero' | 'favicon'

/** Largest accepted file per image, matching the API. */
export const BRANDING_IMAGE_MAX: Record<BrandingImage, number> = {
  logo: 512 * 1024,
  hero: 1536 * 1024,
  favicon: 128 * 1024
}
/** File-picker filter per slot. The API checks the bytes; this only narrows the picker. */
export const BRANDING_IMAGE_TYPES: Record<BrandingImage, string> = {
  logo: 'image/png,image/jpeg,image/webp,image/svg+xml',
  hero: 'image/png,image/jpeg,image/webp',
  favicon: 'image/png,image/svg+xml,image/x-icon,.ico'
}

export const EMPTY_BRANDING: Branding = {
  org_id: null,
  app_name: '',
  hero_title: '',
  hero_subtitle: '',
  show_app_name: true,
  accent: '',
  logo_url: null,
  hero_image_url: null,
  favicon_url: null,
  environment: null,
  api_version: ''
}

export function fetchBranding(): Promise<Branding> {
  return request<Branding>('/api/branding')
}

export function saveBrandingText(
  b: Pick<Branding, 'app_name' | 'hero_title' | 'hero_subtitle' | 'show_app_name' | 'accent'>
): Promise<Branding> {
  return send<Branding>('PUT', '/api/organization/branding', b)
}

export async function uploadBrandingImage(slot: BrandingImage, file: File): Promise<Branding> {
  const res = await raw(`/api/organization/branding/${slot}`, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': file.type || 'application/octet-stream' }
  })
  if (!res.ok) {
    let message = `API ${res.status}`
    try {
      const body = await res.json()
      message = body?.error?.message ?? message
    } catch {
      /* non-JSON error */
    }
    throw new ApiError(res.status, 'error', message)
  }
  return res.json()
}

export function removeBrandingImage(slot: BrandingImage): Promise<Branding> {
  return send<Branding>('DELETE', `/api/organization/branding/${slot}`)
}

/** Absolute URL for an image path returned by the API. */
export function brandingAsset(path: string | null): string | null {
  return path ? `${BASE}${path}` : null
}
