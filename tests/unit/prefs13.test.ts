// Phase 13 preferences (SPEC 18) and the shortcut map: key combinations, storage with
// fallbacks for broken values, the dialog form applied to the editor and the drawing
// (undoable), join tolerance, theme colors, export defaults.

import { describe, expect, it } from 'vitest';
import { Editor } from '../../src/app/editor';
import { comboFor, comboOf, defaultKeyMap, keyMapFromJson, parseCombo, reservedCombo } from '../../src/app/keymap';
import { defaultPrefs, loadPrefs, PREFS_KEY, prefsProblem, savePrefs } from '../../src/app/prefs';
import { applyPrefsForm, formProblem, prefsForm } from '../../src/app/prefsCmds';
import { P } from '../../src/core/entities';
import { COLORS } from '../../src/render/renderer';

class Mem {
    m = new Map<string, string>();
    getItem(k: string): string | null { return this.m.get(k) ?? null; }
    setItem(k: string, v: string): void { this.m.set(k, v); }
}

const key = (k: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) => ({
    key: k, ctrlKey: mods.ctrl ?? false, shiftKey: mods.shift ?? false, altKey: mods.alt ?? false,
});

describe('key map', () => {
    it('key events give canonical combinations; plain letters are not bindable', () => {
        expect(comboOf(key('z', { ctrl: true }))).toBe('Ctrl+Z');
        expect(comboOf(key('Z', { ctrl: true, shift: true }))).toBe('Ctrl+Shift+Z');
        expect(comboOf(key('x', { alt: true }))).toBe('Alt+X');
        expect(comboOf(key('F8'))).toBe('F8');
        expect(comboOf(key('Delete'))).toBe('Delete');
        expect(comboOf(key('a'))).toBeNull();
        expect(comboOf(key('A', { shift: true }))).toBeNull();
        expect(comboOf(key('Escape'))).toBeNull();
        expect(comboOf(key('ArrowLeft', { ctrl: true }))).toBeNull();
    });

    it('typed combinations are parsed in any order and case; Ctrl+V is reserved', () => {
        expect(parseCombo('shift + ctrl + z')).toBe('Ctrl+Shift+Z');
        expect(parseCombo('f12')).toBe('F12');
        expect(parseCombo('Hyper+X')).toBeNull();
        expect(reservedCombo('Ctrl+V')).not.toBeNull();
        expect(reservedCombo('Ctrl+B')).toBeNull();
    });

    it('defaults cover the standard keys of SPEC 3.2', () => {
        const m = defaultKeyMap();
        expect(m.get('Ctrl+Z')).toBe('oo');
        expect(m.get('Ctrl+Shift+Z')).toBe('uu');
        expect(m.get('Ctrl+Shift+G')).toBe('ungroup');
        expect(m.get('F8')).toBe('readout');
        expect(comboFor(m, 'save')).toBe('Ctrl+S');
        expect(keyMapFromJson([['ctrl+b', 'li'], ['Ctrl+V', 'li'], ['bad'], 7])).toEqual(new Map([['Ctrl+B', 'li']]));
    });
});

describe('application preferences storage', () => {
    it('round trip; broken values fall back to their defaults one by one', () => {
        const st = new Mem();
        const p = { ...defaultPrefs(), snapRadius: 20, joinTol: 0.05, autosaveMin: 5 };
        const keys = defaultKeyMap();
        keys.set('Alt+L', 'li');
        savePrefs(st, p, keys);
        const back = loadPrefs(st);
        expect(back.prefs).toEqual(p);
        expect(back.keys.get('Alt+L')).toBe('li');
        st.setItem(PREFS_KEY, JSON.stringify({ snapRadius: 999, joinTol: 0.2, iconSize: 'big', theme: { background: 'red' } }));
        const b2 = loadPrefs(st).prefs;
        expect(b2.snapRadius).toBe(10);
        expect(b2.joinTol).toBe(0.2);
        expect(b2.iconSize).toBe(22);
        expect(b2.theme.background).toBe('#000000');
        st.setItem(PREFS_KEY, '{not json');
        expect(loadPrefs(st).prefs).toEqual(defaultPrefs());
    });

    it('checks the values', () => {
        expect(prefsProblem(defaultPrefs())).toBeNull();
        expect(prefsProblem({ ...defaultPrefs(), joinTol: 0 })).toMatch(/Join tolerance/);
        expect(prefsProblem({ ...defaultPrefs(), theme: { ...defaultPrefs().theme, snap: '#12' } })).toMatch(/color/);
    });

    it('the image layer choice stored before Phase 13 is carried over', () => {
        const st = new Mem();
        st.setItem('proper2d.imageLayer', 'images');
        expect(loadPrefs(st).prefs.imageLayer).toBe('images');
    });
});

