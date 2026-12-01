import { describe, expect, it } from 'vitest';
import { CHORD_REGISTRY_LIST } from '@/domain/chord/registry';
import { compareTabChordAtPosition, formatTabChordSymbol, parseTabChordSymbol } from './chord-symbol';
import type { TabMoment } from './types';

function position(...pitches: number[]): TabMoment {
    return {
        id: 'p', index: 0, measure: 1, column: 1,
        notes: pitches.map((midi, string) => ({ id: 'n' + string, midi, string, fret: 0, pitchClass: midi % 12, source: null })),
    };
}

describe('TAB chord names', () => {
    it.each(CHORD_REGISTRY_LIST)('round trips $id and accepts its aliases', entry => {
        const chord = { root: 'Db', chordId: entry.id };
        expect(parseTabChordSymbol(formatTabChordSymbol(chord))).toEqual(chord);
        for (const alias of entry.aliases) expect(parseTabChordSymbol('D♭' + alias)).toEqual(chord);
    });
    it('normalizes the root and bass but preserves the case of the quality', () => {
        expect(parseTabChordSymbol(' g7 ')).toEqual({ root: 'G', chordId: 'dominant-7' });
        expect(parseTabChordSymbol('cM7/e')).toEqual({ root: 'C', chordId: 'major-7', bass: 'E' });
        expect(parseTabChordSymbol('cm7/e♭')).toEqual({ root: 'C', chordId: 'minor-7', bass: 'Eb' });
        expect(parseTabChordSymbol('c6/9/a')).toEqual({ root: 'C', chordId: 'six-nine', bass: 'A' });
    });
    it.each(['', 'Hello', 'C/G#', 'C7/', 'C7#99', 'B###', 'Cconstructor', 'C__proto__', 'G7 D'])('rejects unsupported %s', text => {
        expect(parseTabChordSymbol(text)).toBeNull();
    });
});

describe('one-position chord comparison', () => {
    const g7 = parseTabChordSymbol('g7')!;
    const grip = position(65, 59, 55, 50, 47, 43);

    it('checks the six-string G7 without requiring timing or inferring an ensemble bass', () => {
        expect(compareTabChordAtPosition(grip, g7)).toEqual({ hasNotes: true, extra: [], missing: [], bassDifference: null });
        expect(compareTabChordAtPosition(grip, parseTabChordSymbol('G')!).extra)
            .toEqual([{ name: 'F', degree: '♭7', noteIds: ['n0'] }]);
    });
    it('preserves doubled source notes and the supplied root spelling', () => {
        expect(compareTabChordAtPosition(position(59, 71), parseTabChordSymbol('D♭')!).extra)
            .toEqual([{ name: 'C♭', degree: '♭7', noteIds: ['n0', 'n1'] }]);
    });
    it('compares chromatic notes even when a generic degree would require a triple accidental', () => {
        expect(compareTabChordAtPosition(position(56), parseTabChordSymbol('E##sus4')!).extra)
            .toEqual([{ name: 'G♯', degree: '♭♭3', noteIds: ['n0'] }]);
        expect(compareTabChordAtPosition(position(60), parseTabChordSymbol('B##°')!).extra)
            .toEqual([{ name: 'B♯', degree: '♭1', noteIds: ['n0'] }]);
    });
    it('keeps omissions separate from extra pitches, as observations in this column', () => {
        expect(compareTabChordAtPosition(position(65), g7)).toMatchObject({ hasNotes: true, extra: [],
            missing: [{ name: 'G', degree: '1' }, { name: 'B', degree: '3' }, { name: 'D', degree: '5' }] });
        expect(compareTabChordAtPosition({ ...position(), mutes: [{ string: 0 }] }, g7))
            .toEqual({ hasNotes: false, extra: [], missing: [], bassDifference: null });
    });
    it('compares an explicitly supplied bass against the lowest observed MIDI, independent of string order', () => {
        expect(compareTabChordAtPosition(grip, parseTabChordSymbol('G7/B')!).bassDifference)
            .toEqual({ expected: 'B', observed: 'G' });
        expect(compareTabChordAtPosition(position(47, 65, 55), parseTabChordSymbol('G7/B')!).bassDifference).toBeNull();
    });
});
