import { createContext, useContext, type ReactNode } from 'react'

export const SharedFileMenuContext = createContext<ReactNode>(null)
export function SharedFileMenu() { return useContext(SharedFileMenuContext) }

export const SharedBoardNameContext = createContext('')
