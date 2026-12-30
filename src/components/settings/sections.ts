import { type LucideIcon, PlugIcon, SlidersHorizontalIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import { ResourcesSection } from './resources/ResourcesSection'
import { SetupSection } from './SetupSection'

interface SettingsSection {
  /** The section's address, `/settings/<id>`. */
  id: string
  label: string
  icon: LucideIcon
  component: ComponentType
}

/** The settings' sections, in the order the sidebar lists them; the first one is what `/settings` shows. */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { id: 'setup', label: 'Setup', icon: PlugIcon, component: SetupSection },
  { id: 'resources', label: 'Resources', icon: SlidersHorizontalIcon, component: ResourcesSection },
]
