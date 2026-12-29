// MapLibre runs its map worker from two separate files. Copy them to public/, so the browser finds both.
import { copyFile, mkdir } from 'node:fs/promises';

const from = new URL('../node_modules/maplibre-gl/dist/', import.meta.url);
const to = new URL('../public/maplibre/', import.meta.url);
await mkdir(to, { recursive: true });
for (const name of ['maplibre-gl-worker.mjs', 'maplibre-gl-shared.mjs']) await copyFile(new URL(name, from), new URL(name, to));
