// Breakpoints shared with CSS. Media queries can't read custom properties,
// so these numbers are mirrored in src/styles/tokens.css — keep them in sync.
export const BP = { phone: 480, mobile: 768, tablet: 1024, wide: 1280 } as const

/** Mobile shell: narrow portrait screens, or any window too short for the side panels. */
export const MOBILE_QUERY = `(max-width: ${BP.mobile}px), (max-height: 620px)`
/** Wide desktop, where Map Studio shows the map credits in full. */
export const WIDE_QUERY = `(min-width: ${BP.wide}px) and (min-height: 640px)`
