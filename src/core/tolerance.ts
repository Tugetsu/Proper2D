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

// Allowed snap radius setting (screen pixels).
export const SNAP_RADIUS_MIN_PX = 2;
export const SNAP_RADIUS_MAX_PX = 50;

// Pick radius in screen pixels for selecting entities with a click.
export const PICK_RADIUS_PX = 6;

// End points closer than this count as connected (double-click chain selection) when
// they are not the same solver point; covers imported geometry written with rounding.
export const CONNECT_EQ = 1e-6;

// Display precision range (decimals shown in the UI).
export const PRECISION_MIN = 0;
export const PRECISION_MAX = 8;

// Mouse movement in screen pixels below which a press-release counts as a click.
export const CLICK_SLOP_PX = 3;

// Auto-constraints while drawing: a new line within this angle of horizontal/vertical
// gets a horizontal/vertical constraint (SPEC 7.3: 3 deg).
export const AUTO_HV_ANGLE = 3 * Math.PI / 180;

// Auto-constraints: a new end point this close to an existing point is merged with it,
// this close to an entity is put on it (snapped points are exact; typed ones may round).
export const AUTO_COINCIDENT_EQ = 1e-6;

// Line-line distance needs lines this close to parallel when it is created.
export const LLDIST_PARALLEL_ANGLE = 1 * Math.PI / 180;

// Solved values closer than this to the stored ones are not written back (keeps undo
// entries small and avoids float noise churn).
export const SOLVE_WRITE_EQ = 1e-12;

// Transform classification (unitless matrix entries): rotation/mirror detection, axis
// alignment, identity.
export const TRANSFORM_EPS = 1e-9;

// A constraint between fixed points is broken when solving it alone (points free) moves
// a point farther than this (mm).
export const FROZEN_EQ = 1e-7;

// Simplify polyline (OS): largest distance of a removed vertex from the merged line, and
// center / radius difference of merged arc segments, mm.
export const SIMPLIFY_EQ = 1e-6;

// Boolean operations (Phase 12), relative to the size of the shapes: pieces closer than
// BOOL_ON_REL lie on each other, the inside test samples BOOL_SIDE_REL off a piece, and
// ends closer than BOOL_SNAP_REL are the same point. BOOL_APPROX is the default for
// approximating ellipses, splines and Bezier segments by lines (mm).
export const BOOL_ON_REL = 1e-8;
export const BOOL_SIDE_REL = 1e-6;
export const BOOL_SNAP_REL = 1e-9;
export const BOOL_APPROX = 0.01;

// Closed groups (Phase 13): a change moved a group as a whole (its frame turns with it)
// when the best rigid fit of its points leaves no point farther than this from its new
// place (mm); smaller frame turns than FRAME_ROT_EQ (radians) are ignored.
export const FRAME_FIT_EQ = 1e-6;
export const FRAME_ROT_EQ = 1e-12;

// Moving objects (Phase 16): a moved point has reached its place, and a size or place that
// differs by more than this is told to the user (mm).
export const MOVE_EQ = 1e-6;
export const STOP_EQ = 1e-3;

// Simplify with an allowance (owner 2026-12-18): points of the old path closer than this are one,
// and the part of the allowance used for cutting old arcs and curves into points.
export const FIT_DUP_EQ = 1e-6;
export const FIT_FLAT_PART = 0.1;

// A polyline arc segment whose center is this much (relative to its radius, at least 1 mm) nearer
// one end than the other has had an end moved: its center follows (polylines without constraints).
export const ARC_FOLLOW_EQ = 1e-7;
