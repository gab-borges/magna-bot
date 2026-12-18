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


# Natural Earth leaves the South Sudan capital without the ADM0CAP flag, and
# its places layer spells the country code differently from the countries.
EXTRA_CAPITALS = {"Juba"}
COUNTRY_CODES = {"SSD": "SDS"}
ORDER = {"country": 0, "capital": 1, "city": 2}


def size(population):
    """Population class for the dot and the type size, from 0 to 3."""
    return sum(population >= limit for limit in (250_000, 1_000_000, 5_000_000))


def atlas():
    shapes, labels, country_rank = [], [], {}
    for feature in features("50m_admin_0_countries"):
        p = feature["properties"]
        shapes.append(area(feature, color=p["MAPCOLOR7"]))
        # A handful of landmarks for the compact view, before players zoom in.
        rank = p["MIN_LABEL"]
        if p["ADM0_A3"] in {"USA", "CAN", "BRA", "ARG", "RUS", "CHN", "IND", "AUS", "DZA"}:
            rank = 1
        country_rank[p["ADM0_A3"]] = rank
        labels.append([rank, p["NAME_PT"], round(p["LABEL_Y"], 3),
                       round(p["LABEL_X"], 3), "country", 0])

    for feature in features("50m_lakes"):
        if feature["properties"]["min_zoom"] <= 4:
            shapes.append(area(feature, lake=True))

    for feature in features("10m_populated_places"):
        p = feature["properties"]
        lng, lat = rounded(feature["geometry"]["coordinates"])
        rank, population = p["MIN_ZOOM"], p["POP_MAX"]
        capital = p["ADM0CAP"] == 1 or p["NAME"] in EXTRA_CAPITALS
        if capital:
            # Capitals of small countries show up a little earlier than
            # Natural Earth suggests, but never in the world overview.
            code = COUNTRY_CODES.get(p["ADM0_A3"], p["ADM0_A3"])
            rank = min(rank, max(4, country_rank.get(code, rank) + 1), 5)
        elif population >= 5_000_000:
            rank = min(rank, 4)
        labels.append([max(3, rank), p["NAME_PT"], lat, lng,
                       "capital" if capital else "city", population])

    # Countries first, then capitals, then the most populous cities, so the
    # important names win when labels compete for the same space.
    labels.sort(key=lambda label: (label[0], ORDER[label[4]], -label[5]))
    for label in labels:
        label[5] = size(label[5])
    return {
        "type": "FeatureCollection",
        "source": "Natural Earth / naturalearthdata.com",
        "features": shapes,
        "labels": labels,
    }


if __name__ == "__main__":
    target = Path(__file__).with_name("src") / "atlas.geojson"
    target.write_text(json.dumps(atlas(), ensure_ascii=False, separators=(",", ":")),
                      encoding="utf-8")
