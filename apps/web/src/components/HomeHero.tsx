import type { ReactNode } from 'react'

/**
 * The home-page jumbotron. Shared by the home page and the branding
 * preview in organization settings, so the preview matches what members see.
 */
export function HomeHero({
  eyebrow,
  title,
  subtitle,
  imageUrl,
  actions,
  as: Heading = 'h1'
}: {
  eyebrow?: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  imageUrl?: string | null
  actions?: ReactNode
  as?: 'h1' | 'h2'
}) {
  return (
    <section
      className={`home-hero${imageUrl ? ' has-image' : ''}`}
      style={imageUrl ? { backgroundImage: `url("${imageUrl}")` } : undefined}
    >
      <div className="home-hero-text">
        {eyebrow && <div className="home-eyebrow">{eyebrow}</div>}
        <Heading className="home-title">{title}</Heading>
        {subtitle && <p className="home-sub">{subtitle}</p>}
      </div>
      {actions && <div className="home-hero-actions">{actions}</div>}
    </section>
  )
}