describe('preferences form', () => {
    it('drawing settings change in one undoable step; application settings apply to the editor', () => {
        const ed = new Editor();
        let saved = 0;
        ed.onPrefs(() => { saved++; });
        const f = prefsForm(ed);
        f.precision = 2;
        f.anglePrecision = 1;
        f.grid = 5;
        f.nudge = 0.5;
        f.auto = { ...f.auto, hv: false };
        f.prefs = { ...f.prefs, snapRadius: 15, theme: { ...f.prefs.theme, background: '#ffffff' } };
        f.keys.set('Alt+L', 'li');
        expect(applyPrefsForm(ed, f)).toBeNull();
        const s = ed.drawing.settings;
        expect([s.precision, s.anglePrecision, s.grid]).toEqual([2, 1, 5]);
        expect(ed.snapRadiusPx).toBe(15);
        expect(ed.nudgeSetting).toBe(0.5);
        expect(ed.solve.auto.hv).toBe(false);
        expect(ed.keys.get('Alt+L')).toBe('li');
        expect(COLORS.background).toBe('#ffffff');
        expect(saved).toBe(1);
        ed.drawing.undo();
        expect(ed.drawing.settings.precision).toBe(3);
        ed.setPrefs(defaultPrefs()); // Back to the dark theme for other tests
        expect(COLORS.background).toBe('#000000');
    });

    it('a bad value is reported and nothing changes', () => {
        const ed = new Editor();
        const f = prefsForm(ed);
        f.precision = 12;
        expect(formProblem(f)).toMatch(/Length decimals/);
        expect(applyPrefsForm(ed, f)).toMatch(/Length decimals/);
        expect(ed.drawing.settings.precision).toBe(3);
        expect(ed.drawing.canUndo).toBe(false);
    });

    it('the grid of an inch drawing is set in inches', () => {
        const ed = new Editor();
        const f = prefsForm(ed);
        f.unit = 'in';
        f.grid = 0.5;
        expect(applyPrefsForm(ed, f)).toBeNull();
        expect(ed.drawing.settings.grid).toBeCloseTo(12.7, 12);
        expect(prefsForm(ed).grid).toBeCloseTo(0.5, 12);
    });

    it('join tolerance: ends closer than it are joined (OC)', () => {
        const ed = new Editor();
        ed.submit('li');
        ed.submit('0,0');
        ed.submit('10,0');
        ed.escape();
        ed.escape();
        ed.submit('li');
        ed.submit('10.01,0');
        ed.submit('20,0');
        ed.escape();
        ed.escape();
        const ids = [...ed.drawing.entities()].map((e) => e.id);
        expect(ed.joinSelection(ids)?.unjoined.length).toBe(2); // Default 1e-6 mm: a gap
        expect([...ed.drawing.entities()].map((e) => e.type)).toEqual(['line', 'line']);
        ed.setPrefs({ ...ed.prefs, joinTol: 0.02 });
        const r = ed.joinSelection(ids);
        expect(r?.polylines.length).toBe(1);
        const pl = ed.drawing.entity(r?.polylines[0] ?? 0);
        expect(pl?.type === 'polyline' ? pl.v.length : 0).toBe(3);
        if (pl?.type === 'polyline') expect(P(ed.drawing, pl.v[0] ?? 0).x).toBe(0);
    });
});
