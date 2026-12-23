import pkg from '../../package.json'

const envVersion = import.meta.env.VITE_APP_VERSION as string | undefined

/** Frontend application version — resolved from package.json, overridable via VITE_APP_VERSION. */
export const APP_VERSION: string = envVersion && envVersion.length > 0 ? envVersion : pkg.version

/** The version to show: in development also how far it is past that release (`0.14.0+5.g1a1e4e9`). */
export const BUILD_VERSION: string = APP_VERSION + __BUILD_MARK__
