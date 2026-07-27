import yaml
import os

CATALOG_PATH = os.path.join(os.path.dirname(__file__), "..", "config", "parts-catalog.yaml")
RECIPE_PATH = os.path.join(os.path.dirname(__file__), "..", "config", "boards", "practice-a.yaml")


def test_catalog_loads_and_has_resistor():
    with open(CATALOG_PATH) as f:
        catalog = yaml.safe_load(f)
    assert "resistor" in catalog
    assert catalog["resistor"]["verify_by"] == "value"
    assert "220" in catalog["resistor"]["values"]
    bands = catalog["resistor"]["values"]["220"]["bands"]
    assert bands == ["red", "red", "brown", "gold"]


def test_catalog_has_band_hints():
    with open(CATALOG_PATH) as f:
        catalog = yaml.safe_load(f)
    hints = catalog["resistor"]["band_hints"]
    assert "gold" in hints["tolerance"]
    assert "yellow" not in hints["tolerance"]
    assert "gold" in hints["multiplier"]
    assert hints["confusions"]["yellow"] == "gold"
    assert hints["confusions"]["grey"] == "silver"


def test_recipe_loads_and_has_steps():
    with open(RECIPE_PATH) as f:
        recipe = yaml.safe_load(f)
    assert recipe["name"] == "Practice Board A"
    assert len(recipe["steps"]) >= 1
    step = recipe["steps"][0]
    assert "parts" in step
    part = step["parts"][0]
    assert part["type"] == "resistor"
    assert "value" in part
    assert "placement" in part


def test_recipe_parts_exist_in_catalog():
    with open(CATALOG_PATH) as f:
        catalog = yaml.safe_load(f)
    with open(RECIPE_PATH) as f:
        recipe = yaml.safe_load(f)
    for step in recipe["steps"]:
        for part in step["parts"]:
            ptype = part["type"]
            assert ptype in catalog, f"Part type '{ptype}' not in catalog"
            if "value" in part:
                assert part["value"] in catalog[ptype]["values"], \
                    f"Value '{part['value']}' not in catalog[{ptype}]"
