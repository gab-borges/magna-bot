"""Rebuild the local map from Natural Earth public domain data.

Download these files from https://github.com/nvkelso/natural-earth-vector/tree/master/geojson
and run python activity/build_atlas.py <directory containing the three files>.
"""

import json
import sys
from pathlib import Path


def features(layer):
    path = Path(sys.argv[1]) / f"ne_{layer}.geojson"
    return json.loads(path.read_text(encoding="utf-8"))["features"]


def rounded(coords):
    if isinstance(coords[0], list):
        return [rounded(x) for x in coords]
    return [round(x, 3) for x in coords]


def area(feature, **props):
    shape = feature["geometry"]
    shape["coordinates"] = rounded(shape["coordinates"])
    return {"type": "Feature", "properties": props, "geometry": shape}


def atlas():
    shapes, labels = [], []
    for feature in features("50m_admin_0_countries"):
        p = feature["properties"]
        shapes.append(area(feature, color=p["MAPCOLOR7"]))
        # A handful of landmarks for the compact view, before players zoom in.
        rank = p["MIN_LABEL"]
        if p["ADM0_A3"] in {"USA", "CAN", "BRA", "ARG", "RUS", "CHN", "IND", "AUS", "DZA"}:
            rank = 1
        labels.append([rank, p["NAME_PT"], round(p["LABEL_Y"], 3),
                       round(p["LABEL_X"], 3), "country"])

    for feature in features("50m_lakes"):
        if feature["properties"]["min_zoom"] <= 4:
            shapes.append(area(feature, lake=True))

    for feature in features("10m_populated_places"):
        p = feature["properties"]
        lng, lat = rounded(feature["geometry"]["coordinates"])
        labels.append([max(3, p["MIN_ZOOM"]), p["NAME_PT"], lat, lng, "city"])

    return {
        "type": "FeatureCollection",
        "source": "Natural Earth / naturalearthdata.com",
        "features": shapes,
        "labels": sorted(labels, key=lambda label: label[0]),
    }


if __name__ == "__main__":
    target = Path(__file__).with_name("src") / "atlas.geojson"
    target.write_text(json.dumps(atlas(), ensure_ascii=False, separators=(",", ":")),
                      encoding="utf-8")
