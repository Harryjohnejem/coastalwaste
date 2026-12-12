"""Before-training check: the deployed model on the BSI-approved review samples.

The API writes the approved Detection Review images and their corrected boxes
as a YOLO folder (valid/images, valid/labels, data.yaml) and runs this script
in the background. It measures the model that is running now (weights/trained/
best.onnx) on those samples, with the same matching rules as eval_detect.py
(IoU 0.5, 11-point VOC AP), and writes one JSON result.

These numbers are measured, not predicted: they show how the current model does
on the cases reviewers approved. Roboflow's numbers after training come from its
own validation split, so compare them as "before" and "after", not as equals.
"""

from __future__ import annotations

import argparse
import json
import time
import traceback
from pathlib import Path


def _f1(precision, recall):
    if precision is None or recall is None or (precision + recall) == 0:
        return None
    return round(2 * precision * recall / (precision + recall), 3)


def _yaml_names(data_yaml: Path) -> list[str] | None:
    """Class names from data.yaml in either form: `names: [a, b]` or `names:` + `0: a` lines."""
    import ast
    import re

    text = data_yaml.read_text(encoding="utf-8")
    inline = re.search(r"names:\s*(\[[^\]]+\])", text)
    if inline:
        return [str(item) for item in ast.literal_eval(inline.group(1))]
    block = re.search(r"^names:\s*\n((?:[ \t]+\d+:.*\n?)+)", text, re.M)
    if not block:
        return None
    pairs = re.findall(r"^[ \t]+(\d+):\s*(.+?)\s*$", block.group(1), re.M)
    names = {int(i): n.strip().strip("'\"") for i, n in pairs}
    return [names[i] for i in range(len(names))] if names and set(names) == set(range(len(names))) else None


def _write(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    tmp.replace(path)


def _summary(ev, result: dict) -> dict:
    per_class = []
    for label, row in sorted(result["per_class"].items()):
        if not row.get("gt"):
            continue
        per_class.append({
            "name": label,
            "objects": row["gt"],
            "found": row["tp"],
            "wrong_class": row["wrong"],
            "missed": row["fn"],
            "recall": row["recall"],
        })
    totals = result["totals"]
    return {
        "images": result["n_images"],
        "objects": sum(item["objects"] for item in per_class),
        "precision": result["precision"],
        "recall": result["recall"],
        "f1": _f1(result["precision"], result["recall"]),
        "map50": result["map50"],
        "true_positive": totals.get("tp", 0),
        "false_positive": totals.get("fp", 0),
        "missed": totals.get("fn", 0),
        "wrong_class": totals.get("wrong", 0),
        "per_class": per_class,
        "confusion": result["confusion"][:6],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate the deployed model on approved review samples")
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--marker", type=Path, default=None, help="file removed when the run ends")
    parser.add_argument("--per-class", type=int, default=0, help="samples per class chosen in the UI (shown only)")
    args = parser.parse_args()
    started = time.time()
    base = {"per_class_limit": args.per_class or None, "started_at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
    try:
        import cv2
        import eval_detect as ev
        from types import SimpleNamespace
        from ultralytics import YOLO

        # The API writes `0: Can` style names; eval_detect only reads `[...]`, so
        # read them here, or the label indices would map to the wrong classes.
        names_in_yaml = _yaml_names(args.dataset / "data.yaml")
        if not names_in_yaml:
            raise SystemExit("Could not read the class names in data.yaml.")
        ev._load_yaml_names = lambda _path: names_in_yaml
        rows, _names = ev.load_yolo_split(args.dataset, "valid")
        rows = [row for row in rows if row.get("objects")]
        if not rows:
            raise SystemExit("No approved samples with boxes to evaluate.")
        if not ev.WEIGHTS.is_file():
            raise SystemExit(f"Model file not found: {ev.WEIGHTS.name}")

        model = YOLO(str(ev.WEIGHTS), task="detect")
        names = ev.detector_app.resolve_model_classes(model)
        settings = ev.detector_app.settings
        mode = str(getattr(settings, "detection_mode", "tiles_2x2"))
        conf = float(getattr(settings, "proposal_conf", 0.25))
        remap = bool(getattr(settings, "class_identity_remap", False))
        base.update({
            "model_file": ev.WEIGHTS.name,
            "model_updated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z", time.localtime(ev.WEIGHTS.stat().st_mtime)),
            "mode": mode,
            "conf": conf,
            "iou": 0.5,
            "total_images": len(rows),
        })

        # Live numbers: each image is run through the model once; the metrics are
        # worked out again over all images done so far and written after each one.
        # eval_detect reads each image with cv2.imread and passes it to _run, so
        # hand it the path instead and keep every prediction.
        predictions: dict[str, list] = {}
        real_run = ev._run

        def cached_run(model_, names_, path, mode_, remap_, conf_):
            if path not in predictions:
                image = cv2.imread(path)
                predictions[path] = [] if image is None else real_run(model_, names_, image, mode_, remap_, conf_)
            return predictions[path]

        ev.cv2 = SimpleNamespace(imread=lambda path: str(path))
        ev._run = cached_run

        payload = {}
        for done in range(1, len(rows) + 1):
            result = ev.evaluate(rows[:done], model, names, mode, remap, conf, None)
            finished = done == len(rows)
            payload = {
                "ok": True,
                "partial": not finished,
                "progress": {"done": done, "total": len(rows)},
                "evaluated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
                "seconds": round(time.time() - started, 1),
                **base,
                **_summary(ev, result),
            }
            _write(args.out, payload)
    except SystemExit as exc:
        payload = {"ok": False, "error": str(exc), "evaluated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), **base}
        _write(args.out, payload)
    except Exception as exc:  # noqa: BLE001 - the API shows the reason
        payload = {
            "ok": False,
            "error": f"{type(exc).__name__}: {exc}",
            "trace": traceback.format_exc(limit=4),
            "evaluated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            **base,
        }
        _write(args.out, payload)
    if args.marker is not None:
        try:
            args.marker.unlink()
        except FileNotFoundError:
            pass


if __name__ == "__main__":
    main()
