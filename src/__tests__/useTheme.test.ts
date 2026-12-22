import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { THEME_STORAGE_KEY, syncThemeFromEnvironment, useTheme } from '../composables/useTheme'

function createMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear() {
      map.clear()
    },
    getItem(key: string) {
      return map.get(key) ?? null
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null
    },
    removeItem(key: string) {
      map.delete(key)
    },
    setItem(key: string, value: string) {
      map.set(key, value)
    },
  }
}

describe('useTheme', () => {
  const originalMatchMedia = window.matchMedia
  const originalStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
  let storage: Storage
  let prefersDark = false
  const listeners = new Set<(event: MediaQueryListEvent) => void>()

  function mockMatchMedia(initialDark: boolean) {
    prefersDark = initialDark
    listeners.clear()
    window.matchMedia = vi.fn((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)' ? prefersDark : false,
      media: query,
      onchange: null,
      addEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
        listeners.add(cb as (event: MediaQueryListEvent) => void)
      },
      removeEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
        listeners.delete(cb as (event: MediaQueryListEvent) => void)
      },
      addListener: (cb: (event: MediaQueryListEvent) => void) => {
        listeners.add(cb)
      },
      removeListener: (cb: (event: MediaQueryListEvent) => void) => {
        listeners.delete(cb)
      },
      dispatchEvent: () => true,
    })) as unknown as typeof window.matchMedia
  }

  beforeEach(() => {
    storage = createMemoryStorage()
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: storage,
    })
    document.documentElement.classList.remove('dark')
    document.documentElement.style.colorScheme = ''
  })

  afterEach(() => {
    window.matchMedia = originalMatchMedia
    if (originalStorageDescriptor) {
      Object.defineProperty(window, 'localStorage', originalStorageDescriptor)
    }
    document.documentElement.classList.remove('dark')
    document.documentElement.style.colorScheme = ''
  })

  it('defaults to system mode and follows OS color-scheme changes live', () => {
    mockMatchMedia(false)
    syncThemeFromEnvironment()
    const { themeMode, resolvedTheme } = useTheme()

    expect(themeMode.value).toBe('system')
    expect(resolvedTheme.value).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)

    prefersDark = true
    for (const cb of listeners) {
      cb({ matches: true } as MediaQueryListEvent)
    }

    expect(resolvedTheme.value).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.style.colorScheme).toBe('dark')
  })

  it('persists explicit dark and light selections and overrides system preference', () => {
    mockMatchMedia(false)
    syncThemeFromEnvironment()
    const { themeMode, resolvedTheme, setThemeMode } = useTheme()

    setThemeMode('dark')
    expect(themeMode.value).toBe('dark')
    expect(resolvedTheme.value).toBe('dark')
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)

    setThemeMode('light')
    expect(themeMode.value).toBe('light')
    expect(resolvedTheme.value).toBe('light')
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.style.colorScheme).toBe('light')
  })
})
