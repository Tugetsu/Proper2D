# Open questions for the owner (Phase 2)

Collected while working without interruption (owner request 2026-12-11: "gather all
questions for later"). Each item says what was done meanwhile; that choice is also in
DECISIONS.md and can be changed. Answers move to DECISIONS.md.

## Solver and constraints

1. **Second solver pass.** SPEC 7.3 says every committed change is solved twice (the
   second pass analyzes DOF / redundancy at the solved state). Two passes took about
   55 ms for a 500-constraint subsystem (budget 50 ms). Done meanwhile: the second pass
   runs only when the first one reports a conflict, redundancy or a non-success status
   (about 43 ms). OK, or keep two passes always (and relax the budget)?
2. **Fixing already constrained geometry.** "Fix entity" on a line that already has a
   horizontal constraint is refused as redundant (the horizontal becomes superfluous).
   FreeCAD behaves the same. Alternative: allow it and silently ignore / remove the
   now-redundant constraint. Which one?
3. **Dimension on determined geometry.** When a new dimension would over-constrain, it is
   added as a reference dimension (shown in parentheses) with a message, instead of being
   refused. OK?
4. **Line-line distance** implies parallel lines (a parallel constraint is added inside
   the dimension unless one already exists). It can only be created for lines within 1
   degree of parallel. OK?
5. **Coincident direction.** With the Coincident tool the first picked point moves onto
   the second one. OK?
6. **Initial dimension value** is the measured value rounded to the drawing's decimals,
   so the geometry may move by less than one display digit. OK, or keep full precision?

## Interaction

7. **Point picking.** Constraint tools ask for points and entities one by one (click near a
   node = point, on the entity = entity). The selection itself holds only entities. When
   the selection already fits (e.g. two lines selected + Parallel), the command applies at
   once. Is this enough, or should nodes be selectable as well (e.g. click a node of a
   selected entity to select the point)?
8. **Command codes.** Constraints use K + letter (KC coincident, KO on object, KH, KV, KP
   parallel, KN perpendicular, KT tangent, KE equal, KM midpoint, KS symmetric, KF fix
   point, KX fix entity, KD toggle driving/reference). Dimensions use QCAD-like D codes
   (DA distance, DH, DV, DP point-line, DL line-line, DR radius, DD diameter, DN angle).
   OK?
9. **Auto "point on object".** A new end point that lies on an existing entity gets a
   point-on-object constraint, also when it got there by grid snap or typed coordinates
   (not only by the "on entity" snap). OK, or only for on-entity / intersection snaps?

## Files

10. **Format version.** Constraints were added to `.p2d` format version 1 (no release has
    been made yet, the roadmap allows this). Older v1 files (with `"constraints": []`)
    still read. OK?
