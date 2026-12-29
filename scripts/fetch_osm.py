"""Download hospitals, schools, stations, lakes and landmarks of Indore from OpenStreetMap.

python3 scripts/fetch_osm.py --raw osm-raw.json              download
python3 scripts/fetch_osm.py --from osm-raw.json --out data  make the GeoJSON layers

Needs only Python 3.8 or later. Data: OpenStreetMap contributors, ODbL.
"""
import argparse
import json
import urllib.parse
import urllib.request
from pathlib import Path

SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
BBOX = "22.62,75.76,22.83,75.98"  # south, west, north, east
QUERY = f"""[out:json][timeout:120][bbox:{BBOX}];
(nwr[amenity=hospital]; nwr[amenity=school]; nwr[railway=station]; nwr[natural=water];
 nwr[amenity=university]; nwr[historic][name]; nwr[tourism~"^(attraction|museum|zoo)$"][name];);
out geom;"""


def download():
    body = urllib.parse.urlencode({"data": QUERY}).encode()
    headers = {"User-Agent": "geoweb-app (github.com/Abbas47/geoweb-app)"}
    for server in SERVERS:
        try:
            print("Asking", server)
            with urllib.request.urlopen(urllib.request.Request(server, body, headers), timeout=180) as reply:
                return json.load(reply)
        except (OSError, ValueError) as error:
            print("  failed:", error)
    raise SystemExit("No server answered. Try again in a few minutes.")


def layer_of(tags):
    if tags.get("amenity") == "hospital":
        return "hospitals"
    if tags.get("amenity") == "school":
        return "schools"
    if tags.get("railway") == "station":
        return "stations"
    if tags.get("natural") == "water":
        return "lakes"
    return "landmarks"


def join_rings(lines):
    """Closed rings from the pieces of a multipolygon."""
    lines, rings = [list(line) for line in lines if len(line) > 1], []
    while lines:
        ring = lines.pop()
        while ring[0] != ring[-1]:
            for i, line in enumerate(lines):
                if line[0] == ring[-1] or line[-1] == ring[-1]:
                    ring += (line if line[0] == ring[-1] else line[::-1])[1:]
                    lines.pop(i)
                    break
            else:
                break  # a piece is missing outside the area
        if ring[0] == ring[-1] and len(ring) > 3:
            rings.append(ring)
    return rings


def area(ring):
    return sum(a[0]*b[1]-b[0]*a[1] for a, b in zip(ring, ring[1:]))/2


def inside(point, ring):
    x, y, result = *point, False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        if (y1 > y) != (y2 > y) and x < (x2-x1)*(y-y1)/(y2-y1)+x1:
            result = not result
    return result


def polygons(element):
    """List of [outer, hole, ...] rings."""
    points = lambda geometry: [(p["lon"], p["lat"]) for p in geometry if p]
    if element["type"] == "way":
        outer, inner = join_rings([points(element.get("geometry", []))]), []
    else:
        members = [m for m in element.get("members", []) if m["type"] == "way" and m.get("geometry")]
        outer = join_rings([points(m["geometry"]) for m in members if m["role"] != "inner"])
        inner = join_rings([points(m["geometry"]) for m in members if m["role"] == "inner"])
    # GeoJSON wants outer rings anticlockwise and holes clockwise.
    outer = [r if area(r) > 0 else r[::-1] for r in outer]
    inner = [r if area(r) < 0 else r[::-1] for r in inner]
    return [[ring]+[hole for hole in inner if inside(hole[0], ring)] for ring in outer]


def convert(raw):
    layers = {name: [] for name in ("hospitals", "schools", "stations", "lakes", "landmarks")}
    for element in raw["elements"]:
        tags = element.get("tags", {})
        name = layer_of(tags)
        if element["type"] == "node":
            geometry = {"type": "Point", "coordinates": [element["lon"], element["lat"]]}
        else:
            shapes = polygons(element)
            if shapes and name == "lakes":
                geometry = {"type": "MultiPolygon", "coordinates": shapes}
            elif element.get("bounds"):
                b = element["bounds"]
                centre = [(b["minlon"]+b["maxlon"])/2, (b["minlat"]+b["maxlat"])/2]
                geometry = {"type": "Point", "coordinates": [round(v, 7) for v in centre]}
            else:
                continue
        if name == "lakes" and geometry["type"] == "Point":
            continue
        layers[name].append({"type": "Feature", "geometry": geometry, "properties": {
            "id": f"{element['type']}/{element['id']}", "name": tags.get("name:en") or tags.get("name")}})
    return layers


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--raw", type=Path, help="Download to this file")
    p.add_argument("--from", dest="source", type=Path, help="Make layers from a downloaded file")
    p.add_argument("--out", type=Path, default=Path("data"))
    a = p.parse_args()
    if a.raw:
        raw = download()
        a.raw.write_text(json.dumps(raw))
        print(len(raw["elements"]), "objects,", raw.get("osm3s", {}).get("timestamp_osm_base"), "saved in", a.raw)
    if a.source:
        a.out.mkdir(parents=True, exist_ok=True)
        for name, features in convert(json.loads(a.source.read_text())).items():
            text = ",\n".join(json.dumps(f, ensure_ascii=False, separators=(",", ":")) for f in features)
            (a.out/f"{name}.geojson").write_text(f'{{"type":"FeatureCollection","features":[\n{text}\n]}}\n', "utf-8")
            print(name, len(features))


if __name__ == "__main__":
    main()
