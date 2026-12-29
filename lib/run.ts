import type { DuckDBConnection, DuckDBValue } from '@duckdb/node-api';
import { METRIC } from './db';
import type { Operation, QueryRequest, Target } from './operations';

export interface Feature {
  type: 'Feature';
  geometry: { type: string; coordinates: unknown };
  properties: { role: 'result' | 'target' | 'area' | 'link'; layer?: string; name?: string; distance?: number; to?: string };
}
export interface Answer {
  text: string;
  operation: Operation;
  features: Feature[];
}

/** A problem that the person can solve by asking differently. */
export class QuestionError extends Error {}

const LONLAT = `ST_AsGeoJSON(ST_Transform(g, '${METRIC}', 'EPSG:4326', always_xy := true))::VARCHAR`;
type Row = Record<string, DuckDBValue>;
type Values = Record<string, DuckDBValue>;

async function rows(db: DuckDBConnection, sql: string, values: Values = {}): Promise<Row[]> {
  return (await db.runAndReadAll(sql, values)).getRowObjects();
}

const singular = (layer: string) => layer.replace(/s$/, '');
const plural = (count: number, layer: string) => `${count} ${count === 1 ? singular(layer) : layer}`;

export function readable(metres: number): string {
  if (metres < 1000) return `${Math.round(metres)} m`;
  return `${(metres / 1000).toFixed(metres < 10_000 ? 1 : 0).replace(/\.0$/, '')} km`;
}

interface Resolved {
  /** SQL that gives id, layer, name, metric geometry and the ids of the features that make up the target. */
  sql: string;
  values: Values;
  label: string;
}

async function resolve(db: DuckDBConnection, target: Target, here: [number, number]): Promise<Resolved> {
  if (target.type === 'layer') {
    return {
      sql: 'SELECT id, layer, name, metric AS g, [id] AS ids FROM features WHERE layer = $targetLayer',
      values: { targetLayer: target.layer },
      label: `the ${target.layer}`,
    };
  }
  if (target.type === 'here') {
    return {
      sql: `SELECT 'here' AS id, 'here' AS layer, 'Chosen point' AS name,
            ST_Transform(ST_Point($lon::DOUBLE, $lat::DOUBLE), 'EPSG:4326', '${METRIC}', always_xy := true) AS g, []::VARCHAR[] AS ids`,
      values: { lon: here[0], lat: here[1] },
      label: 'the chosen point',
    };
  }
  const [best] = await rows(
    db,
    `SELECT id, name, layer, jaro_winkler_similarity(lower(name), lower($name)) AS score,
            lower(name) = lower($name) AS exact, contains(lower(name), lower($name)) AS part
     FROM features WHERE name IS NOT NULL AND (part OR score >= 0.88)
     ORDER BY exact DESC, part DESC, layer = 'landmarks' DESC, score DESC, id LIMIT 1`,
    { name: target.name },
  );
  if (!best) throw new QuestionError(`I don't know a place called "${target.name}" in this data.`);
  // One place can be mapped in several pieces, such as a lake in two parts. Use all of them, and say so.
  const values = { targetName: best.name, targetLayer: best.layer };
  const same = 'FROM features WHERE lower(name) = lower($targetName) AND layer = $targetLayer';
  const [{ count }] = await rows(db, `SELECT count(*) AS count ${same}`, values);
  return {
    sql: `SELECT min(id) AS id, any_value(layer) AS layer, min(name) AS name, ST_Union_Agg(metric) AS g, list(id) AS ids ${same}`,
    values,
    label: `${best.name}${Number(count) > 1 ? ` (${count} places with this name)` : ''}`,
  };
}

function feature(row: Row, role: Feature['properties']['role']): Feature {
  return {
    type: 'Feature',
    geometry: JSON.parse(String(row.geometry)),
    properties: {
      role,
      ...(row.layer ? { layer: String(row.layer) } : {}),
      ...(row.name ? { name: String(row.name) } : {}),
      ...(row.distance != null ? { distance: Math.round(Number(row.distance)) } : {}),
      ...(row.target ? { to: String(row.target) } : {}),
    },
  };
}

