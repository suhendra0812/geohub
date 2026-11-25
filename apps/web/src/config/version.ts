import pkg from '../../package.json';

const envVersion = import.meta.env.VITE_APP_VERSION as string | undefined;

/** Frontend application version — resolved from package.json, overridable via VITE_APP_VERSION. */
export const APP_VERSION: string = envVersion && envVersion.length > 0 ? envVersion : pkg.version;
