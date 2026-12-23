import { useState } from 'react'
import { useBranding } from '../branding'
import { BUILD_VERSION } from '../config/version'
import { tx } from '../i18n'

/** Bottom of the home page: the product name and the version of this web build; tapped, also the API's. */
export function HomeFooter() {
  const { appName, branding } = useBranding()
  const [both, setBoth] = useState(false)
  return (
    <footer className="home-footer">
      <span>{appName}</span>
      <button
        type="button"
        className="home-footer-version"
        title={tx('Versi web dan API', 'Web and API version')}
        aria-expanded={both}
        onClick={() => setBoth((v) => !v)}
      >
        {both
          ? `Web v${BUILD_VERSION} · API ${branding.api_version ? `v${branding.api_version}` : '—'}`
          : `v${BUILD_VERSION}`}
      </button>
    </footer>
  )
}
