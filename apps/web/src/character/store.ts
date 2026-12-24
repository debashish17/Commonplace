import { create } from 'zustand'

/** The character creator (M9): open from the account menu. */
export const useCreator = create<{ open: boolean }>(() => ({ open: false }))
export const openCreator = () => useCreator.setState({ open: true })
export const closeCreator = () => useCreator.setState({ open: false })
