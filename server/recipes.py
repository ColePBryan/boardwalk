from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "config"


def load_catalog():
    with open(CONFIG / "parts-catalog.yaml") as f:
        return yaml.safe_load(f)


def load_recipe(slug):
    path = CONFIG / "boards" / f"{slug}.yaml"
    if not path.exists():
        return None
    with open(path) as f:
        return yaml.safe_load(f)


def list_boards():
    boards_dir = CONFIG / "boards"
    boards = []
    for p in sorted(boards_dir.glob("*.yaml")):
        with open(p) as f:
            recipe = yaml.safe_load(f)
        part_count = sum(len(s["parts"]) for s in recipe.get("steps", []))
        boards.append({
            "slug": p.stem,
            "name": recipe["name"],
            "description": recipe.get("description", ""),
            "step_count": len(recipe.get("steps", [])),
            "part_count": part_count,
        })
    return boards
