import {
  Bell,
  Bot,
  Car,
  ContactRound,
  FileText,
  FolderOpen,
  GraduationCap,
  HardDrive,
  HeartPulse,
  History,
  Info,
  Layers,
  LayoutDashboard,
  Link2,
  ScanText,
  Settings,
  Shapes,
  ShieldCheck,
  Trash2,
  Wallet,
  type LucideIcon,
} from 'lucide-react'

import type { NavItem } from '@/lib/constants'

export const NAV_ICONS: Record<NavItem['icon'], LucideIcon> = {
  dashboard: LayoutDashboard,
  documents: FolderOpen,
  categories: Layers,
  reminders: Bell,
  shared: Link2,
  activity: History,
  trash: Trash2,
  settings: Settings,
}

export type CategoryIconName =
  | 'identity'
  | 'vehicle'
  | 'education'
  | 'finance'
  | 'medical'
  | 'insurance'
  | 'personal'
  | 'other'

export const CATEGORY_ICONS: Record<CategoryIconName, LucideIcon> = {
  identity: ContactRound,
  vehicle: Car,
  education: GraduationCap,
  finance: Wallet,
  medical: HeartPulse,
  insurance: ShieldCheck,
  personal: FileText,
  other: Shapes,
}

/** Shared icon for an empty document vault. */
export const VaultEmptyIcon = FolderOpen

/** Shared icon for the "nothing needs attention" state. */
export const ExpiryEmptyIcon = Bell

/** Shared icons for the settings sections. */
export const SettingsSectionIcons = {
  account: ContactRound,
  security: ShieldCheck,
  notifications: Bell,
  appearance: Shapes,
  reading: ScanText,
  assistant: Bot,
  data: HardDrive,
  about: Info,
} as const
