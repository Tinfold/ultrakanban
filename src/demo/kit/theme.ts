import { createContext, use } from 'react'
import type { Theme } from '../stage/tokens'

/** Set by `SceneShell`; everything of the kit inside it follows. */
export const ThemeContext = createContext<Theme>('dark')
export const useTheme = () => use(ThemeContext)
