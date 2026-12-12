"""Removed waste leaves the live overlay within seconds (not 16 s)."""
import unittest

from app import (
    HUD_HOLD_MAX_S,
    HUD_HOLD_MIN_S,
    hud_hold_seconds,
    overlay_hold_seconds,
    retain_active_overlay_boxes,
)


def _track(last_seen: float) -> dict:
    return {
        "class": "Plastic Bottle",
        "last_seen": last_seen,
        "recorded": True,
        "best_conf": 0.85,
        "frames": 9,
        "last_box": {"left": 10.0, "top": 10.0, "width": 5.0, "height": 9.0, "class": "Plastic Bottle"},
    }


class HudHoldTests(unittest.TestCase):
    def test_hold_follows_cycle_time_within_bounds(self):
        tracking = overlay_hold_seconds(3.0)  # identity memory stays long
        self.assertGreaterEqual(tracking, 16.0)
        self.assertEqual(hud_hold_seconds(None, tracking), HUD_HOLD_MIN_S)
        self.assertAlmostEqual(hud_hold_seconds(2.3, tracking), 2.2 * 2.3)
        self.assertEqual(hud_hold_seconds(10.0, tracking), HUD_HOLD_MAX_S)

    def test_missed_object_is_held_briefly_then_dropped(self):
        now = 1000.0
        hold = hud_hold_seconds(2.3, overlay_hold_seconds(3.0))
        just_missed = retain_active_overlay_boxes([], {7: _track(now - 2.0)}, now, hold)
        self.assertEqual([b["track_id"] for b in just_missed], [7])
        self.assertTrue(just_missed[0]["held"])
        removed = retain_active_overlay_boxes([], {7: _track(now - 8.0)}, now, hold)
        self.assertEqual(removed, [])

    def test_visible_box_is_not_duplicated(self):
        now = 1000.0
        box = {"track_id": 7, "class": "Plastic Bottle", "confidence": 0.9}
        out = retain_active_overlay_boxes([box], {7: _track(now)}, now, 5.0)
        self.assertEqual(len(out), 1)


if __name__ == "__main__":
    unittest.main()
