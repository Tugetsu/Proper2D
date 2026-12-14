# Open questions for the owner

Answers move to DECISIONS.md.

## Phase 15 (owner test notes 2026-12-14)

1. Selection box of a part (and other selections): which drag is the default on a side
   handle, and which key switches?
   - a) Default keeps the proportions (even scale); Alt or Shift held lets the side
     handles change the proportions or skew.
   - b) Default changes the proportions; Shift held keeps them (as now for drawn
     objects, where Shift keeps the aspect ratio).
   Ctrl always turns snapping off. Note for the build: if a part instance stores only an
   even scale, a non-uniform one is a .p2d format change (version bump and migration).
