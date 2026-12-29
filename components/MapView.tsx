'use client';

import type { Feature as GeoFeature } from 'geojson';
import * as maplibregl from 'maplibre-gl';
import { type RefObject, useEffect, useRef, useState } from 'react';
import type { Feature } from '@/lib/run';

export interface MapState {
  here: [number, number];
  view: [number, number, number, number];
  /** True after the person clicked a point. */
  chosen: boolean;
}

maplibregl.setWorkerUrl('/maplibre/maplibre-gl-worker.mjs');

const STYLE = process.env.NEXT_PUBLIC_MAP_STYLE || 'https://tiles.openfreemap.org/styles/positron';
const PLAIN: maplibregl.StyleSpecification = {
  version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef0ec' } }],
};
const COLOUR = { result: '#d1495b', target: '#1f4e79', area: '#0e7c66' };

type Position = [number, number];
function positions(value: unknown): Position[] {
  if (!Array.isArray(value)) return [];
  return typeof value[0] === 'number' ? [value as unknown as Position] : value.flatMap(positions);
}

function addLayers(map: maplibregl.Map) {
  if (map.getSource('answer')) return;
  map.addSource('answer', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const role = (name: string) => ['==', ['get', 'role'], name] as maplibregl.ExpressionSpecification;
  const kind = (name: string) => ['==', ['geometry-type'], name] as maplibregl.ExpressionSpecification;
  const colour: maplibregl.ExpressionSpecification = ['match', ['get', 'role'], 'target', COLOUR.target, COLOUR.result];
  const notArea = ['!=', ['get', 'role'], 'area'] as maplibregl.ExpressionSpecification;
  map.addLayer({ id: 'area', type: 'fill', source: 'answer', filter: role('area'), paint: { 'fill-color': COLOUR.area, 'fill-opacity': 0.14 } });
  map.addLayer({ id: 'area-edge', type: 'line', source: 'answer', filter: role('area'), paint: { 'line-color': COLOUR.area, 'line-width': 1.5, 'line-dasharray': [3, 2] } });
  map.addLayer({ id: 'link', type: 'line', source: 'answer', filter: role('link'), paint: { 'line-color': '#5b5b5b', 'line-width': 1, 'line-opacity': 0.7 } });
  map.addLayer({ id: 'shape', type: 'fill', source: 'answer', filter: ['all', kind('Polygon'), notArea], paint: { 'fill-color': colour, 'fill-opacity': 0.35 } });
  map.addLayer({ id: 'shape-edge', type: 'line', source: 'answer', filter: ['all', kind('Polygon'), notArea], paint: { 'line-color': colour, 'line-width': 1.5 } });
  map.addLayer({
    id: 'point', type: 'circle', source: 'answer', filter: kind('Point'),
    paint: {
      'circle-color': colour, 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.2,
      'circle-radius': ['match', ['get', 'role'], 'target', 4, 6],
    },
  });
}

export default function MapView({ features, state }: { features: Feature[]; state: RefObject<MapState> }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [plain, setPlain] = useState(false);

  useEffect(() => {
    const view = new maplibregl.Map({
      container: box.current!, style: STYLE, center: [75.8577, 22.7196], zoom: 11.5,
      attributionControl: false,
    });
    map.current = view;
    view.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    view.addControl(new maplibregl.ScaleControl(), 'bottom-left');
    // The background map brings its own credit for OpenStreetMap; the plain one needs it added.
    let credit = new maplibregl.AttributionControl();
    view.addControl(credit);

    let marker: maplibregl.Marker | null = null;
    const remember = () => {
      const b = view.getBounds();
      const centre = view.getCenter();
      state.current = {
        chosen: state.current.chosen,
        here: state.current.chosen ? state.current.here : [centre.lng, centre.lat],
        view: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
      };
    };
    view.on('moveend', remember);
    let started = false;
    view.on('style.load', () => {
      started = true;
      addLayers(view);
      remember();
      setReady(true);
    });
    // Without the base map the answers are still useful.
    view.on('error', () => {
      if (!started) {
        started = true;
        setPlain(true);
        view.removeControl(credit);
        credit = new maplibregl.AttributionControl({ customAttribution: '© OpenStreetMap contributors' });
        view.addControl(credit);
        view.setStyle(PLAIN);
      }
    });
    view.on('click', (event) => {
      const [hit] = view.getLayer('point') ? view.queryRenderedFeatures(event.point, { layers: ['point', 'shape'] }) : [];
      if (hit) {
        const { name, layer, distance, to } = hit.properties;
        const popup = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = name ?? `Unnamed ${(layer ?? 'place').replace(/s$/, '')}`;
        popup.append(title);
        if (distance != null) popup.append(document.createElement('br'), `${distance} m from ${to ?? 'the target'}`);
        new maplibregl.Popup({ maxWidth: '240px' }).setLngLat(event.lngLat).setDOMContent(popup).addTo(view);
        return;
      }
      state.current = { ...state.current, here: [event.lngLat.lng, event.lngLat.lat], chosen: true };
      marker ??= new maplibregl.Marker({ color: '#1f4e79', scale: 0.8 });
      marker.setLngLat(event.lngLat).addTo(view);
    });
    return () => view.remove();
  }, [state]);

  useEffect(() => {
    const view = map.current;
    if (!ready || !view) return;
    (view.getSource('answer') as maplibregl.GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection', features: features as unknown as GeoFeature[],
    });
    const all = features.flatMap((f) => positions(f.geometry.coordinates));
    if (!all.length) return;
    const bounds = all.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(all[0], all[0]));
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    view.fitBounds(bounds, { padding: 48, maxZoom: 15, duration: calm ? 0 : 700 });
  }, [features, ready]);

  const has = (role: Feature['properties']['role']) => features.some((f) => f.properties.role === role);
  return (
    <div className="map">
      <div ref={box} className="canvas" />
      {plain && <p className="notice">The background map could not be loaded. Answers are still shown.</p>}
      {features.length > 0 && (
        <ul className="legend" aria-label="Legend">
          {has('result') && <li><i style={{ background: COLOUR.result }} />Result</li>}
          {has('target') && <li><i style={{ background: COLOUR.target }} />Measured from</li>}
          {has('area') && <li><i className="dashed" />Distance</li>}
        </ul>
      )}
    </div>
  );
}
