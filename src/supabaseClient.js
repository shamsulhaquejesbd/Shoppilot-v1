/**
 * Supabase Client Configuration & Connection Manager
 * shoPPilot Inventory Management System
 */
import { createClient } from '@supabase/supabase-js';

// Target project configuration
const TARGET_PROJECT_ID = 'tkrttsmspgvcryfjejej';
const TARGET_URL = 'https://tkrttsmspgvcryfjejej.supabase.co';
const TARGET_KEY = 'sb_publishable_vW3njY0ETCekPpP2yKsAlw_2DnJV3pC';

// Read process or Vite environment variables
const envUrl = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_SUPABASE_URL) || (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_URL);
const envProjId = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_SUPABASE_PROJECT_ID) || (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_PROJECT_ID);
const envKey = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_SUPABASE_ANON_KEY) || (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_ANON_KEY);

const isPlaceholderOrOldUrl = (v) => !v || !String(v).trim() || /your-project-id|xyzcompany|mthixwvweauvufcijeyt/i.test(String(v));
const isPlaceholderOrOldKey = (v) => !v || !String(v).trim() || /your-anon-key|CuchA2ycs_qef43r066CjA_nxq4aK0o/i.test(String(v));

// Bypass placeholder or previous project env values if still present
const cleanEnvUrl = !isPlaceholderOrOldUrl(envUrl) ? String(envUrl).trim() : null;
const cleanEnvProjId = !isPlaceholderOrOldUrl(envProjId) ? String(envProjId).trim() : null;
const cleanEnvKey = !isPlaceholderOrOldKey(envKey) ? String(envKey).trim() : null;

const derivedUrl = cleanEnvProjId ? `https://${cleanEnvProjId.replace(/^https?:\/\//i, '').split('.')[0]}.supabase.co` : null;
const DEFAULT_URL = cleanEnvUrl || derivedUrl || TARGET_URL;
const DEFAULT_KEY = cleanEnvKey || TARGET_KEY;

export function getSupabaseCredentials() {
  let localUrl = typeof localStorage !== 'undefined' ? localStorage.getItem('SP_SUPABASE_URL') : null;
  let localKey = typeof localStorage !== 'undefined' ? localStorage.getItem('SP_SUPABASE_ANON_KEY') : null;

  // Clear stale or placeholder cached project values
  if ((localUrl && isPlaceholderOrOldUrl(localUrl)) || (localKey && isPlaceholderOrOldKey(localKey))) {
    try {
      localStorage.removeItem('SP_SUPABASE_URL');
      localStorage.removeItem('SP_SUPABASE_ANON_KEY');
    } catch (_) {}
    localUrl = null;
    localKey = null;
  }

  const url = localUrl || DEFAULT_URL;
  const key = localKey || DEFAULT_KEY;
  const match = (url || '').match(/^https?:\/\/([^.]+)\.supabase\.co/i);
  const projectId = match ? match[1] : (url || '').replace(/^https?:\/\//i, '').split('.')[0];
  const isConfigured = Boolean(url && key && !isPlaceholderOrOldUrl(url) && !isPlaceholderOrOldKey(key));
  return { url: url || DEFAULT_URL, key: key || DEFAULT_KEY, projectId, isConfigured };
}

export function saveSupabaseCredentials(url, key, shouldReload = false) {
  const cleanUrl = (url || '').trim();
  const cleanKey = (key || '').trim();
  if (cleanUrl) localStorage.setItem('SP_SUPABASE_URL', cleanUrl);
  if (cleanKey) localStorage.setItem('SP_SUPABASE_ANON_KEY', cleanKey);
  reinitializeSupabase(cleanUrl, cleanKey);
  if (shouldReload) {
    window.location.reload();
  }
}

let supabaseInstance = null;

export function reinitializeSupabase(url, key) {
  const creds = getSupabaseCredentials();
  const targetUrl = (url || creds.url || '').trim();
  const targetKey = (key || creds.key || '').trim();
  try {
    supabaseInstance = createClient(targetUrl, targetKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true
      }
    });
  } catch (e) {
    console.warn("Could not reinitialize Supabase client:", e.message);
  }
  return supabaseInstance;
}

if (typeof window !== 'undefined') {
  window.reinitializeSupabase = reinitializeSupabase;
}

export function getSupabase() {
  if (!supabaseInstance) {
    const { url, key } = getSupabaseCredentials();
    try {
      supabaseInstance = createClient(url, key, {
        auth: {
          persistSession: true,
          autoRefreshToken: true
        }
      });
    } catch (e) {
      console.warn("Could not initialize Supabase client:", e.message);
    }
  }
  return supabaseInstance;
}

export const supabase = getSupabase();
