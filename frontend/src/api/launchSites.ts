/** Drone launch points authorities confirmed on site (`/api/launch-sites/*`): anyone reads, authorities add. */
import type { LngLat } from '../data/champi';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

export interface LaunchSite {
  id: number;
  lonlat: LngLat;
  note: string | null;
  confirmed_at: string;
}

export async function fetchLaunchSites(area: string): Promise<LaunchSite[]> {
  const r = await fetch(`${API_BASE}/api/launch-sites/${area}`, { credentials: 'include' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** Throws with the status (401 signed out, 403 not an authority, 503 no database) when the server will not keep it. */
export async function confirmLaunchSite(area: string, lonlat: LngLat, note?: string): Promise<LaunchSite> {
  const r = await fetch(`${API_BASE}/api/launch-sites/${area}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lonlat, note: note ?? null }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
