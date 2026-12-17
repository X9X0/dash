import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Site } from '@/types'

/** Sentinel for "every site" in the sidebar selector. */
export const ALL_SITES = 'all'

interface SiteState {
  sites: Site[]
  /** Site the whole UI is scoped to; ALL_SITES shows everything. */
  selectedSiteId: string
  setSites: (sites: Site[]) => void
  setSelectedSiteId: (id: string) => void
}

export const useSiteStore = create<SiteState>()(
  persist(
    (set) => ({
      sites: [],
      selectedSiteId: ALL_SITES,
      setSites: (sites) =>
        set((state) => ({
          sites,
          // A remembered site that no longer exists falls back to "all".
          selectedSiteId:
            state.selectedSiteId === ALL_SITES || sites.some((s) => s.id === state.selectedSiteId)
              ? state.selectedSiteId
              : ALL_SITES,
        })),
      setSelectedSiteId: (selectedSiteId) => set({ selectedSiteId }),
    }),
    {
      name: 'site-storage',
      partialize: (state) => ({ selectedSiteId: state.selectedSiteId }),
    }
  )
)

/**
 * Predicate for the currently selected site. Items without a siteId (machines
 * not assigned anywhere) are shown only under "all sites".
 */
export function useSiteFilter(): { selectedSiteId: string; matches: (siteId: string | null | undefined) => boolean; active: boolean } {
  const selectedSiteId = useSiteStore((s) => s.selectedSiteId)
  const active = selectedSiteId !== ALL_SITES
  return {
    selectedSiteId,
    active,
    matches: (siteId) => !active || siteId === selectedSiteId,
  }
}
