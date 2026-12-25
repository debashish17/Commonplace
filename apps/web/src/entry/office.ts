import { lazy } from 'react'

/** The office is nearly all of the code (3D engine, calls, every page), so it is a script of its own. */
const load = () => import('../Office')
export const Office = lazy(load)

/** Fetch it, and with it the furniture, when somebody is about to come in; the front page alone never needs it. */
export const prepareOffice = (): void => { load().catch(() => {}) } // said by OfficeFailed once the office is needed
