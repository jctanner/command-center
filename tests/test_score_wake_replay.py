import unittest
from tools.score_wake_replay import reviewed, score, upper95


class ReplayTests(unittest.TestCase):
    def test_bounds(self):
        self.assertAlmostEqual(upper95(0, 120), 1 - .05**(1/120))
        self.assertAlmostEqual(upper95(1, 2), .95**.5)
        self.assertEqual(upper95(3, 3), 1)
        with self.assertRaises(ValueError):
            upper95(0, 0)

    def test_escalate_all_disagreements_and_count_overlapping_errors_once(self):
        self.assertEqual(reviewed("QDFR", "QFFQ"), "QEFE")
        d = dict(reference="FQE", strata="WSA", plain="QQR", peer="FQR", enhanced="FQE", muse="FQE")
        metrics = score(d)
        self.assertEqual(metrics["plain"]["unsafe"], 2)
        self.assertEqual(metrics["peer"]["unsafe"], 1)
        self.assertEqual(metrics["muse"]["unsafe"], 0)
        self.assertEqual(metrics["muse"]["escalated"], 2)
        self.assertEqual(metrics["muse"]["match_W"], 0)
        d["peer"] = "QF"
        with self.assertRaises(ValueError):
            score(d)

    def test_judges_only_see_disputes_and_claude_only_breaks_ties(self):
        d = dict(reference="FQE", strata="WSA", plain="QQR", peer="FQR",
                 enhanced="FQE", muse="FQE", claude="F-E", codex="E-E")
        metrics = score(d)
        self.assertEqual(metrics["peer"]["after_claude"]["unsafe"], 1)
        self.assertEqual(metrics["muse"]["after_claude"]["unsafe"], 0)
        d["claude"] = "FQE"
        with self.assertRaises(ValueError):
            score(d)
