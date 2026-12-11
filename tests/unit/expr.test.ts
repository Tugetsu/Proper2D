import { describe, expect, it } from 'vitest';
import { evalExpr, isPlainNumber, splitTopLevel, varsOf } from '../../src/core/expr';

describe('expressions', () => {
    it('arithmetic and precedence', () => {
        expect(evalExpr('1 + 2 * 3')).toBe(7);
        expect(evalExpr('(1 + 2) * 3')).toBe(9);
        expect(evalExpr('-2^2')).toBe(-4);
        expect(evalExpr('2^3^2')).toBe(512);
        expect(evalExpr('10 / 4')).toBe(2.5);
    });
    it('functions use degrees', () => {
        expect(evalExpr('sin(30)')).toBeCloseTo(0.5, 12);
        expect(evalExpr('atan2(1, 1)')).toBeCloseTo(45, 12);
        expect(evalExpr('max(1, 5, 3)')).toBe(5);
        expect(evalExpr('pi')).toBe(Math.PI);
    });
    it('parameters', () => {
        const v = new Map([['w', 120], ['h', 60]]);
        expect(evalExpr('w/2 + h', v)).toBe(120);
        expect(() => evalExpr('q', v)).toThrow('Unknown parameter "q"');
        expect([...varsOf('w*2 + sin(h)')]).toEqual(['w', 'h']);
    });
    it('errors', () => {
        expect(() => evalExpr('1 +')).toThrow();
        expect(() => evalExpr('1 / 0')).toThrow('not finite');
        expect(() => evalExpr('foo(1)')).toThrow('Unknown function');
        expect(() => evalExpr('2 $ 3')).toThrow('Unexpected character');
    });
    it('helpers', () => {
        expect(isPlainNumber(' -1.5e3 ')).toBe(true);
        expect(isPlainNumber('w')).toBe(false);
        expect(splitTopLevel('max(1,2), 3', ',')).toEqual(['max(1,2)', ' 3']);
    });
});
