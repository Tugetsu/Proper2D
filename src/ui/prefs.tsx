// Preferences dialog (SPEC 18, Phase 13): Application, Drawing and Shortcuts tabs. The form
// logic and checks are in src/app/prefsCmds.ts; this file is the view.

import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { BROWSER_KEPT, comboOf, defaultKeyMap, FIXED_KEYS, reservedCombo } from '../app/keymap';
import { applyPrefsForm, formProblem, prefsForm, unitPlan, type PrefsForm, type PrefsTab } from '../app/prefsCmds';
import {
    AUTOSAVE_CHOICES, DEFAULT_THEME, ICON_SIZES, UI_SCALES, PNG_RES, THEME_KEYS, THEME_LABELS, type AppPrefs, type ExportDefaults,
} from '../app/prefs';
import { PRECISION_MAX, PRECISION_MIN, SNAP_RADIUS_MAX_PX, SNAP_RADIUS_MIN_PX } from '../core/tolerance';
import type { DisplayUnit } from '../core/types';
import { unitScale } from '../core/units';
import { PAGE_SIZES } from '../io/pdf/writer';
import { ask } from './dialog';

const TABS: { id: PrefsTab; label: string }[] = [
    { id: 'app', label: 'Application' }, { id: 'drawing', label: 'Drawing' }, { id: 'keys', label: 'Shortcuts' },
];

const AUTO_LABELS = { coincident: 'Coincident (end on end)', on: 'Point on entity', mid: 'Midpoint',
    hv: 'Horizontal / vertical' } as const;

const range = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);

function Num({ label, value, onSet, testid }: { label: string; value: number; onSet: (v: number) => void; testid: string }) {
    const [text, setText] = useState(String(value));
    useEffect(() => { setText(String(value)); }, [value]);
    return (
        <label class="dlg-field pref-row">{label}
            <input type="text" data-pref={testid} value={text} onInput={(e) => {
                const t = (e.target as HTMLInputElement).value;
                setText(t);
                const v = Number(t);
                onSet(t.trim() === '' || !Number.isFinite(v) ? NaN : v);
            }} />
        </label>
    );
}

function Choice<T extends string | number>({ label, value, options, onSet, testid }: { label: string; value: T;
    options: readonly { id: T; label: string }[]; onSet: (v: T) => void; testid: string }) {
    return (
        <label class="dlg-field pref-row">{label}
            <select data-pref={testid} value={String(value)} onChange={(e) => {
                const s = (e.target as HTMLSelectElement).value;
                const o = options.find((x) => String(x.id) === s);
                if (o) onSet(o.id);
            }}>
                {options.map((o) => <option key={String(o.id)} value={String(o.id)}>{o.label}</option>)}
            </select>
        </label>
    );
}

const opts = <T extends string | number>(xs: readonly T[], label: (x: T) => string = String): { id: T; label: string }[] =>
    xs.map((x) => ({ id: x, label: label(x) }));

