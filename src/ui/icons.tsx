// SVG icons from assets/icons (original drawings, GPL-3.0-or-later), inlined so they
// take the text color (stroke="currentColor").

const RAW = import.meta.glob<string>('../../assets/icons/*.svg', { query: '?raw', import: 'default', eager: true });

const ICONS = new Map<string, string>();
for (const [path, svg] of Object.entries(RAW)) {
    const name = /([^/]+)\.svg$/.exec(path)?.[1];
    if (name) ICONS.set(name, svg);
}

export function hasIcon(name: string): boolean {
    return ICONS.has(name);
}

export function Icon({ name }: { name: string }) {
    const svg = ICONS.get(name);
    if (!svg) return <span class="icon icon-missing">{name.slice(0, 2)}</span>;
    // Own asset files only, never user content.
    return <span class="icon" dangerouslySetInnerHTML={{ __html: svg }} />;
}
