// All numeric tolerances of Proper2D. No magic epsilons elsewhere (see CLAUDE.md).
// Lengths are in mm, angles in radians.

// Numbers in .p2d files are rounded to this step (SPEC 15).
export const FILE_NUMBER_STEP = 1e-9;

// Two coordinates closer than this are the same point (geometry tests and comparisons).
export const POINT_EQ = 1e-9;

// Accepted residual when checking a solved constraint in tests (solver convergence is ~1e-10).
export const SOLVE_CHECK = 1e-6;
