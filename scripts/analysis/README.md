# Existing timetable analysis

`existing-timetable.json` / `.py` — hand transcription of the school's printed
2026-27 timetable (photo dated 04.06.2026). Rows are teachers by their printed
initials; cells are classes, with an activity code (`LIB`, `EC`, `CC`, `MI`, …)
where one is printed, or a combined group (`9A,9B`) in the SS/MV row.

Two cells clash on the printed sheet itself (9B Fri P4; 9D Wed P6) — either the
school's own error or a misread letter; 502 of 504 cells are consistent.

The initials are **not** mapped to staff: RR, MR, MM and MV have no counterpart
in the teacher file, so the replay keys teachers by initials.

    npx tsx scripts/replay-existing.ts
