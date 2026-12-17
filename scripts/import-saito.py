"""Refresh the offline tactic catalog from a Saito checkout (Python 3.11+)."""
import json
import re
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONTENT = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT.parent / "saito") / "content"


def by_number(path, section=None):
    with path.open("rb") as f:
        entries = tomllib.load(f)
    if section:
        entries = entries[section]
    return {number: key for key, number in entries.items()}


def patch_cards(game, directory):
    if game == "bn3":
        return {}
    names = by_number(directory / "compat/patch-cards.toml", "cards" if game == "bn4" else None)
    variants = {"136-D001-P": "protoman", "136-D001-C": "colonel",
                "136-D001-G": "gregar", "136-D001-F": "falzar"}
    cards = {}
    for card in json.loads((ROOT / f"data/{game}-modcards.json").read_text()):
        id_ = card["id"]
        if game == "bn4":
            # Fullcust's list interleaves the two waves of Soul cards. Saito
            # numbers printed cards 001–120, G001–G012, then the promo 000.
            code = id_.removeprefix("134-")
            number = 120 + int(code[1:]) if code.startswith("G") else (int(code) or 133)
            key = names[number]
            source = directory / "patch_cards" / key.replace("-", "_") / "init.luau"
            slot = re.search(r"slot = cards.SLOT_(0[A-F])", source.read_text())[1]
            cards[id_] = {"card": key, "slot": int(slot, 16) - 10}
        else:
            key = names[card["cardNo"]]
            cards[id_] = {"card": key}
            if key == "bass-cross-megaman":
                cards[id_]["variant"] = variants[id_]
    return cards


catalog = {}
for n in range(3, 7):
    game = f"bn{n}"
    directory = CONTENT / f"exe{n}"
    programs = by_number(directory / "compat/navicust.toml", "programs")
    ids = {p["id"] for p in json.loads((ROOT / f"data/{game}.json").read_text())["parts"]}
    builds = (directory / "rules/builds.luau").read_text()
    folder = [{"chip": chip, "code": code} for chip, code in
              re.findall(r'\{ chip = "([^"]+)", code = "([^"]+)" \}', builds)]
    if len(folder) != 30:
        raise ValueError(f"Expected 30 chips for {game}")
    catalog[game] = {
        "programs": {i: programs[i] for i in sorted(ids)},
        "cards": patch_cards(game, directory),
        "folder": folder,
    }

# Keep one record per line for reviewing catalog updates.
text = json.dumps(catalog, indent=2)
text = re.sub(r'\{\n +"(card|chip)": [^{}]+?\n +\}', lambda m: json.dumps(json.loads(m[0])), text)
(ROOT / "data/saito.json").write_text(text + "\n")
