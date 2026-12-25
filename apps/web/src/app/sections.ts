import type { Role } from '@office/shared'
import type { Section } from './store'

/** The rail in groups (M11): home, the records, your day and what the office knows, the office itself. */
const GROUPS: Section[][] = [['home'], ['clients', 'meetings', 'approvals'], ['myday', 'brain'], ['admin']]

/**
 * The sections a role has. A guest has Home: rooms, calls and chat. Records, notes and the brain are
 * the team's, and a page that only says so helps nobody. Admins run the office (Q44). Without
 * sign-in (development) there is no role, and everything shows.
 */
export function sectionsFor(role: Role | undefined): Section[][] {
  if (role === 'guest') return [['home']]
  return role === 'member' ? GROUPS.filter((g) => !g.includes('admin')) : GROUPS
}

/** What shows when `asked` is opened: Home for a section that is not (or no longer) yours. */
export const openSection = (asked: Section, role: Role | undefined): Section => (sectionsFor(role).flat().includes(asked) ? asked : 'home')
