"""Generate web paths from a preserved IGN administrative units GeoJSON."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ("https://api-features.ign.es/collections/administrativeunit/items"
          "?f=json&limit=200&codnut3=ES522&nationallevelname=Municipio")


def polygons(data, expected):
    result = {}
    for feature in data["features"]:
        properties = feature["properties"]
        code = properties["nationalcode"][-5:]
        if (properties["codnut3"] != "ES522" or properties["nationallevelname"] != "Municipio"
                or code not in expected or code in result):
            raise ValueError(f"Unidad administrativa incompatible: {properties}")
        geometry = feature["geometry"]
        if geometry["type"] not in {"Polygon", "MultiPolygon"}:
            raise ValueError(f"Geometría inesperada: {code}")
        coordinates = geometry["coordinates"]
        result[code] = coordinates if geometry["type"] == "MultiPolygon" else [coordinates]
    if result.keys() != expected:
        raise ValueError(f"Códigos INE ausentes: {expected - result.keys()}")
    return result


def area(ring):
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:])))


def generate(original, simplified, content, timestamp):
    if any(len(simplified[code]) != len(parts) for code, parts in original.items()):
        raise ValueError("La generalización ha cambiado el número de polígonos municipales.")
    points = [point for shapes in simplified.values() for rings in shapes for ring in rings for point in ring]
    longitudes, latitudes = zip(*points)
    west, east = min(longitudes), max(longitudes)
    south, north = min(latitudes), max(latitudes)
    longitude_factor = math.cos(math.radians((south + north) / 2))
    scale = 700 / max((east - west) * longitude_factor, north - south)
    width = math.ceil((east - west) * longitude_factor * scale) + 56
    height = math.ceil((north - south) * scale) + 56

    def project(lon, lat):
        return round(28 + (lon - west) * longitude_factor * scale, 2), round(28 + (north - lat) * scale, 2)

    features = {}
    for code, shapes in sorted(simplified.items()):
        paths = []
        largest = max(shapes, key=lambda rings: area(rings[0]))
        xs, ys = zip(*(project(*point) for point in largest[0]))
        for rings in shapes:
            for ring in rings:
                projected = [project(*point) for point in ring]
                if projected[0] != projected[-1] or len(set(projected)) < 3 or area(projected) == 0:
                    raise ValueError(f"Anillo degenerado: {code}")
                paths.append("M" + " ".join(f"{x:g},{y:g}" for x, y in projected[:-1]) + "Z")
        features[code] = {"d": "".join(paths), "center": [round((min(xs) + max(xs)) / 2, 2),
                                                         round((min(ys) + max(ys)) / 2)]}
    return {
        "source": SOURCE, "license": "https://creativecommons.org/licenses/by/4.0/",
        "credit": "Obra derivada de BDLJE CC-BY 4.0 ign.es",
        "sourceTimestamp": timestamp, "sourceSha256": hashlib.sha256(content).hexdigest(),
        "simplificationMetres": 40, "width": width, "height": height, "features": features,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("geojson", type=Path)
    parser.add_argument("mapshaper", type=Path, help="Local Mapshaper 0.8.21 bin/mapshaper script")
    args = parser.parse_args()
    catalogue = json.loads((ROOT / "config/entities/castellon.json").read_text(encoding="utf-8"))
    expected = {item["code"] for item in catalogue["municipalities"]}
    content = args.geojson.read_bytes()
    source = json.loads(content.decode("utf-8-sig"))
    if source["numberMatched"] != len(expected) or source["numberReturned"] != len(expected):
        raise ValueError("La respuesta del IGN está incompleta.")
    original = polygons(source, expected)
    with TemporaryDirectory() as temporary:
        simplified_path = Path(temporary) / "municipal.geojson"
        subprocess.run(["node", str(args.mapshaper.resolve()), str(args.geojson.resolve()),
                        "-clean", "-explode", "-simplify", "dp", "interval=40m", "keep-shapes",
                        "-dissolve", "nationalcode", "copy-fields=codnut3,nationallevelname",
                        "-o", "format=geojson", str(simplified_path)], check=True)
        simplified = polygons(json.loads(simplified_path.read_text(encoding="utf-8")), expected)
    result = generate(original, simplified, content, source["timeStamp"])
    destination = ROOT / "site/src/data/atlas-municipal.json"
    # One feature per line keeps any future geometry update reviewable.
    with destination.open("w", encoding="utf-8", newline="\n") as output:
        metadata = {key: value for key, value in result.items() if key != "features"}
        output.write(json.dumps(metadata, ensure_ascii=False, indent=2)[:-2] + ',\n  "features": {\n')
        output.write(",\n".join(f'    "{code}": {json.dumps(value, separators=(",", ":"))}'
                                for code, value in result["features"].items()))
        output.write("\n  }\n}\n")


if __name__ == "__main__":
    main()
