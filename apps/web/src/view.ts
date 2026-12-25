/** Special views of the page, read once from its address. */
const query = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)

/** `?view=picture` is the stage for the front pages' pictures (scripts/pictures.mjs). Development only. */
export const PICTURE = import.meta.env.DEV && query.get('view') === 'picture'

/** `?view=overview` frames the whole floor with no avatar (used for review screenshots). */
export const OVERVIEW = PICTURE || query.get('view') === 'overview'

/**
 * `?trial` shows the M2 character trial instead of the normal office (docs/rethink/CHARACTER_TRIAL.md).
 * Development only: neither its code nor its files are part of a build.
 */
export const TRIAL = import.meta.env.DEV && query.has('trial')