function AppTab({ f, set }: { f: PrefsForm; set: (p: Partial<PrefsForm>) => void }) {
    const p = f.prefs;
    const setP = (x: Partial<AppPrefs>): void => { set({ prefs: { ...p, ...x } }); };
    const setX = (x: Partial<ExportDefaults>): void => { setP({ exports: { ...p.exports, ...x } }); };
    return (
        <div class="pref-body">
            <div class="pref-head">Input</div>
            <Choice label="Snap radius" testid="snapRadius" value={p.snapRadius}
                options={opts(range(SNAP_RADIUS_MIN_PX, SNAP_RADIUS_MAX_PX), (v) => v + ' px')} onSet={(v) => { setP({ snapRadius: v }); }} />
            <Num label="Join tolerance (mm)" testid="joinTol" value={p.joinTol} onSet={(v) => { setP({ joinTol: v }); }} />
            <div class="pref-head">Auto-constraints while drawing</div>
            {(Object.keys(AUTO_LABELS) as (keyof typeof AUTO_LABELS)[]).map((k) => (
                <label key={k} class="dlg-field pref-check">
                    <input type="checkbox" data-pref={'auto-' + k} checked={f.auto[k]}
                        onChange={(e) => { set({ auto: { ...f.auto, [k]: (e.target as HTMLInputElement).checked } }); }} />
                    {' ' + AUTO_LABELS[k]}
                </label>
            ))}
            <div class="pref-head">New drawings</div>
            <label class="dlg-field pref-check">
                <input type="checkbox" data-pref="axes" checked={p.axes}
                    onChange={(e) => { setP({ axes: (e.target as HTMLInputElement).checked }); }} />
                {' X and Y axes and origin'}
            </label>
            <div class="pref-head">Files</div>
            <label class="dlg-field pref-row">Author (smart text =.author)
                <input type="text" data-pref="author" maxLength={100} value={p.author}
                    onInput={(e) => { setP({ author: (e.target as HTMLInputElement).value }); }} />
            </label>
            <Choice label="Autosave" testid="autosaveMin" value={p.autosaveMin}
                options={opts(AUTOSAVE_CHOICES, (v) => (v === 0 ? 'Off' : 'Every ' + v + ' min'))} onSet={(v) => { setP({ autosaveMin: v }); }} />
            <Choice label="Inserted images go to" testid="imageLayer" value={p.imageLayer}
                options={[{ id: 'current', label: 'Current layer' }, { id: 'images', label: 'Layer "Images"' }]}
                onSet={(v) => { setP({ imageLayer: v }); }} />
            <div class="pref-head">Appearance</div>
            <Choice label="Interface size" testid="uiScale" value={p.uiScale} options={opts(UI_SCALES, (v) => v + ' %')}
                onSet={(v) => { setP({ uiScale: v }); }} />
            <Choice label="Icon size" testid="iconSize" value={p.iconSize} options={opts(ICON_SIZES, (v) => v + ' px')}
                onSet={(v) => { setP({ iconSize: v }); }} />
            {THEME_KEYS.map((k) => (
                <label key={k} class="dlg-field pref-row">{THEME_LABELS[k]}
                    <input type="color" data-pref={'theme-' + k} value={p.theme[k]}
                        onInput={(e) => { setP({ theme: { ...p.theme, [k]: (e.target as HTMLInputElement).value } }); }} />
                </label>
            ))}
            <div class="dlg-field"><button type="button" class="small" data-pref="theme-reset"
                onClick={() => { setP({ theme: { ...DEFAULT_THEME } }); }}>Default colors</button></div>
            <div class="pref-head">Export defaults</div>
            <Choice label="DXF version" testid="dxfVersion" value={p.exports.dxfVersion}
                options={[{ id: 'R2000', label: 'R2000' }, { id: 'R12', label: 'R12' }]} onSet={(v) => { setX({ dxfVersion: v }); }} />
            <Choice label="DXF splines and ellipses" testid="dxfCurves" value={p.exports.dxfCurves}
                options={[{ id: 'exact', label: 'As they are' }, { id: '0.01', label: 'Short lines 0.01 mm' },
                    { id: '0.05', label: 'Short lines 0.05 mm' }, { id: '0.1', label: 'Short lines 0.1 mm' }]}
                onSet={(v) => { setX({ dxfCurves: v }); }} />
            <Choice label="PDF page" testid="pdfPage" value={p.exports.pdfPage} options={opts(Object.keys(PAGE_SIZES))}
                onSet={(v) => { setX({ pdfPage: v }); }} />
            <Choice label="PDF orientation" testid="pdfOrient" value={p.exports.pdfOrient}
                options={[{ id: 'auto', label: 'Automatic' }, { id: 'portrait', label: 'Portrait' }, { id: 'landscape', label: 'Landscape' }]}
                onSet={(v) => { setX({ pdfOrient: v }); }} />
            <Choice label="PDF scale" testid="pdfScale" value={p.exports.pdfScale}
                options={[{ id: 'fit', label: 'Fit to page' }, { id: '1', label: '1:1' }]} onSet={(v) => { setX({ pdfScale: v }); }} />
            <Num label="PDF margin (mm)" testid="pdfMargin" value={p.exports.pdfMargin} onSet={(v) => { setX({ pdfMargin: v }); }} />
            <Choice label="PNG resolution" testid="pngRes" value={p.exports.pngRes}
                options={opts(PNG_RES, (r) => (r.startsWith('dpi') ? r.slice(3) + ' DPI' : r.slice(2) + ' px'))}
                onSet={(v) => { setX({ pngRes: v }); }} />
            <Choice label="PNG background" testid="pngBg" value={p.exports.pngBg}
                options={[{ id: 'white', label: 'White' }, { id: 'black', label: 'Black' }, { id: 'transparent', label: 'Transparent' }]}
                onSet={(v) => { setX({ pngBg: v }); }} />
            <Choice label="PNG anti-aliasing" testid="pngAa" value={p.exports.pngAa}
                options={[{ id: 'on', label: 'On' }, { id: 'off', label: 'Off' }]} onSet={(v) => { setX({ pngAa: v }); }} />
        </div>
    );
}

