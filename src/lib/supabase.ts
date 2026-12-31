import { createClient, type SupabaseClient } from '@supabase/supabase-js';

function cleanEnvValue(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/^['"]|['"]$/g, '').trim();
}

const rawSupabaseUrl = cleanEnvValue(import.meta.env.VITE_SUPABASE_URL);
const supabaseUrl = rawSupabaseUrl.replace(/\/+$/, '');
const supabaseAnonKey =
  cleanEnvValue(import.meta.env.VITE_SUPABASE_PUBLISHABLE_OR_ANON_KEY) ||
  cleanEnvValue(import.meta.env.VITE_SUPABASE_ANON_KEY);

function isValidSupabaseUrl(url: string): boolean {
  if (!url || url.includes('YOUR_PROJECT')) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const isSupabaseConfigured = Boolean(
  isValidSupabaseUrl(supabaseUrl) &&
    supabaseAnonKey &&
    !supabaseAnonKey.includes('YOUR_SUPABASE')
);

let client: SupabaseClient | null = null;
if (isSupabaseConfigured) {
  try {
    client = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  } catch {
    client = null;
  }
}

export const supabase: SupabaseClient | null = client;
