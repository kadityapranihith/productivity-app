// Supabase client initialization
// Set environment variables in .env.local — NEVER commit credentials

import { createClient } from '@supabase/supabase-js'
import { firebaseAuth } from './firebase'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
const useFirebaseJwt = import.meta.env.VITE_ENABLE_FIREBASE_SUPABASE_JWT === 'true'

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn(
    '[Supabase] Environment variables VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are not set.\n' +
    'The app is running in mock/demo mode. Set these in .env.local to connect to your Supabase project.'
  )
}

export const supabase = createClient(
  supabaseUrl ?? 'https://placeholder.supabase.co',
  supabaseAnonKey ?? 'placeholder-anon-key',
  useFirebaseJwt
    ? {
        accessToken: async () => {
          if (!firebaseAuth?.currentUser) return null
          return firebaseAuth.currentUser.getIdToken()
        },
      }
    : {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
        },
      }
)

export const isMockMode = !supabaseUrl || !supabaseAnonKey
