import { useSyncExternalStore } from 'react'

/** Preferences that belong to this device, not to the account. */
export type DeviceSettings = {
  view: 'grid' | 'list'
  /** Read text from new documents on this device, for search and suggestions. */
  autoRead: boolean
  /** Use a model running on this computer to phrase answers. Off by default. */
  localModel: boolean
  localModelName: string
}

const KEY = 'docnest-device'
const DEFAULTS: DeviceSettings = { view: 'grid', autoRead: true, localModel: false, localModelName: '' }

function read(): DeviceSettings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<DeviceSettings>) }
  } catch {
    return DEFAULTS
  }
}

let current = read()
const listeners = new Set<() => void>()

export const getDeviceSettings = () => current

export function setDeviceSettings(patch: Partial<DeviceSettings>) {
  current = { ...current, ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(current))
  } catch {
    /* Private browsing: the choice lasts until the tab closes. */
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useDeviceSettings = () => useSyncExternalStore(subscribe, getDeviceSettings)
