import { describe, expect, it } from 'vitest';
import { createEmptyTabDocument, setTabFret } from './editing';
import { suggestedBeatOffset } from './rhythm-entry';

const q = (numerator: number, denominator = 1) => ({ numerator, denominator });

describe('suggested written starts', () => {
    it('adds exact lengths from a barline or manual anchor without filling any starts', () => {
        const document = createEmptyTabDocument(6, 2);
        const [a, b, c, d, e, f] = document.moments;
        a.rest = { duration: q(1, 3) };
        b.rest = { duration: q(1, 3) };
        e.beatOffset = q(3, 2);
        e.rest = { duration: q(1, 3) };
        expect(document.moments.map(m => suggestedBeatOffset(document, m.id))).toEqual([
            q(0), q(1, 3), q(2, 3), q(0), undefined, q(11, 6),
        ]);
        expect([a, b, c, d, f].every(m => !m.beatOffset)).toBe(true);
        expect(suggestedBeatOffset(document, 'missing')).toBeUndefined();
    });

    it('requires a single known step across simultaneous frets and continuations', () => {
        let document = createEmptyTabDocument(3);
        const [a, b, c] = document.moments.map(m => m.id);
        document = setTabFret(document, a, 0, 0, 'n1', q(1, 2));
        document = setTabFret(document, a, 1, 0, 'n2');
        document = setTabFret(document, b, 1, 5, 'n3', q(1, 2));
        const [first, second] = document.moments;
        second.sustains = [{ noteId: 'n1' }];
        expect(suggestedBeatOffset(document, b)).toBeUndefined();
        first.notes[1].duration = q(1);
        expect(suggestedBeatOffset(document, b)).toBeUndefined();
        first.notes[1].duration = q(2, 4);
        expect(suggestedBeatOffset(document, b)).toEqual(q(1, 2));
        expect(suggestedBeatOffset(document, c)).toBeUndefined();
        second.sustains[0].duration = q(1, 2);
        expect(suggestedBeatOffset(document, c)).toEqual(q(1));
    });

    it('omits suggestions across gaps, at bar end, past a later start or outside authored limits', () => {
        const document = createEmptyTabDocument(3);
        const [a, b, c] = document.moments;
        expect(suggestedBeatOffset(document, b.id)).toBeUndefined();
        a.mutes = [{ string: 0 }];
        expect(suggestedBeatOffset(document, b.id)).toBeUndefined();
        delete a.mutes;
        document.meter = q(6, 8);
        a.rest = { duration: q(3) };
        expect(suggestedBeatOffset(document, b.id)).toBeUndefined();
        a.rest.duration = q(2);
        expect(suggestedBeatOffset(document, b.id)).toEqual(q(2));
        c.beatOffset = q(2);
        expect(suggestedBeatOffset(document, b.id)).toBeUndefined();
        a.beatOffset = q(1, 37);
        a.rest.duration = q(1, 31);
        expect(suggestedBeatOffset(document, b.id)).toBeUndefined();
    });
});
