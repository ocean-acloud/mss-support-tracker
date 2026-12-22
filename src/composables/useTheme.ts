import { computed, ref, watch } from 'vue'

export type ThemeMode = 'light' | 'dark' | 'system'
export const THEME_STORAGE_KEY = 'mss-support-theme'

function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system'
}

function readStoredTheme(): ThemeMode {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'system'
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    return isThemeMode(raw) ? raw : 'system'
  } catch {
    return 'system'
  }
}

function detectSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch {
    return false
  }
}

const themeMode = ref<ThemeMode>(readStoredTheme())
const systemPrefersDark = ref<boolean>(detectSystemPrefersDark())
let mediaQuery: MediaQueryList | null = null
let hasBoundListener = false

function handleSystemChange(event: MediaQueryListEvent) {
  systemPrefersDark.value = event.matches
  applyThemeToDom(resolvedTheme.value)
}

function bindSystemListener() {
  if (hasBoundListener || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return
  }
  try {
    mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
    systemPrefersDark.value = mediaQuery.matches
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleSystemChange)
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleSystemChange)
    }
    hasBoundListener = true
  } catch {
    // Ignore environments without matchMedia listener support
  }
}

const resolvedTheme = computed<'light' | 'dark'>(() => {
  if (themeMode.value === 'system') {
    return systemPrefersDark.value ? 'dark' : 'light'
  }
  return themeMode.value
})

function applyThemeToDom(resolved: 'light' | 'dark') {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.classList.toggle('dark', resolved === 'dark')
  root.style.colorScheme = resolved
}

export function setThemeMode(mode: ThemeMode) {
  themeMode.value = mode
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode)
    }
  } catch {
    // Ignore storage quota/privacy mode errors
  }
  applyThemeToDom(resolvedTheme.value)
}

/**
 * Re-reads localStorage and matchMedia state (used in unit tests).
 */
export function syncThemeFromEnvironment() {
  if (mediaQuery) {
    if (typeof mediaQuery.removeEventListener === 'function') {
      mediaQuery.removeEventListener('change', handleSystemChange)
    } else if (typeof mediaQuery.removeListener === 'function') {
      mediaQuery.removeListener(handleSystemChange)
    }
    mediaQuery = null
  }
  hasBoundListener = false
  themeMode.value = readStoredTheme()
  systemPrefersDark.value = detectSystemPrefersDark()
  bindSystemListener()
  applyThemeToDom(resolvedTheme.value)
}

watch(resolvedTheme, (next) => applyThemeToDom(next), { immediate: true })

export function useTheme() {
  bindSystemListener()
  applyThemeToDom(resolvedTheme.value)
  return {
    themeMode,
    resolvedTheme,
    setThemeMode,
  }
}
