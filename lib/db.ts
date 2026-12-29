import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { type DuckDBConnection, DuckDBInstance } from '@duckdb/node-api';
import { LAYERS } from './operations';

/** UTM zone 43N: distances in metres, correct to about 0.05% around Indore. */
export const METRIC = 'EPSG:32643';

let ready: Promise<DuckDBConnection> | null = null;

async function open(folder: string): Promise<DuckDBConnection> {
  const connection = await (await DuckDBInstance.create(':memory:')).connect();
  // DuckDB downloads its spatial extension once. DUCKDB_SPATIAL is for computers without that access.
  const local = process.env.DUCKDB_SPATIAL;
  if (local) await connection.run(`LOAD '${local.replace(/'/g, "''")}'`);
  else await connection.run('INSTALL spatial; LOAD spatial;');
  await connection.run('CREATE TABLE features (id VARCHAR, layer VARCHAR, name VARCHAR, geom GEOMETRY, metric GEOMETRY)');
  for (const layer of LAYERS) {
    const text = await readFile(path.join(folder, `${layer}.geojson`), 'utf8');
    await connection.run(
      `INSERT INTO features
       SELECT f->>'$.properties.id', $layer, f->>'$.properties.name', g,
              ST_Transform(g, 'EPSG:4326', '${METRIC}', always_xy := true)
       FROM (SELECT value AS f, ST_GeomFromGeoJSON((value->'$.geometry')::VARCHAR) AS g
             FROM json_each($text::JSON, '$.features'))`,
      { layer, text },
    );
  }
  return connection;
}

export function database(folder = process.env.DATA_FOLDER ?? path.join(process.cwd(), 'data')): Promise<DuckDBConnection> {
  ready ??= open(folder).catch((error) => {
    ready = null; // try again on the next question
    throw error;
  });
  return ready;
}
