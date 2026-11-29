/** Drone photo lodging segmentation (`/api/drone/*`): EffiRLD on the server, one photo per request. */
const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

export type LodgingClass = 'background' | 'rice' | 'road' | 'arable' | 'lodging';

export interface LodgingResult {
  width: number;
  height: number;
  gsd_m: number | null;
  location_source: 'geotiff' | 'exif' | 'none';
  centre: [number, number] | null;
  footprint: [number, number][] | null;
  share: Record<LodgingClass, number>;
  area_ha: Record<LodgingClass, number> | null;
  lodging_of_rice: number | null;
  photo: string;
  overlay: string;
  model: string;
  sample?: { name: string; license: string };
}

async function json(resp: Response): Promise<LodgingResult> {
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

export const analysePhoto = (file: File) =>
  fetch(`${API_BASE}/api/drone/lodging`, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  }).then(json);

export const analyseSample = () => fetch(`${API_BASE}/api/drone/lodging/sample`).then(json);
