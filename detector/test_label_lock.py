"""The live label does not flip: majority vote before a save, locked after."""
import unittest

from app import _saved_classes_from_body, lock_track_label, update_tracks


def _box(cls: str, conf: float) -> dict:
    return {"track_id": 1, "class": cls, "confidence": conf, "left": 40.0, "top": 40.0, "width": 5.0, "height": 9.0}


class LabelLockTests(unittest.TestCase):
    def run_frames(self, tracks, frames, start=100.0):
        out = []
        for i, (cls, conf) in enumerate(frames):
            out = update_tracks(tracks, [_box(cls, conf)], start + i * 2.3, 3, 0.80, 16.0)
        return out[0]

    def test_noisy_frames_do_not_rename_before_save(self):
        tracks = {}
        # Plastic Bottle, then two noisy Can looks under 80%: still Plastic Bottle.
        box = self.run_frames(tracks, [("Plastic Bottle", 0.82), ("Can", 0.72), ("Can", 0.74)])
        self.assertEqual(tracks[1]["class"], "Plastic Bottle")
        self.assertEqual(box["class"], "Plastic Bottle")

    def test_majority_renames_before_save(self):
        tracks = {}
        self.run_frames(tracks, [("Plastic Bottle", 0.70), ("Can", 0.72), ("Can", 0.74), ("Can", 0.75)])
        self.assertEqual(tracks[1]["class"], "Can")

    def test_saved_label_never_changes(self):
        tracks = {}
        self.run_frames(tracks, [("Ecobag", 0.85)])
        tracks[1]["recorded"] = True
        lock_track_label(tracks[1], "Ecobag")
        box = self.run_frames(tracks, [("Plastic Bottle", 0.90)] * 5 + [("Can", 0.95)] * 5, start=200.0)
        self.assertEqual(tracks[1]["class"], "Ecobag")
        self.assertEqual(box["class"], "Ecobag")
        self.assertGreaterEqual(box["confidence"], 0.85)  # keeps the saved label's score
        self.assertFalse(box["confirmed"])

    def test_lock_uses_the_record_class_from_laravel(self):
        body = {"detections": [{"id": 7883, "subtitle": "Track 1", "class": "Ecobag"}]}
        self.assertEqual(_saved_classes_from_body(body), {1: "Ecobag"})
        tracks = {}
        self.run_frames(tracks, [("Plastic Bottle", 0.84)])
        lock_track_label(tracks[1], _saved_classes_from_body(body)[1])
        self.assertEqual(tracks[1]["class"], "Ecobag")
        self.assertGreaterEqual(tracks[1]["class_best"]["Ecobag"], 0.84)


if __name__ == "__main__":
    unittest.main()
