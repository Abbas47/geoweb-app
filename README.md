# Ask the map

[![Tests](https://github.com/Abbas47/geoweb-app/actions/workflows/tests.yml/badge.svg)](https://github.com/Abbas47/geoweb-app/actions/workflows/tests.yml)

**Ask spatial questions about Indore, India, in plain English and see the answer on the map.** No account, map token
or language model is needed.

![49 hospitals within 2 km of Rajwada Palace](docs/screenshot.png)

*Map © OpenStreetMap contributors, OpenMapTiles and OpenFreeMap.*

## What you can ask

| Question | Example |
|---|---|
| What is there | "Show all hospitals", "schools in this view" |
| Within a distance | "Hospitals within 2 km of Rajwada", "schools less than 300 m from a lake" |
| Buffer | "Buffer the lakes by 500 m" |
| Nearest | "Nearest hospital to each school", "5 nearest schools to here" |

"Here" is the middle of the map, or the point you click. Small spelling mistakes in place names are fine.

## Run it

Needs Node.js 22.12 or later (`node -v` shows yours).

```bash
git clone https://github.com/Abbas47/geoweb-app.git
cd geoweb-app
npm install
npm run dev
```

Open http://localhost:3000. The first question takes a few seconds, because DuckDB downloads its spatial extension once.

## How it works

```mermaid
flowchart LR
  Q[Question] --> R{Built-in rules}
  R -- understood --> C[Checked operation]
  R -- not understood --> M[Language model, optional]
  M --> C
  C --> D[DuckDB spatial]
  D --> A[Answer on a MapLibre map]
```

- **The language model never writes SQL.** It can only choose one of four operations: show, within, buffer or nearest.
  Its answer passes the same checks as every other question. Without a model, the built-in rules answer common sentences.
- **Distances are in metres.** Geometry is projected to UTM zone 43N before measuring. The tests compare the results with
  a separate formula on the WGS84 ellipsoid.
- **Distance to a lake is to its shore**, not to its centre.
- **All values are passed as parameters**, so text in a question cannot change a query.

## Optional: a language model

Any OpenAI-compatible server works, including [Ollama](https://ollama.com) on your own computer. Copy `.env.example` to
`.env.local` and set `LLM_BASE_URL` and `LLM_MODEL`. Questions that the rules do not know are then sent to that server.

## Checked on the real data

The answers were compared with a separate calculation in Python (GeoPandas and pyproj, on the WGS84 ellipsoid):

| Question | App | Check |
|---|---:|---:|
| Hospitals within 2 km of Rajwada | 49 | 49 |
| Schools less than 300 m from a lake | 15 | 15 |
| Nearest hospital to each of 284 schools, average | 470 m | 470 m |
| 500 m around the lakes | 57.3 km² | 57.3 km² |

## Data

`data/` holds hospitals, schools, stations, lakes and named landmarks from
[OpenStreetMap](https://www.openstreetmap.org/copyright), © OpenStreetMap contributors, under the Open Database License,
as of 28 December 2026: 366 hospitals and clinics, 284 schools, 22 stations, 50 lakes and ponds, and 48 landmarks.
Large buildings and campuses are reduced to their centre point. Refresh them with:

```bash
python3 scripts/fetch_osm.py --raw osm-raw.json
python3 scripts/fetch_osm.py --from osm-raw.json --out data
```

## Limits

- **Straight-line distance**, not travel distance or time.
- **OpenStreetMap is incomplete.** A count is what is mapped, not everything that exists. Names and types are as people mapped them, so
  some "hospitals" are small clinics. Do not use it in an emergency.
- Only Indore, and one question at a time: there are no follow-up questions such as "and the second one?".
- A public website would need limits on the number of requests, which this app does not have.

## Development

`npm test` runs the tests, `npm run build` makes the production version. Prepared with AI assistance.
The language model part is tested with a stand-in server, not yet with a real model.
Background map: [OpenFreeMap](https://openfreemap.org).
