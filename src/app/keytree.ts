// Key tree (owner idea 2026-12-14, Phase 14; grouping in docs/KEYTREE.md, approved by the
// owner): on the canvas a letter opens a group, the next letters go down, a leaf runs its
// command (M T R = rotate). The letters are fixed (owner); this table must match
// docs/KEYTREE.md (tests/unit/keytree14.test.ts checks both ways). No DOM.

export interface KeyLeaf {
    readonly key: string; // One upper-case letter or digit
    readonly label: string;
    readonly cmd: string; // Editor command id
}

export interface KeyGroup {
    readonly key: string;
    readonly label: string;
    readonly items: readonly KeyNode[];
}

export type KeyNode = KeyLeaf | KeyGroup;

export function isGroup(n: KeyNode): n is KeyGroup {
    return 'items' in n;
}

export const KEY_TREE: KeyGroup = { key: '', label: 'Commands', items: [
    { key: 'D', label: 'Draw', items: [
        { key: 'P', label: 'Point', cmd: 'po' },
        { key: 'L', label: 'Line', items: [
            { key: 'L', label: '2 points', cmd: 'li' },
            { key: 'H', label: 'Horizontal', cmd: 'lh' },
            { key: 'V', label: 'Vertical', cmd: 'lv' },
            { key: 'A', label: 'Angle', cmd: 'la' },
            { key: 'B', label: 'Bisector', cmd: 'lb' },
            { key: 'P', label: 'Parallel with distance', cmd: 'lp' },
            { key: 'T', label: 'Parallel through point', cmd: 'lg' },
            { key: 'N', label: 'Tangent point-circle', cmd: 'lt1' },
            { key: 'C', label: 'Tangent two circles', cmd: 'lt2' },
            { key: 'O', label: 'Orthogonal / tangent', cmd: 'ln' },
            { key: 'R', label: 'Relative angle', cmd: 'lr' },
            { key: 'G', label: 'Orthogonal', cmd: 'lo' },
        ] },
        { key: 'A', label: 'Arc', items: [
            { key: 'C', label: 'Center, point, angles', cmd: 'ar' },
            { key: '3', label: 'Three points', cmd: 'a3' },
            { key: 'R', label: '2 points and radius', cmd: 'ad' },
            { key: 'A', label: '2 points and angle', cmd: 'a2' },
            { key: 'L', label: '2 points and length', cmd: 'al' },
            { key: 'H', label: '2 points and height', cmd: 'ah' },
            { key: 'D', label: 'Concentric with distance', cmd: 'ao' },
            { key: 'P', label: 'Concentric through point', cmd: 'ag' },
            { key: 'N', label: 'Tangentially connected', cmd: 'an' },
            { key: 'T', label: 'Tangent, point, radius', cmd: 'at' },
        ] },
        { key: 'C', label: 'Circle', items: [
            { key: 'C', label: 'Center, point', cmd: 'ci' },
            { key: 'R', label: 'Center, radius', cmd: 'cr' },
            { key: 'D', label: 'Center, diameter', cmd: 'ca' },
            { key: '2', label: 'Two points', cmd: 'c2' },
            { key: '3', label: 'Three points', cmd: 'c3' },
            { key: 'A', label: '2 points and radius', cmd: 'cd' },
            { key: 'O', label: 'Concentric with distance', cmd: 'cc' },
            { key: 'P', label: 'Concentric through point', cmd: 'cg' },
            { key: 'T', label: 'Tangent', items: [
                { key: 'P', label: 'Tangent and 2 points', cmd: 'ct1' },
                { key: 'R', label: 'Tangent, point, radius', cmd: 'ctp' },
                { key: 'T', label: '2 tangents and point', cmd: 'ct2' },
                { key: 'D', label: '2 tangents and radius', cmd: 'ctr' },
                { key: '3', label: 'Three tangents', cmd: 'ct3' },
            ] },
        ] },
        { key: 'S', label: 'Shape', items: [
            { key: 'R', label: 'Rectangle', cmd: 're' },
            { key: 'S', label: 'Rectangle with size', cmd: 'rs' },
            { key: '3', label: 'Rectangle 3 points', cmd: 'r3' },
            { key: 'P', label: 'Polygon center, corner', cmd: 'pg1' },
            { key: 'C', label: 'Polygon 2 corners of a side', cmd: 'pg2' },
            { key: 'E', label: 'Polygon center, side', cmd: 'pg3' },
            { key: 'D', label: 'Polygon side, side', cmd: 'pg4' },
            { key: 'T', label: 'Star', cmd: 'pt' },
        ] },
        { key: 'Y', label: 'Polyline', cmd: 'py' },
        { key: 'E', label: 'Ellipse', items: [
            { key: 'P', label: 'Center, point, ratio', cmd: 'ep' },
            { key: 'A', label: 'Ellipse arc', cmd: 'ea' },
            { key: 'R', label: 'With radii', cmd: 'ei' },
            { key: 'D', label: 'With diameters', cmd: 'ed' },
        ] },
        { key: 'U', label: 'Curve', items: [
            { key: 'C', label: 'Spline control points', cmd: 'sp' },
            { key: 'F', label: 'Spline fit points', cmd: 'sl' },
            { key: 'B', label: 'Bezier pen', cmd: 'bp' },
            { key: 'I', label: 'Insert fit point', cmd: 'ni' },
            { key: 'A', label: 'Append fit point', cmd: 'na' },
            { key: 'R', label: 'Remove fit point', cmd: 'nr' },
            { key: 'S', label: 'Simplify spline', cmd: 'np' },
        ] },
        { key: 'T', label: 'Text', items: [
            { key: 'T', label: 'Text', cmd: 'te' },
            { key: 'E', label: 'Edit text', cmd: 'mt' },
            { key: 'C', label: 'Text to curves', cmd: 'xp' },
            { key: 'F', label: 'Load font file', cmd: 'lf' },
            { key: 'S', label: 'Load system font', cmd: 'fy' },
        ] },
        { key: 'I', label: 'Image', items: [
            { key: 'I', label: 'Insert image', cmd: 'im' },
            { key: 'S', label: 'Scale by two points', cmd: 'imagescale' },
            { key: 'T', label: 'Trace image', cmd: 'imagetrace' },
            { key: 'M', label: 'Set up manual tracing', cmd: 'imagetracing' },
            { key: 'U', label: 'Unlock images', cmd: 'imageunlock' },
        ] },
    ] },
    { key: 'M', label: 'Modify', items: [
        { key: 'T', label: 'Transform', items: [
            { key: 'M', label: 'Move / copy', cmd: 'mv' },
            { key: 'R', label: 'Rotate', cmd: 'ro' },
            { key: 'S', label: 'Scale', cmd: 'sz' },
            { key: 'F', label: 'Scale by factors', cmd: 'scaleby' },
            { key: 'I', label: 'Mirror', cmd: 'mi' },
            { key: 'H', label: 'Flip horizontal', cmd: 'fh' },
            { key: 'V', label: 'Flip vertical', cmd: 'fv' },
            { key: 'L', label: 'Rotate 90 counterclockwise', cmd: 'rot+' },
            { key: 'K', label: 'Rotate 90 clockwise', cmd: 'rot-' },
            { key: 'O', label: 'Move and rotate', cmd: 'mr' },
            { key: '2', label: 'Rotate two', cmd: 'r2' },
        ] },
        { key: 'A', label: 'Align', items: [
            { key: 'L', label: 'Left', cmd: 'align-left' },
            { key: 'C', label: 'Horizontal centers', cmd: 'align-hcenter' },
            { key: 'R', label: 'Right', cmd: 'align-right' },
            { key: 'T', label: 'Top', cmd: 'align-top' },
            { key: 'M', label: 'Vertical centers', cmd: 'align-vcenter' },
            { key: 'B', label: 'Bottom', cmd: 'align-bottom' },
            { key: 'S', label: 'To last selected on / off', cmd: 'alignlast' },
            { key: 'H', label: 'Distribute horizontally', cmd: 'dist-h' },
            { key: 'V', label: 'Distribute vertically', cmd: 'dist-v' },
            { key: 'E', label: 'Align reference points', cmd: 'ae' },
            { key: 'A', label: 'Align...', cmd: 'ma' },
        ] },
        { key: 'C', label: 'Copy', items: [
            { key: 'D', label: 'Duplicate', cmd: 'duplicate' },
            { key: 'G', label: 'Grid array', cmd: 'ay' },
            { key: 'C', label: 'Circular array', cmd: 'ac' },
        ] },
        { key: 'O', label: 'Offset', items: [
            { key: 'D', label: 'With distance', cmd: 'of' },
            { key: 'P', label: 'Through point', cmd: 'oh' },
        ] },
        { key: 'K', label: 'Cut', items: [
            { key: 'T', label: 'Trim', cmd: 'rm' },
            { key: 'B', label: 'Trim both', cmd: 'tm' },
            { key: 'L', label: 'Lengthen / shorten', cmd: 'le' },
            { key: 'F', label: 'Auto trim', cmd: 'ax' },
            { key: 'D', label: 'Divide', cmd: 'di' },
            { key: 'S', label: 'Split at intersections', cmd: 'ms' },
            { key: 'G', label: 'Break out segment', cmd: 'd2' },
            { key: 'M', label: 'Break out manual', cmd: 'b2' },
            { key: 'P', label: 'Break out gap', cmd: 'd3' },
            { key: 'C', label: 'Clip to rectangle', cmd: 'clr' },
            { key: 'H', label: 'Stretch', cmd: 'ss' },
        ] },
        { key: 'F', label: 'Fillet', items: [
            { key: 'R', label: 'Round', cmd: 'rn' },
            { key: 'C', label: 'Chamfer', cmd: 'ch' },
        ] },
        { key: 'P', label: 'Polyline', items: [
            { key: 'J', label: 'Join / weld', cmd: 'oc' },
            { key: 'F', label: 'From segments', cmd: 'og' },
            { key: 'X', label: 'Explode', cmd: 'xp' },
            { key: 'R', label: 'Reverse', cmd: 'rv' },
            { key: 'I', label: 'Insert node', cmd: 'oa' },
            { key: 'A', label: 'Append node', cmd: 'op' },
            { key: 'D', label: 'Delete node', cmd: 'od' },
            { key: 'B', label: 'Delete nodes between', cmd: 'ob' },
            { key: 'T', label: 'Trim segments', cmd: 'ot' },
            { key: 'S', label: 'Relocate start point', cmd: 'or' },
            { key: 'C', label: 'Change segment type', cmd: 'ox' },
            { key: 'L', label: 'Arc segments to lines', cmd: 'arclines' },
            { key: 'M', label: 'Simplify', cmd: 'os' },
            { key: 'O', label: 'Close', cmd: 'oe' },
            { key: 'N', label: 'Open', cmd: 'oj' },
        ] },
        { key: 'B', label: 'Boolean operations', cmd: 'ow' },
        { key: 'R', label: 'Draw order', items: [
            { key: 'F', label: 'Bring to front', cmd: 'mf' },
            { key: 'B', label: 'Send to back', cmd: 'mb' },
        ] },
        { key: 'Y', label: 'Property painter', cmd: 'pi' },
        { key: 'U', label: 'Clean up', items: [
            { key: 'D', label: 'Detect duplicates', cmd: 'md' },
            { key: 'Z', label: 'Detect zero-length', cmd: 'mz' },
        ] },
        { key: 'E', label: 'Erase', cmd: 'er' },
    ] },
    { key: 'C', label: 'Constrain and dimension', items: [
        { key: 'G', label: 'Geometric', items: [
            { key: 'C', label: 'Coincident', cmd: 'kc' },
            { key: 'O', label: 'Point on object', cmd: 'ko' },
            { key: 'H', label: 'Horizontal', cmd: 'kh' },
            { key: 'V', label: 'Vertical', cmd: 'kv' },
            { key: 'P', label: 'Parallel', cmd: 'kp' },
            { key: 'N', label: 'Perpendicular', cmd: 'kn' },
            { key: 'T', label: 'Tangent', cmd: 'kt' },
            { key: 'S', label: 'Smooth joint', cmd: 'kg' },
            { key: 'E', label: 'Equal', cmd: 'ke' },
            { key: 'M', label: 'Midpoint', cmd: 'km' },
            { key: 'Y', label: 'Symmetric', cmd: 'ks' },
            { key: 'F', label: 'Fix point', cmd: 'kf' },
            { key: 'X', label: 'Fix entity', cmd: 'kx' },
        ] },
        { key: 'D', label: 'Dimension', items: [
            { key: 'S', label: 'Smart', cmd: 'd' },
            { key: 'D', label: 'Distance', cmd: 'da' },
            { key: 'H', label: 'Horizontal', cmd: 'dh' },
            { key: 'V', label: 'Vertical', cmd: 'dv' },
            { key: 'P', label: 'Point-line', cmd: 'dp' },
            { key: 'L', label: 'Line-line', cmd: 'dl' },
            { key: 'R', label: 'Radius', cmd: 'dr' },
            { key: 'I', label: 'Diameter', cmd: 'dd' },
            { key: 'A', label: 'Angle', cmd: 'dn' },
            { key: 'X', label: 'Angle from X axis', cmd: 'dx' },
            { key: 'C', label: 'Arc length', cmd: 'dc' },
            { key: 'Q', label: 'Area', cmd: 'dq' },
            { key: 'M', label: 'Measure only on / off', cmd: 'kd' },
            { key: 'Z', label: 'Reset label', cmd: 'dz' },
        ] },
        { key: 'A', label: 'Auto-constrain...', cmd: 'ka' },
        { key: 'W', label: 'While drawing', items: [
            { key: 'C', label: 'Coincident', cmd: 'xac' },
            { key: 'O', label: 'Point on object', cmd: 'xao' },
            { key: 'M', label: 'Midpoint', cmd: 'xam' },
            { key: 'H', label: 'Horizontal / vertical', cmd: 'xah' },
        ] },
    ] },
    { key: 'S', label: 'Select', items: [
        { key: 'A', label: 'All', cmd: 'ta' },
        { key: 'N', label: 'None', cmd: 'tn' },
        { key: 'I', label: 'Invert', cmd: 'ti' },
        { key: 'R', label: 'Rectangular area', cmd: 'tr' },
        { key: 'P', label: 'Polygon', cmd: 'tp' },
        { key: 'C', label: 'Contour', cmd: 'tc' },
        { key: 'X', label: 'Intersected', cmd: 'tx' },
        { key: 'L', label: 'By layer', cmd: 'tl' },
        { key: 'F', label: 'By color', cmd: 'tf' },
        { key: 'T', label: 'Same type', cmd: 'ty' },
        { key: 'S', label: 'Store', cmd: 'ts' },
        { key: 'U', label: 'Use stored', cmd: 'tu' },
    ] },
    { key: 'N', label: 'Snap', items: [
        { key: 'F', label: 'Free', cmd: 'sf' },
        { key: 'G', label: 'Grid', cmd: 'sg' },
        { key: 'E', label: 'End', cmd: 'se' },
        { key: 'M', label: 'Middle', cmd: 'sm' },
        { key: 'C', label: 'Center', cmd: 'sc' },
        { key: 'O', label: 'On entity', cmd: 'st' },
        { key: 'I', label: 'Intersection', cmd: 'si' },
        { key: 'P', label: 'Perpendicular', cmd: 'su' },
        { key: 'T', label: 'Tangential', cmd: 'sb' },
        { key: 'A', label: 'Auto', cmd: 'sa' },
        { key: 'R', label: 'Restriction', items: [
            { key: 'N', label: 'Off', cmd: 'en' },
            { key: 'O', label: 'Orthogonal', cmd: 'eo' },
            { key: 'H', label: 'Horizontal', cmd: 'eh' },
            { key: 'V', label: 'Vertical', cmd: 'ev' },
            { key: 'A', label: 'Angle / length', cmd: 'el' },
        ] },
        { key: 'U', label: 'Manual', items: [
            { key: 'R', label: 'Reference points', cmd: 'sr' },
            { key: 'D', label: 'Distance from end', cmd: 'sd' },
            { key: 'M', label: 'Middle manual', cmd: 'sn' },
            { key: 'H', label: 'Distance manual', cmd: 'sh' },
            { key: 'I', label: 'Intersection manual', cmd: 'sy' },
            { key: 'C', label: 'Coordinate', cmd: 'sx' },
            { key: 'P', label: 'Polar', cmd: 'so' },
            { key: 'X', label: 'X/Y from points', cmd: 'px' },
            { key: 'L', label: 'Lock snap', cmd: 'sq' },
            { key: 'S', label: 'Selection reference points', cmd: 'sk' },
        ] },
        { key: 'Z', label: 'Set relative zero', cmd: 'rz' },
        { key: 'K', label: 'Lock relative zero', cmd: 'rl' },
        { key: 'S', label: 'Snap radius', cmd: 'snapradius' },
    ] },
    { key: 'I', label: 'Info', items: [
        { key: 'P', label: 'Position', cmd: 'io' },
        { key: 'R', label: 'Position relative', cmd: 'iv' },
        { key: 'O', label: 'Polar position', cmd: 'il' },
        { key: 'Q', label: 'Polar relative', cmd: 'it' },
        { key: 'D', label: 'Distance point-point', cmd: 'ip' },
        { key: 'E', label: 'Distance entity-point', cmd: 'ie' },
        { key: 'N', label: 'Distance entity-entity', cmd: 'in' },
        { key: 'A', label: 'Angle', cmd: 'ia' },
        { key: 'L', label: 'Total length', cmd: 'is' },
        { key: 'G', label: 'Polygon area', cmd: 'ir' },
        { key: 'C', label: 'Circle / arc area', cmd: 'ic' },
        { key: 'Y', label: 'Polyline area', cmd: 'ii' },
    ] },
    { key: 'L', label: 'Layer', items: [
        { key: 'A', label: 'Add layer', cmd: 'ya' },
        { key: 'U', label: 'Add sublayer', cmd: 'yu' },
        { key: 'V', label: 'Toggle visibility', cmd: 'yv' },
        { key: 'F', label: 'Toggle freeze', cmd: 'yf' },
        { key: 'K', label: 'Toggle lock', cmd: 'yl' },
        { key: 'O', label: 'Show only current', cmd: 'yo' },
        { key: 'S', label: 'Show all', cmd: 'ys' },
        { key: 'H', label: 'Hide all', cmd: 'yh' },
        { key: 'Z', label: 'Freeze others', cmd: 'yz' },
        { key: 'T', label: 'Thaw all', cmd: 'yw' },
        { key: 'L', label: 'Lock others', cmd: 'yk' },
        { key: 'N', label: 'Unlock all', cmd: 'yn' },
        { key: 'X', label: 'Set parent', cmd: 'yx' },
        { key: 'D', label: 'Duplicate', cmd: 'yy' },
        { key: 'C', label: 'From selection', cmd: 'yt' },
        { key: 'P', label: 'Purge', cmd: 'yp' },
        { key: 'M', label: 'Layer states', cmd: 'ym' },
        { key: 'J', label: 'Move selection here', cmd: 'yj' },
        { key: 'B', label: 'Activate layer of entity', cmd: 'yb' },
        { key: 'E', label: 'Select entities of current layer', cmd: 'yc' },
        { key: 'R', label: 'Deselect them', cmd: 'yd' },
    ] },
    { key: 'G', label: 'Group', items: [
        { key: 'G', label: 'Group', cmd: 'group' },
        { key: 'U', label: 'Ungroup', cmd: 'ungroup' },
        { key: 'C', label: 'Close / open', cmd: 'closegroup' },
        { key: 'L', label: 'Leave', cmd: 'leavegroup' },
    ] },
    { key: 'P', label: 'Part', items: [
        { key: 'C', label: 'Create from selection', cmd: 'bc' },
        { key: 'I', label: 'Insert', cmd: 'bi' },
        { key: 'E', label: 'Edit', cmd: 'be' },
        { key: 'O', label: 'Edit in own view', cmd: 'partown' },
        { key: 'F', label: 'Finish editing', cmd: 'partfinish' },
        { key: 'X', label: 'Explode instance', cmd: 'xp' },
        { key: 'R', label: 'Properties / rename', cmd: 'br' },
        { key: 'D', label: 'Duplicate', cmd: 'bd' },
        { key: 'K', label: 'Delete part', cmd: 'bx' },
        { key: 'U', label: 'Purge unused', cmd: 'bu' },
        { key: 'L', label: 'Library', items: [
            { key: 'P', label: 'Panel', cmd: 'bl' },
            { key: 'E', label: 'Export part', cmd: 'libexport' },
            { key: 'I', label: 'Import part file', cmd: 'libimport' },
            { key: 'U', label: 'Update from library', cmd: 'libupdate' },
            { key: 'F', label: 'Folders', cmd: 'libfolders' },
            { key: 'Z', label: 'Export zip', cmd: 'libzipexport' },
            { key: 'Y', label: 'Import zip', cmd: 'libzipimport' },
        ] },
    ] },
    { key: 'V', label: 'View', items: [
        { key: 'I', label: 'Zoom in', cmd: 'zoomin' },
        { key: 'O', label: 'Zoom out', cmd: 'zoomout' },
        { key: 'E', label: 'Extents', cmd: 'za' },
        { key: 'S', label: 'Selection', cmd: 'zs' },
        { key: 'W', label: 'Window', cmd: 'zw' },
        { key: 'P', label: 'Previous', cmd: 'zv' },
        { key: 'G', label: 'Grid', cmd: 'gr' },
        { key: 'R', label: 'Cursor readout', cmd: 'readout' },
        { key: 'A', label: 'Panels', items: [
            { key: 'L', label: 'Layers', cmd: 'gy' },
            { key: 'P', label: 'Properties', cmd: 'gp' },
            { key: 'C', label: 'Constraints', cmd: 'gc' },
            { key: 'V', label: 'Parameters', cmd: 'gv' },
            { key: 'G', label: 'Groups', cmd: 'groupspanel' },
            { key: 'M', label: 'Command line', cmd: 'gm' },
            { key: 'S', label: 'Status bar', cmd: 'gs' },
            { key: 'B', label: 'Library', cmd: 'bl' },
        ] },
        { key: 'Y', label: 'Overlays', items: [
            { key: 'G', label: 'Constraint glyphs', cmd: 'gg' },
            { key: 'C', label: 'State colors', cmd: 'gd' },
            { key: 'D', label: 'Direction', cmd: 'vd' },
            { key: 'S', label: 'Start point', cmd: 'vs' },
            { key: 'O', label: 'Draw order', cmd: 'vo' },
        ] },
    ] },
    { key: 'F', label: 'File', items: [
        { key: 'N', label: 'New', cmd: 'new' },
        { key: 'O', label: 'Open', cmd: 'open' },
        { key: 'S', label: 'Save', cmd: 'save' },
        { key: 'A', label: 'Save as', cmd: 'saveas' },
        { key: 'R', label: 'Revert', cmd: 'revert' },
        { key: 'C', label: 'Recent files', cmd: 'recent' },
        { key: 'F', label: 'Show in file manager', cmd: 'reveal' },
        { key: 'W', label: 'Close', cmd: 'close' },
        { key: 'Q', label: 'Quit', cmd: 'quit' },
        { key: 'I', label: 'Import', items: [
            { key: 'D', label: 'DXF', cmd: 'importdxf' },
            { key: 'W', label: 'DWG', cmd: 'importdwg' },
            { key: 'S', label: 'SVG', cmd: 'importsvg' },
            { key: 'P', label: 'PDF', cmd: 'importpdf' },
        ] },
        { key: 'E', label: 'Export', items: [
            { key: 'D', label: 'DXF', cmd: 'exportdxf' },
            { key: 'S', label: 'SVG', cmd: 'exportsvg' },
            { key: 'P', label: 'PDF', cmd: 'exportpdf' },
            { key: 'N', label: 'PNG', cmd: 'exportpng' },
        ] },
    ] },
    { key: 'E', label: 'Edit', items: [
        { key: 'U', label: 'Undo', cmd: 'oo' },
        { key: 'R', label: 'Redo', cmd: 'uu' },
        { key: 'X', label: 'Cut', cmd: 'cut' },
        { key: 'C', label: 'Copy', cmd: 'cp' },
        { key: 'V', label: 'Paste', cmd: 'ps' },
        { key: 'D', label: 'Duplicate', cmd: 'duplicate' },
        { key: 'E', label: 'Delete', cmd: 'er' },
        { key: 'N', label: 'Convert drawing unit', cmd: 'cu' },
        { key: 'L', label: 'Linetype scale', cmd: 'ltscale' },
        { key: 'P', label: 'Preferences', items: [
            { key: 'D', label: 'Drawing', cmd: 'drawprefs' },
            { key: 'A', label: 'Application', cmd: 'prefs' },
            { key: 'K', label: 'Shortcuts', cmd: 'shortcuts' },
        ] },
    ] },
    { key: 'H', label: 'Help', items: [
        { key: 'C', label: 'Command codes', cmd: 'help' },
        { key: 'K', label: 'Key tree', cmd: 'keytree' },
        { key: 'U', label: 'Check for updates', cmd: 'update' },
        { key: 'A', label: 'About', cmd: 'about' },
    ] }
] };

