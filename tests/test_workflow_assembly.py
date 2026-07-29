from server.workflow import assemble_workflow_results


def _body(x1, y1, x2, y2, conf=0.9):
    return {"class": "resistor", "confidence": conf,
            "x1": x1, "y1": y1, "x2": x2, "y2": y2,
            "cx": (x1 + x2) / 2, "cy": (y1 + y2) / 2}


def _band(cls, cx, cy, conf=0.8, size=6):
    return {"class": cls, "confidence": conf,
            "x1": cx - size, "y1": cy - size, "x2": cx + size, "y2": cy + size,
            "cx": cx, "cy": cy}


def test_assembles_value_from_crop_relative_bands():
    # Horizontal body; bands in crop coordinates left-to-right: red red brown gold = 220
    body = _body(100, 100, 300, 150)
    bands = [
        _band("red resistor stripe", 30, 25),
        _band("red resistor stripe", 70, 25),
        _band("brown resistor stripe", 110, 25),
        _band("gold resistor stripe", 150, 25),
    ]
    results = assemble_workflow_results([body], [bands])
    assert len(results) == 1
    assert results[0]["value"] == "220"
    assert results[0]["bands"] == ["red", "red", "brown", "gold"]
    assert results[0]["x1"] == 100  # body geometry preserved


def test_reversed_reading_is_corrected():
    # gold first structurally implies reversed order
    body = _body(100, 100, 300, 150)
    bands = [
        _band("gold resistor stripe", 30, 25),
        _band("red resistor stripe", 70, 25),
        _band("black resistor stripe", 110, 25),
        _band("brown resistor stripe", 150, 25),
    ]
    results = assemble_workflow_results([body], [bands])
    assert results[0]["value"] == "1K"


def test_no_bands_yields_null_value():
    results = assemble_workflow_results([_body(0, 0, 100, 40)], [[]])
    assert results[0]["value"] is None
    assert results[0]["bands"] == []


def test_body_without_band_group_is_kept():
    results = assemble_workflow_results([_body(0, 0, 100, 40)], [])
    assert len(results) == 1
    assert results[0]["value"] is None
