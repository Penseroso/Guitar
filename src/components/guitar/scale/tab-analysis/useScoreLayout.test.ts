import { describe, expect, it } from 'vitest';
import { createEmptyTabDocument, insertTabMoment } from '@/domain/tab/editing';
import { layoutScore } from './useScoreLayout';

describe('TAB system layout', () => {
    it('reserves space for a run without adding positions or moving the following bar', () => {
        let document = createEmptyTabDocument(2, 2);
        const first = layoutScore(document, 1_180)[0];
        for (let position = 1; position <= 3; position++) {
            document = insertTabMoment(document, document.moments[position - 1].id, `added-${position}`);
            const { measures, sheetStyle } = layoutScore(document, 1_180)[0];
            expect(measures[0].moments).toHaveLength(position + 1);
            expect(measures[1].moments[0].moment.id).toBe('edit-moment-1');
            expect(sheetStyle.minWidth).toBe(first.sheetStyle.minWidth);
            expect(sheetStyle['--score-step']).toBe(first.sheetStyle['--score-step']);
        }
    });

    it('wraps at barlines for the available width and preserves global position indices', () => {
        const document = createEmptyTabDocument(16, 4);
        const mobile = layoutScore(document, 390);
        expect(mobile.map(system => system.measures.length)).toEqual([1, 1, 1, 1]);
        expect(mobile[1].measures[0].moments.map(item => item.index)).toEqual([4, 5, 6, 7]);
        expect(layoutScore(document, 768).map(system => system.measures.length)).toEqual([3, 1]);
        expect(layoutScore(document, 1335)).toHaveLength(1);
    });

    it('keeps a dense bar scrollable without squeezing its neighbours or dropping empty bars', () => {
        const document = createEmptyTabDocument(12, 1);
        const systems = layoutScore({ ...document, measureCount: 2 }, 390);
        expect(systems).toHaveLength(2);
        expect(systems[0].sheetStyle.minWidth).toBeGreaterThan(390);
        expect(parseInt(systems[0].sheetStyle['--score-step'])).toBeGreaterThanOrEqual(44);
        expect(systems[0].measures[0].moments).toHaveLength(12);
        expect(systems[1].sheetStyle.minWidth).toBeLessThanOrEqual(390);
        expect(systems[1].measures[0]).toEqual({ number: 2, moments: [] });
    });
});