export async function run(db: DuckDBConnection, op: Operation, place: Pick<QueryRequest, 'here' | 'view'>): Promise<Answer> {
  if (op.op === 'show') {
    const [west, south, east, north] = place.view;
    const found = await rows(
      db,
      `SELECT layer, name, ST_AsGeoJSON(geom)::VARCHAR AS geometry FROM features
       WHERE layer = $layer ${op.inView ? 'AND ST_Intersects(geom, ST_MakeEnvelope($west, $south, $east, $north))' : ''}`,
      op.inView ? { layer: op.layer, west, south, east, north } : { layer: op.layer },
    );
    return {
      text: `${plural(found.length, op.layer)}${op.inView ? ' in this view' : ''}.`,
      operation: op,
      features: found.map((row) => feature(row, 'result')),
    };
  }

  const target = await resolve(db, op.target, place.here);
  const targets = async () =>
    (await rows(db, `SELECT layer, name, ${LONLAT} AS geometry FROM (${target.sql})`, target.values)).map((row) => feature(row, 'target'));
  const area = async (distance: number) =>
    (await rows(db, `SELECT ${LONLAT} AS geometry FROM (SELECT ST_Union_Agg(ST_Buffer(g, $distance::DOUBLE, 32)) AS g FROM (${target.sql}))`, {
      ...target.values,
      distance,
    })).map((row) => feature(row, 'area'));

  if (op.op === 'buffer') {
    const [shapes, sources] = [await area(op.distance), await targets()];
    const [size] = await rows(
      db,
      `SELECT ST_Area(ST_Union_Agg(ST_Buffer(g, $distance::DOUBLE, 32))) / 1e6 AS km2 FROM (${target.sql})`,
      { ...target.values, distance: op.distance },
    );
    return {
      text: `Buffer of ${readable(op.distance)} around ${target.label}: ${Number(size.km2).toFixed(1)} km².`,
      operation: op,
      features: [...shapes, ...sources],
    };
  }

  if (op.op === 'within') {
    const found = await rows(
      db,
      `WITH t AS (${target.sql}),
            near AS (SELECT f.layer, f.name, f.id, f.metric AS g, min(ST_Distance(f.metric, t.g)) AS distance
                     FROM features f JOIN t ON ST_DWithin(f.metric, t.g, $distance::DOUBLE)
                     WHERE f.layer = $layer AND NOT list_contains(t.ids, f.id)
                     GROUP BY ALL)
       SELECT layer, name, distance, ${LONLAT} AS geometry FROM near ORDER BY distance, id`,
      { ...target.values, layer: op.layer, distance: op.distance },
    );
    return {
      text: `${plural(found.length, op.layer)} within ${readable(op.distance)} of ${target.label}.`,
      operation: op,
      features: [...(await area(op.distance)), ...(await targets()), ...found.map((row) => feature(row, 'result'))],
    };
  }

  // Nearest: rank the layer for each target and draw a line between the pair.
  const pairs = await rows(
    db,
    `WITH t AS (${target.sql}),
          ranked AS (SELECT f.id, f.layer, f.name, f.metric, t.id AS targetId, t.g AS targetGeom,
                            coalesce(t.name, 'Unnamed') AS target, ST_Distance(f.metric, t.g) AS distance,
                            row_number() OVER (PARTITION BY t.id ORDER BY ST_Distance(f.metric, t.g), f.id) AS place
                     FROM features f, t WHERE f.layer = $layer AND NOT list_contains(t.ids, f.id))
     SELECT id, layer, name, target, targetId, distance,
            ST_AsGeoJSON(ST_Transform(metric, '${METRIC}', 'EPSG:4326', always_xy := true))::VARCHAR AS geometry,
            ST_AsGeoJSON(ST_Transform(ST_ShortestLine(targetGeom, metric), '${METRIC}', 'EPSG:4326', always_xy := true))::VARCHAR AS line
     FROM ranked WHERE place <= $count ORDER BY distance, id, targetId`,
    { ...target.values, layer: op.layer, count: op.count },
  );
  if (!pairs.length) throw new QuestionError(`There are no ${op.layer} to compare with ${target.label}.`);
  const unique = [...new Map(pairs.map((row) => [row.id, row])).values()];
  const mean = pairs.reduce((sum, row) => sum + Number(row.distance), 0) / pairs.length;
  const first = pairs[0];
  const last = pairs[pairs.length - 1];
  const text =
    op.target.type === 'layer'
      ? `Nearest ${singular(op.layer)} to each of ${plural(new Set(pairs.map((p) => p.targetId)).size, op.target.layer)}: ` +
        `${readable(mean)} away on average, ${readable(Number(last.distance))} at most.`
      : op.count === 1
        ? `Nearest ${singular(op.layer)} to ${target.label}: ${first.name ?? 'unnamed'}, ${readable(Number(first.distance))} away.`
        : `${plural(pairs.length, op.layer)} nearest to ${target.label}, from ${readable(Number(first.distance))} to ${readable(Number(last.distance))} away.`;
  return {
    text,
    operation: op,
    features: [
      ...pairs.map((row) => feature({ ...row, geometry: row.line, name: null, layer: null }, 'link')),
      ...(await targets()),
      ...unique.map((row) => feature(row, 'result')),
    ],
  };
}
