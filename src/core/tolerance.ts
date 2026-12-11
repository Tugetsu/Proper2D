// All numeric tolerances of Proper2D. No magic epsilons elsewhere (see CLAUDE.md).
// Lengths are in mm, angles in radians.

// Numbers in .p2d files are rounded to this step (SPEC 15): 9 decimals.
export const FILE_DECIMALS = 9;
export const FILE_NUMBER_STEP = 1e-9;

// Two coordinates closer than this are the same point (geometry tests and comparisons).
export const POINT_EQ = 1e-9;

// Cross products / determinants below this (relative to the operand lengths) mean parallel.
export const PARALLEL_EQ = 1e-12;

// Angles closer than this are equal (arc range tests, sweep of a full circle).
export const ANGLE_EQ = 1e-12;

// Accepted residual when checking a solved constraint in tests (solver convergence is ~1e-10).
export const SOLVE_CHECK = 1e-6;

// Smallest length a draw tool accepts (zero-length lines, zero radius are rejected).
export const MIN_LENGTH = 1e-9;

// DXF import: values written with fewer digits than ours; compare imported numbers with this.
export const DXF_EQ = 1e-9;

// Relative tolerance for comparing computed spacings and ratios (float noise).
export const REL_EQ = 1e-12;

// Pick radius in screen pixels for selecting entities with a click.
// Allowed snap radius setting (screen pixels).
export const SNAP_RADIUS_MIN_PX = 2;
export const SNAP_RADIUS_MAX_PX = 50;

export const PICK_RADIUS_PX = 6;

// Mouse movement in screen pixels below which a press-release counts as a click.
export const CLICK_SLOP_PX = 3;
