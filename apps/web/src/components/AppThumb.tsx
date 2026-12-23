// Small drawings for the app gallery, in theme colours. Decorative: the card has the name.
import type { ReactNode } from 'react'

export type ThumbKind = 'map' | 'builder' | 'field' | 'dashboard' | 'editor'

/** What an App Builder app mostly is, judged by its widgets. */
export function appThumbKind(config?: Record<string, unknown>): ThumbKind {
  const widgets = Object.values((config?.widgets ?? {}) as Record<string, { type?: string }>)
  const has = (...types: string[]) => widgets.some((w) => types.includes(w?.type ?? ''))
  if (has('editor')) return 'editor'
  if (has('chart', 'kpi', 'gauge')) return 'dashboard'
  return has('map') ? 'map' : 'dashboard'
}

const Pin = ({ x, y, tone }: { x: number; y: number; tone: string }) => (
  <>
    <circle cx={x} cy={y} r="13" className={`${tone} halo`} />
    <circle cx={x} cy={y} r="5.5" className={tone} stroke="#fff" strokeWidth="2" />
  </>
)
const Card = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => (
  <rect x={x} y={y} width={w} height={h} rx="7" className="card" />
)
const Bars = ({ x, y }: { x: number; y: number }) => (
  <>
    {[14, 26, 19, 34, 24].map((h, i) => (
      <rect
        key={i}
        x={x + i * 13}
        y={y - h}
        width="8"
        height={h}
        rx="2"
        className={i === 2 ? 'warn' : i % 2 ? 'acc' : 'info'}
      />
    ))}
  </>
)

const ART: Record<ThumbKind, ReactNode> = {
  map: (
    <>
      <path d="M0 30H320M0 74H320M70 0V104M170 0V104M250 0V104" className="road" />
      <path d="M200 104C230 74 280 84 320 40" className="water" />
      <path d="M118 66C150 78 170 96 210 104" className="route" />
      <Pin x={118} y={56} tone="acc" />
      <Pin x={206} y={62} tone="info" />
      <Pin x={272} y={30} tone="warn" />
    </>
  ),
  builder: (
    <>
      <Card x={16} y={34} w={56} h={56} />
      <path d="M26 46h30M26 58h36M26 70h24" className="line" />
      <Card x={84} y={16} w={152} h={74} />
      <rect x="94" y="30" width="46" height="42" rx="4" className="sel" />
      <Bars x={154} y={76} />
      <Card x={248} y={34} w={56} h={56} />
      <path d="M258 46h30M258 58h36M258 70h18" className="line" />
    </>
  ),
  field: (
    <>
      <path d="M0 34H320M0 82H320M60 0V104M150 0V104M230 0V104" className="road" />
      <path d="M50 104C120 40 170 90 320 20" className="route solid" />
      <Pin x={96} y={52} tone="acc" />
      <Pin x={180} y={62} tone="danger" />
      <rect x="238" y="10" width="54" height="104" rx="9" className="card" />
      <path d="M250 26h30" className="line" />
      <rect x="248" y="68" width="34" height="12" rx="6" className="acc" />
      <Pin x={265} y={48} tone="warn" />
    </>
  ),
  dashboard: (
    <>
      <Card x={16} y={24} w={66} h={62} />
      <path d="M26 38h24M26 74h40" className="line" />
      <rect x="26" y="48" width="30" height="13" rx="3" className="ink" />
      <Card x={94} y={24} w={104} h={62} />
      <Bars x={112} y={78} />
      <Card x={210} y={24} w={94} h={62} />
      <circle cx="238" cy="55" r="15" className="ring" />
      <circle cx="238" cy="55" r="15" className="ring part" pathLength="100" />
      <path d="M266 44h26M266 56h20M266 68h26" className="line" />
    </>
  ),
  editor: (
    <>
      <Card x={16} y={18} w={150} h={74} />
      <rect x="24" y="26" width="134" height="12" rx="4" className="soft" />
      <path
        d="M28 50h34M76 50h30M122 50h28M28 64h26M76 64h36M122 64h20M28 78h34M76 78h24M122 78h28"
        className="line"
      />
      <Card x={180} y={18} w={124} h={74} />
      <path d="M190 32h28" className="line" />
      <rect x="190" y="42" width="104" height="14" rx="4" className="field" />
      <rect x="190" y="66" width="104" height="14" rx="4" className="field on" />
    </>
  )
}

export function AppThumb({ kind }: { kind: ThumbKind }) {
  return (
    <svg
      className={`app-thumb app-thumb--${kind}`}
      viewBox="0 0 320 104"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      {ART[kind]}
    </svg>
  )
}
