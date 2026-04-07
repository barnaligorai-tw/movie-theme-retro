import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let cached: SupabaseClient | null | undefined

function normalizeProjectUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, '')
  if (u.endsWith('/rest/v1')) u = u.replace(/\/rest\/v1$/, '')
  return u
}

export function getSupabase(): SupabaseClient | null {
  if (cached !== undefined) return cached
  const url = normalizeProjectUrl(import.meta.env.VITE_SUPABASE_URL ?? '')
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? ''
  if (!url || !key) {
    cached = null
    return null
  }
  if (!/^https:\/\/.+\.supabase\.co$/i.test(url)) {
    console.warn(
      '[movie-theme-retro] VITE_SUPABASE_URL should look like https://YOUR_REF.supabase.co (no path after .co)'
    )
  }
  cached = createClient(url, key)
  return cached
}

export function isConfigured(): boolean {
  return getSupabase() !== null
}