function DrawingTab({ f, set }: { f: PrefsForm; set: (p: Partial<PrefsForm>) => void }) {
    // A new unit keeps the grid spacing's size (the number changes).
    const setUnit = (u: DisplayUnit): void => {
        set({ unit: u, grid: Number((f.grid * unitScale(f.unit) / unitScale(u)).toPrecision(12)) });
    };
    const decimals = opts(range(PRECISION_MIN, PRECISION_MAX));
    return (
        <div class="pref-body">
            <div class="pref-note">Saved in the drawing.</div>
            <Choice label="Unit of lengths" testid="unit" value={f.unit}
                options={[{ id: 'mm', label: 'Millimetres' }, { id: 'in', label: 'Inches' }]} onSet={setUnit} />
            <Choice label="Length decimals" testid="precision" value={f.precision} options={decimals}
                onSet={(v) => { set({ precision: v }); }} />
            <Choice label="Angle decimals" testid="anglePrecision" value={f.anglePrecision} options={decimals}
                onSet={(v) => { set({ anglePrecision: v }); }} />
            <Num label={'Grid spacing (' + f.unit + ', 0 = automatic)'} testid="grid" value={f.grid}
                onSet={(v) => { set({ grid: v }); }} />
            <label class="dlg-field pref-check">
                <input type="checkbox" data-pref="draw-axes" checked={f.axes}
                    onChange={(e) => { set({ axes: (e.target as HTMLInputElement).checked }); }} />
                {' X and Y axes and origin (construction lines that dimensions and constraints can use)'}
            </label>
        </div>
    );
}

const isDesktop = (): boolean => document.body.dataset['desktop'] === '1';

