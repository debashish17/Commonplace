import { themeById, type Theme } from '@office/shared'
import { useNet } from '../net/room'

/** M10: the office theme everyone sees (set by an admin, synced by the room). */
export const useTheme = (): Theme => themeById(useNet((s) => s.theme))
/** M10: the layout preset in use, as last synced (furniture is keyed on it). */
export const useLayout = (): string => useNet((s) => s.layout)
