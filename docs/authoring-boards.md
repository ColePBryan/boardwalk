# Authoring Boards for ThroughLine

Adding a new board is pure content work — no code changes. The UI renders
everything from two YAML files and one image.

## 1. Add the recipe: `config/boards/<slug>.yaml`

The filename (minus `.yaml`) is the board's URL slug.

    name: "My Board"                    # shown on the board card
    board_image: "boards/my-board.jpg"  # relative to static/, optional
    description: "One-line description for the card"

    steps:                              # group shortest parts first so the
      - name: "Resistors"               # board lays flat when flipped
        description: "Collect and place the resistors"
        parts:
          - id: R1                      # unique per board, shown everywhere
            type: resistor              # must exist in parts-catalog.yaml
            value: "220"                # must exist under that type's values
            placement: "Top left, vertical"   # human hint, place view
            location: { x: 25, y: 30 }  # optional: marker position as
                                        # PERCENT of board image width/height

## 2. Add the board photo

Put a straight-on, well-lit photo at `static/boards/<name>.jpg`. To find
`location` percentages, open the image, note pixel coords of each part's
holes, then x% = 100 * px / image_width (same for y).

## 3. Catalog entries: `config/parts-catalog.yaml`

If a part value is new, add it under the type with its band colors, e.g.

    resistor:
      values:
        "6.8K":
          bands: [blue, grey, red, gold]

The collect view uses `bands` to show the "look for" hint and the verifier
matches on decoded value, so the bands must be correct.

## 4. Verify

- `uv run pytest tests/test_catalog.py` — validates recipe parts exist in
  the catalog.
- Open the app: the board card appears automatically (boards are globbed
  from `config/boards/`), collect flow lists your parts, place view shows
  markers wherever you gave `location`.

## Notes for generated recipes (future CAD import)

A generator only needs to emit the recipe YAML above — ids, types, values,
placements, and `location` percentages. Nothing in the UI is board-specific.