// Node at a path of keys ([] = the top level), or null.
export function nodeAt(path: readonly string[], root: KeyGroup = KEY_TREE): KeyNode | null {
    let n: KeyNode = root;
    for (const k of path) {
        if (!isGroup(n)) return null;
        const next: KeyNode | undefined = n.items.find((c) => c.key === k.toUpperCase());
        if (!next) return null;
        n = next;
    }
    return n;
}

// A label split at its key for underlining: at a word start if there is one, else
// anywhere, else the key is added at the end ("2 points (L)").
export function mnemonic(label: string, key: string): { pre: string; key: string; post: string } {
    const up = label.toUpperCase();
    let i = -1;
    for (let k = up.indexOf(key); k >= 0; k = up.indexOf(key, k + 1)) {
        if (i < 0) i = k;
        if (k === 0 || !/[A-Z0-9]/.test(up[k - 1] ?? '')) {
            i = k;
            break;
        }
    }
    if (i < 0) return { pre: label + ' (', key, post: ')' };
    return { pre: label.slice(0, i), key: label.slice(i, i + key.length), post: label.slice(i + key.length) };
}

// Labels of the groups along a path ("Modify > Transform").
export function pathLabel(path: readonly string[], root: KeyGroup = KEY_TREE): string {
    const out: string[] = [];
    let n: KeyNode = root;
    for (const k of path) {
        if (!isGroup(n)) break;
        const next: KeyNode | undefined = n.items.find((c) => c.key === k.toUpperCase());
        if (!next) break;
        out.push(next.label);
        n = next;
    }
    return out.join(' > ');
}

// Every leaf with its key path, depth first in table order.
export function keyLeaves(root: KeyGroup = KEY_TREE): { path: string[]; leaf: KeyLeaf }[] {
    const out: { path: string[]; leaf: KeyLeaf }[] = [];
    const walk = (g: KeyGroup, path: string[]): void => {
        for (const c of g.items) {
            if (isGroup(c)) walk(c, [...path, c.key]);
            else out.push({ path: [...path, c.key], leaf: c });
        }
    };
    walk(root, []);
    return out;
}

// First key path of a command ("MTR"), or null: shown in menus and the palette.
let pathCache: Map<string, string> | null = null;
export function keyPathOf(cmd: string): string | null {
    if (!pathCache) {
        pathCache = new Map();
        for (const { path, leaf } of keyLeaves()) if (!pathCache.has(leaf.cmd)) pathCache.set(leaf.cmd, path.join(''));
    }
    return pathCache.get(cmd) ?? null;
}
