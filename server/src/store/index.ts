/**
 * Store singleton. Production code calls getStore(); tests call
 * setStore(new MemoryStore()) before importing routes.
 *
 * Default selection: SupabaseStore when SUPABASE_URL +
 * SUPABASE_SERVICE_ROLE_KEY are present, otherwise MemoryStore (with a
 * console warning so nobody mistakes the fallback for production).
 */
import { settings, supabaseConfigured } from "../config/settings";
import { MemoryStore } from "./memory";
import { SupabaseStore } from "./supabase";
import type { Store } from "./types";

let store: Store | null = null;

export function setStore(s: Store): void {
  store = s;
}

export function getStore(): Store {
  if (store) return store;
  if (process.env.STORE === "memory") {
    store = new MemoryStore();
    return store;
  }
  const s = settings();
  if (supabaseConfigured(s)) {
    store = new SupabaseStore(s.supabaseUrl as string, s.supabaseServiceRoleKey as string);
  } else {
    // eslint-disable-next-line no-console
    console.warn(
      "[applyra] Supabase env vars missing — using in-memory store. " +
        "Data will not persist. Set SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY for production.",
    );
    store = new MemoryStore();
  }
  return store;
}
