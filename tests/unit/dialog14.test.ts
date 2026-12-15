// Options dialogs (owner idea 2026-12-14, Phase 14): move / copy, rotate, scale, mirror,
// offset, grid array and circular array show their values in a dialog; the preview
// follows the values live; OK applies; copies: delete original, keep original, multiple.

import { beforeEach, describe, expect, it } from 'vitest';
import { Editor, type Mods } from '../../src/app/editor';
import { P } from '../../src/core/entities';
import type { LineEnt, Pt } from '../../src/core/types';

const NO: Mods = { shift: false, ctrl: false, alt: false };
let ed: Editor;

beforeEach(() => {
    ed = new Editor();
    ed.view.setSize(1000, 800);
    ed.view.scale = 1;
    ed.view.cx = 0;
    ed.view.cy = 0;
    ed.snapMode = 'free';
    cmd('li', '0,0', '20,0', '', '');
    ed.escape();
    ed.setSelection([...ed.drawing.entityIds()]);
});

const cmd = (...lines: string[]): void => { for (const l of lines) ed.submit(l); };
const lines = (): LineEnt[] => [...ed.drawing.entities()].filter((e): e is LineEnt => e.type === 'line');
const ends = (l: LineEnt): [Pt, Pt] => [P(ed.drawing, l.p1), P(ed.drawing, l.p2)];
const close = (a: Pt, x: number, y: number): void => {
    expect(a.x).toBeCloseTo(x, 9);
    expect(a.y).toBeCloseTo(y, 9);
};
function click(x: number, y: number): void {
    const s = ed.view.toScreen({ x, y });
    ed.pointerMove(s.x, s.y);
    ed.pointerDown(s.x, s.y, 0, NO);
    ed.pointerUp(s.x, s.y, 0, NO);
}
const opt = (k: string, v: string): void => { expect(ed.setToolOption(k, v)).toBe(true); };
const keys = (): string[] => ed.tool?.options().map((o) => o.key) ?? [];

describe('options dialogs (Phase 14)', () => {
    it('rotate: angle and center (selection center) preview live; OK rotates; M T R opens it', async () => {
        for (const k of 'mtr') ed.typeOnCanvas(k);
        expect(ed.tool?.id).toBe('ro');
        expect(ed.tool?.dialog()).toMatchObject({ picture: 'rotate', canApply: true });
        expect(keys()).toEqual(['a', 'cx', 'cy', 'copy', 'n']);
        expect(ed.tool?.options().find((o) => o.key === 'cx')?.value).toBe('10'); // Selection center
        opt('a', '90');
        const pv = ed.tool?.preview() ?? [];
        expect(pv).toHaveLength(1);
        const s = pv[0];
        expect(s?.k).toBe('seg');
        if (s?.k === 'seg') {
            close(s.a, 10, -10);
            close(s.b, 10, 10);
        }
        opt('a', '180'); // Live: the preview follows the new value
        const s2 = ed.tool?.preview()[0];
        expect(s2?.k).toBe('seg');
        if (s2?.k === 'seg') close(s2.a, 20, 0);
        expect(ed.tool?.applyDialog()).toBeNull();
        await ed.pendingTransform;
        expect(ed.tool).toBeNull();
        const [a, b] = ends(lines()[0] as LineEnt);
        close(a, 20, 0);
        close(b, 0, 0);
    });

    it('rotate: a picked center fills the dialog; multiple copies turn step by step', async () => {
        cmd('ro');
        click(0, 0);
        expect(ed.tool?.options().find((o) => o.key === 'cx')?.value).toBe('0');
        opt('a', '90');
        opt('copy', 'multi');
        expect(ed.tool?.options().find((o) => o.key === 'n')?.value).toBe('2');
        opt('n', '3');
        expect(ed.tool?.preview()).toHaveLength(3);
        expect(ed.tool?.applyDialog()).toBeNull();
        await ed.pendingTransform;
        const dirs = lines().map((l) => { const [p, q] = ends(l); return Math.round(Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI); });
        expect(dirs.sort((x, y) => x - y)).toEqual([-90, 0, 90, 180]);
    });

    it('move: distances in the dialog, keep original makes one copy', async () => {
        cmd('mv');
        expect(ed.tool?.dialog()?.canApply).toBe(false); // 0, 0: nothing to do yet
        opt('dx', '5');
        opt('dy', '7');
        opt('copy', 'keep');
        expect(ed.tool?.dialog()?.canApply).toBe(true);
        expect(ed.tool?.applyDialog()).toBeNull();
        await ed.pendingTransform;
        expect(lines()).toHaveLength(2);
        close(ends(lines()[1] as LineEnt)[0], 5, 7);
    });

    it('move: picking points still works as before', async () => {
        cmd('mv', '0,0', '3,4');
        await ed.pendingTransform;
        close(ends(lines()[0] as LineEnt)[0], 3, 4);
    });

    it('scale: factor about the base point; a bad factor is refused', async () => {
        cmd('sz');
        expect(ed.tool?.setOption('f', '-1')).toBe('Factor must be greater than zero');
        opt('f', '3');
        opt('cx', '0');
        opt('cy', '0');
        expect(ed.tool?.applyDialog()).toBeNull();
        await ed.pendingTransform;
        close(ends(lines()[0] as LineEnt)[1], 60, 0);
    });

    it('mirror: line angle and point; keep original', async () => {
        cmd('mi');
        expect(keys()).toEqual(['a', 'cx', 'cy', 'k']);
        opt('cx', '30');
        opt('k', 'yes');
        expect(ed.tool?.applyDialog()).toBeNull();
        await ed.pendingTransform;
        expect(lines()).toHaveLength(2);
        const xs = ends(lines()[1] as LineEnt).map((p) => p.x).sort((x, y) => x - y);
        expect(xs[0]).toBeCloseTo(40, 9);
        expect(xs[1]).toBeCloseTo(60, 9);
    });

    it('grid array and circular array: OK in the dialog makes the copies', async () => {
        cmd('ay');
        opt('r', '1');
        opt('c', '3');
        expect(ed.tool?.dialog()).toMatchObject({ picture: 'grid', canApply: true });
        expect(ed.tool?.applyDialog()).toBeNull();
        await ed.pendingTransform;
        expect(lines()).toHaveLength(3);
        ed.setSelection([lines()[0]?.id ?? 0]);
        cmd('ac');
        opt('n', '4');
        opt('cx', '10');
        opt('cy', '-10');
        expect(ed.tool?.preview()).toHaveLength(3); // At the typed center, not at the cursor
        expect(ed.tool?.applyDialog()).toBeNull();
        await ed.pendingTransform;
        expect(lines()).toHaveLength(6);
    });

    it('offset shows its dialog; OK needs a picked entity', () => {
        ed.setSelection([]);
        cmd('of');
        expect(ed.tool?.dialog()).toMatchObject({ picture: 'offset', canApply: false, items: [] });
    });
});
