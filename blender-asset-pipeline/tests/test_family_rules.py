"""data/families.toml: params that encode what a board picture shows (cushion counts, buttons)."""

import tomllib
import unittest
from pathlib import Path

from catalog.catalogue import FamilyRules

RULES = FamilyRules.from_dict(tomllib.loads((Path(__file__).resolve().parents[1] / "data" / "families.toml")
                                            .read_text(encoding="utf-8")))


def params(name, section="SOFAS", board="Office Lounge Seating Reference Board.png"):
    return RULES.classify(name, section, board)["params"]


class SofaCushionTest(unittest.TestCase):
    def cushions(self, name, **kw):
        p = params(name, **kw)
        return int(p.get("cushions", p.get("seats", 2)))

    def test_three_seater_has_two_wide_cushions_as_on_its_board(self):
        self.assertEqual(params("3 Seater Sofa")["seats"], 3)
        self.assertEqual(self.cushions("3 Seater Sofa"), 2)

    def test_modular_straight_sofa_keeps_three_cushions(self):
        self.assertEqual(self.cushions("Modular Sofa (Straight)"), 3)

    def test_meeting_board_two_seater_has_plain_backs(self):
        self.assertIs(params("Sofa (2 Seater)", section="LOUNGE")["buttons"], False)
        self.assertNotIn("buttons", params("2 Seater Sofa"))


if __name__ == "__main__":
    unittest.main()
