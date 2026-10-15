"""
Transcription of the school's printed 2026-27 timetable (photo, 04.06.2026).

Rows are teachers by their printed initials; each day is 8 periods separated
by '|'. '-' is free. A cell is a class ("10C"), optionally followed by an
activity code ("10C LIB"), or a combined group ("9A,9B") for the shared
physical-education periods in the SS/MV row.
"""
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"]

G = {
 "SG":  ["-|-|10C|-|-|10C LIB|10B|10A", "-|-|10B|10B|10A CC|10C|10A|10C", "-|-|10C|-|10A|10B|10B LIB|10A LIB", "-|-|10A|10A|-|10C|-|10B", "-|7B LIB|-|10C|7A EC|-|10A|10B"],
 "AS":  ["9B|-|-|10C|7A|9B|10C EC|7B", "10C|10C|7B|-|10C CC|-|9B|7A", "-|-|7A|7A|10C|10C|9B|7B", "7A|-|9B|9B|10C|-|7B|7B", "7A|7A|7B|9B|10C|7B|-|-"],
 "RR":  ["6A|-|9A|6A|6B|8A|6B EC|-", "6A|6A|-|8A|6B|6B LIB|9A|-", "6A|-|8A|8A|9A|-|6B|6B", "6A|-|-|8A|9A|9A|6B|8A", "9A|9A|6B|6B|8A|-|6A|-"],
 "VG":  ["10A|10A|-|-|8B|8B|9C|9D", "9D|9D|8B|-|9C|9C EC|-|10A", "8B|8B CC|9C|9C CC|-|10A|-|9D", "9C|9C|8B|-|10A|10A DR|9D|-", "10A|10A SEW|9D|9C|-|-|8A EC|8B"],
 "RB":  ["7A|7A|-|6B|6A|9D|-|6B CC", "-|-|6B|6B|7A|6A|6A|9D", "7A|6B|9D|9D|-|-|6A|7A LIB", "9D|9D|7A|-|6A|7B MI|-|6B", "6B|-|6A|6A CC|9D|9D LIB|7A|-"],
 "MS":  ["9A|6A|6A|10B|-|6B|-|10B CC", "9A|9A|6A|-|10B|10B EC|6B|-", "10B|10B|-|6B|-|6A|9A|9A", "10B|-|9A|-|6B|6B|6A|6A", "6A|6B|10B|10B|9A|-|-|6B"],
 "CSG": ["6B|6B|-|-|10C|6A|6A LIB|9A", "6B|6B MI|10C|6A|6A|-|-|9A", "9A|-|6A|-|7B EC|6B|10C|6A EC", "6B|9A|-|10C MI|-|6A|10C MI|9A", "10C|10C|9A|-|6A|-|6B|9A"],
 "SV":  ["-|-|10A|10A|10B|10B MI|8B|9B", "10A|10A|-|-|8B|8B|10B|9B", "9B|9B LIB|-|-|8B|8B|10A|10B", "-|8B|10B|10B|9B|-|9B|10A", "10B|10B|10A|-|9B|9B|8B|-"],
 "SA":  ["-|-|10B|9B|9D|9A|9D|10C", "10B|9B|9A|9A|9D|-|10C|-", "10C|10C|10B|9A|9B|9D|9D|-", "10C|-|-|9A|9D|10B|10B|9B", "-|-|10C|9B|-|9A|10B|9B"],
 "PKD": ["9C|9C|-|7B|10A|10A EC|-|7A", "7B|7B|10A|10A|-|7A|-|9C", "10A|10A|-|7B|7A|7A|9C|-", "7B|7A|-|-|9C|9C|10A|9D CC", "7B|-|9C|10A|10A MI|-|9C MI|7A"],
 "PS":  ["10B|10B|7A|8A CC|-|7B|9B|-", "9B|10B|7A|7B|-|9B EC|-|10B SE", "-|7B CC|9B|10B|10B DR|7B|7A|-", "9B|9B|7B|-|10B|-|7A|7A", "-|9B|-|7A MI|10B|7A|7B|7B"],
 "AA":  ["9D|9D|8B|8B|8A|-|8A|-", "8A|8A|9D|9D|8A|-|9D EC|8B", "-|8A|-|-|9D|9D|8A|8B", "-|-|8A|9D|8A|8B|8A|-", "8A|8A|-|-|8B|8B|9D|8A"],
 "DV":  ["10C|10C|7B|7A|7B|-|-|9C", "7A|7A|-|10C|7B|7B|9C|-", "7B|7A|-|10C|9C|9C|-|10C DR", "-|7B|10C|9C|7A|7A|-|10C", "9C|9C|7A|7B|-|-|10C|10C SE"],
 "MR":  ["8B T|8A|8A LIB|9D|9C|9C LIB|-|-", "8B|-|9C|9C|-|9D|8B MI|8A", "9C|9D|8B|-|8A|8A|-|8A MI", "-|8A|6A MI|8B|-|9D|8B LIB|9C", "9D|9D|8B|8B|9C|8A|-|-"],
 "MV":  ["8A SS|8B|6B|9C|-|-|10A|-", "9C|9C|-|8B|-|10A|8A|6B", "8A|-|10A|10A|6B|-|8B|9C", "10A|-|6B|6B|8B|8A|9C|-", "8B|8B|8A|8A|6B|9C|-|10A"],
 "MM":  ["7B|7B|9B|-|-|7A CC|9A|6A", "-|-|9B|9B MI|9A|9A LIB|7B|6A", "-|9A|9A T|9B|6A|9A MI|7B|9B CC", "9A|-|-|6A|7B|9B|9A CC|8B EC", "9B|6A|9B|9A|7B|-|-|6A"],
 "SS/MV": ["-|-|-|-|9A,9B|-|7A,7B|8A,8B", "-|-|-|-|-|-|-|-", "-|-|-|-|-|-|-|-", "8A,8B|10A,10B,10C,6A,6B|9C,9D|7A,7B|-|-|-|-", "-|-|-|-|-|10A,10B,10C,6A,6B|9A,9B|9C,9D"],
 "PG":  ["-|9A|9C|-|-|-|-|-", "-|-|-|-|9B|8A|7A|7B", "9D|6A|6B|8B|-|-|-|-", "-|-|-|-|-|-|-|-", "-|-|-|-|-|-|-|-"],
 "PR":  ["-|9B|9D|9A|-|-|-|-", "-|8B|8A|7A|-|-|-|-", "6B|9C|7B|6A|-|-|-|-", "-|-|-|-|-|-|-|-", "-|-|-|-|-|-|-|-"],
}

def parse(cell):
    """-> (classes, activity) or None for a free period."""
    cell = cell.strip()
    if cell == "-":
        return None
    parts = cell.split(" ", 1)
    classes = [c.strip() for c in parts[0].split(",") if c.strip()]
    return classes, (parts[1].strip() if len(parts) > 1 else None)

# teacher -> day -> period(1..8) -> (classes, activity) | None
GRID = {t: [[parse(c) for c in day.split("|")] for day in days] for t, days in G.items()}
for t, days in GRID.items():
    assert len(days) == 5 and all(len(d) == 8 for d in days), t