function KeysTab({ ed, f, set }: { ed: Editor; f: PrefsForm; set: (p: Partial<PrefsForm>) => void }) {
    const [filter, setFilter] = useState('');
    const [capture, setCapture] = useState<string | null>(null); // Command waiting for a key
    const [note, setNote] = useState('');
    const cmds = [...ed.commands.values()].filter((c) => {
        const q = filter.trim().toLowerCase();
        return q === '' || c.id.includes(q) || c.label.toLowerCase().includes(q);
    }).sort((a, b) => a.label.localeCompare(b.label));
    const combos = (id: string): string[] => [...f.keys].filter(([, v]) => v === id).map(([k]) => k);
    // Layout effect: listening before "Press the keys" is shown, so a quick key is not lost
    useLayoutEffect(() => {
        if (capture === null) return undefined;
        const down = (e: KeyboardEvent): void => {
            e.preventDefault();
            e.stopPropagation();
            if (e.key === 'Escape') {
                setCapture(null);
                setNote('');
                return;
            }
            if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
            const c = comboOf(e);
            if (!c) {
                setNote('Not a shortcut key: use Ctrl or Alt with a key, or F1-F12, Delete, Insert, Home, End, PageUp, PageDown');
                return;
            }
            const r = reservedCombo(c);
            if (r) {
                setNote(r);
                return;
            }
            const was = f.keys.get(c);
            const keys = new Map(f.keys);
            keys.set(c, capture);
            set({ keys });
            setNote(c + ' runs "' + (ed.commands.get(capture)?.label ?? capture) + '"'
                + (was && was !== capture ? ' (was "' + (ed.commands.get(was)?.label ?? was) + '")' : ''));
            setCapture(null);
        };
        window.addEventListener('keydown', down, true);
        return () => { window.removeEventListener('keydown', down, true); };
    }, [capture, f.keys]);
    return (
        <div class="pref-body">
            <div class="pref-row dlg-field">
                <input type="text" placeholder="Filter commands" data-pref="keys-filter" value={filter}
                    onInput={(e) => { setFilter((e.target as HTMLInputElement).value); }} />
                <button type="button" class="small" data-pref="keys-reset"
                    onClick={() => { set({ keys: defaultKeyMap() }); setNote('All shortcuts set to the defaults'); }}>Defaults</button>
            </div>
            <div class="pref-note" data-pref="keys-note">{capture !== null
                ? 'Press the keys for "' + (ed.commands.get(capture)?.label ?? capture) + '" (Esc: cancel)' + (note ? '. ' + note : '')
                : note}</div>
            <table class="pref-keys">
                <tbody>
                    {cmds.map((c) => (
                        <tr key={c.id} data-cmd={c.id} class={capture === c.id ? 'capturing' : ''}>
                            <td class="pref-code">{/^[a-z][a-z0-9]$/.test(c.id) ? c.id.toUpperCase() : ''}</td>
                            <td>{c.label}</td>
                            <td class="pref-combo">{combos(c.id).join(', ')}</td>
                            <td>
                                <button type="button" class="small" data-key-set={c.id}
                                    onClick={() => { setCapture(c.id); setNote(''); }}>Set</button>
                                {combos(c.id).length > 0 && <button type="button" class="small" data-key-clear={c.id} onClick={() => {
                                    const keys = new Map([...f.keys].filter(([, v]) => v !== c.id));
                                    set({ keys });
                                }}>Clear</button>}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <div class="pref-head">Fixed keys</div>
            {!isDesktop() && <div class="pref-note">In a browser tab the browser itself keeps {BROWSER_KEPT.join(', ')}: use Alt+N (new)
                and Alt+W (close) there, and click the file tabs (the browser keeps Ctrl+Tab too).</div>}
            {FIXED_KEYS.map(([k, what]) => <div key={k} class="pref-note">{k}: {what}</div>)}
        </div>
    );
}

export function PrefsDialog({ ed }: { ed: Editor }) {
    const [tab, setTab] = useState<PrefsTab>(ed.prefsTab ?? 'app');
    const [f, setF] = useState<PrefsForm>(() => prefsForm(ed));
    const [err, setErr] = useState<string | null>(null);
    const set = (p: Partial<PrefsForm>): void => { setF((o) => ({ ...o, ...p })); };
    const close = (): void => {
        ed.prefsTab = null;
        ed.changed();
    };
    const ok = async (): Promise<void> => {
        const problem = formProblem(f);
        if (problem) {
            setErr(problem);
            return;
        }
        const plan = unitPlan(ed, f);
        if (plan && plan.withParams.length) {
            const r = await ask({ title: 'Change unit', text: plan.withParams.length + ' dimension(s) use parameters ('
                + plan.withParams.map((id) => 'dimension ' + id).join(', ') + '). Their values are read in the new unit, so '
                + 'those sizes change. Plain values are converted.',
            buttons: [{ id: 'ok', label: 'Change unit' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
            if (r.button !== 'ok') return;
        }
        const e = applyPrefsForm(ed, f);
        if (e) {
            setErr(e);
            return;
        }
        ed.message('Preferences saved');
        close();
    };
    const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close();
        }
    };
    return (
        <div class="dlg-back" onKeyDown={onKey}>
            <div class="dlg dlg-prefs" role="dialog" aria-label="Preferences">
                <div class="dlg-title">Preferences</div>
                <div class="pref-tabs" role="tablist">
                    {TABS.map((t) => (
                        <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} data-pref-tab={t.id}
                            class={tab === t.id ? 'on' : ''} onClick={() => { setTab(t.id); }}>{t.label}</button>
                    ))}
                </div>
                {tab === 'app' && <AppTab f={f} set={set} />}
                {tab === 'drawing' && <DrawingTab f={f} set={set} />}
                {tab === 'keys' && <KeysTab ed={ed} f={f} set={set} />}
                {err !== null && <div class="dlg-text pref-error" data-pref="error">{err}</div>}
                <div class="dlg-buttons">
                    <button type="button" data-dlg="ok" onClick={() => { void ok(); }}>OK</button>
                    <button type="button" data-dlg="cancel" onClick={close}>Cancel</button>
                </div>
            </div>
        </div>
    );
}
