# Open questions for the owner

Answers move to DECISIONS.md. The Phase 2 round (answered 2026-12-12) is recorded there.

## Phase 2 follow-ups

1. **Midpoint of a line as a dimension reference.** Line ends, arc ends and centers can
   be picked for dimensions now. A line's midpoint is not a solver point, so it needs a
   new reference kind in the constraint records (for example `{"line": 5, "at": "mid"}`).
   Planned for Phase 5 (with the polyline and reference work). Earlier?
2. **Vertical on an exactly horizontal line** (and similar switches): the new constraint
   wins and the solver turns the line about its middle (length kept, position moves).
   Alternatively it could turn about the first point. Which feels right?
3. **Key hints.** Typing any first letter (K, D, P, L, C, ...) shows the commands
   starting with it at the bottom left of the drawing. OK to show it for every prefix,
   or only K, D and P?
4. **Distance on one circle** gives a diameter, on an arc a radius. OK?
