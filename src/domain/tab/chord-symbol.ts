import { getChordRegistryEntryBySymbol } from '@/domain/chord/registry';
import { degreeNumber, pc, resolveChord } from '@/domain/harmony/roman';
import type { ChordRef } from '@/domain/harmony/types';
import { GENERIC_SCALE_INTERVAL_LABELS } from '@/domain/scale/scales';
import { formatAccidentals, normalizeAccidentalsToAscii, parseNoteName, renderAccidentalSymbol, spellDegree, type SpelledNote } from '@/domain/shared/spelling';
import type { TabMoment } from './types';

/** Only a note-name suffix after a slash is a bass (the registry also contains 6/9). */
export function parseTabChordSymbol(text: string): ChordRef | null {
    const symbol = normalizeAccidentalsToAscii(text.trim());
    const rootMatch = /^([A-Ga-g](?:#{1,2}|b{1,2})?)/.exec(symbol);
    if (!rootMatch) return null;
    const root = parseNoteName(rootMatch[0])!;
    const suffix = symbol.slice(rootMatch[0].length);
    const bassMatch = /\/([A-Ga-g](?:#{1,2}|b{1,2})?)$/.exec(suffix);
    const quality = bassMatch ? suffix.slice(0, bassMatch.index) : suffix;
    const entry = getChordRegistryEntryBySymbol(quality);
    if (typeof entry?.id !== 'string') return null;
    const chord: ChordRef = { root: root.name, chordId: entry.id };
    if (bassMatch) chord.bass = parseNoteName(bassMatch[1])!.name;
    try {
        resolveChord(chord);
        return chord;
    } catch {
        // Harmony only accepts resolvable spellings and chord-member slash basses.
        return null;
    }
}

export function formatTabChordSymbol(chord: ChordRef): string {
    const name = resolveChord({ root: chord.root, chordId: chord.chordId }).name;
    return chord.bass ? name + '/' + formatAccidentals(chord.bass) : name;
}

interface ComparedTone { name: string; degree: string }
interface TabChordComparison {
    hasNotes: boolean;
    extra: (ComparedTone & { noteIds: string[] })[];
    missing: ComparedTone[];
    bassDifference: { expected: string; observed: string } | null;
}

function extraTone(root: SpelledNote, pitchClass: number): ComparedTone {
    const distance = pc(pitchClass - root.pitchClass);
    const degree = GENERIC_SCALE_INTERVAL_LABELS[distance];
    const spelled = spellDegree(root, degreeNumber(degree), pitchClass);
    if (spelled) return { name: formatAccidentals(spelled.name), degree: formatAccidentals(degree) };
    // Double-accidental roots may need another enharmonic letter for a readable interval.
    const majorDistances = [0, 2, 4, 5, 7, 9, 11];
    const alternates = majorDistances.flatMap((majorDistance, index) => {
        const alteration = pc(distance - majorDistance + 6) - 6;
        const note = spellDegree(root, index + 1, pitchClass);
        return Math.abs(alteration) <= 2 && note ? [{ note, alteration, step: index + 1 }] : [];
    });
    alternates.sort((a, b) => Math.abs(a.alteration) - Math.abs(b.alteration)
        || Math.abs(a.note.alteration) - Math.abs(b.note.alteration));
    const { note, alteration, step } = alternates[0];
    return { name: formatAccidentals(note.name), degree: renderAccidentalSymbol(alteration) + step };
}

/** Compare only the pitched attacks entered at this position. A missing formula member
 * can belong to another instrument or simply be omitted from this guitar voicing. */
export function compareTabChordAtPosition(moment: TabMoment, chord: ChordRef): TabChordComparison {
    const formula = resolveChord(chord);
    const root = parseNoteName(formula.root)!;
    const observed = new Map<number, string[]>();
    let lowest = Infinity;
    for (const note of moment.notes) {
        if (!Number.isInteger(note.midi) || note.midi < 0 || note.midi > 127) continue;
        const pitchClass = note.midi % 12;
        const ids = observed.get(pitchClass);
        if (ids) ids.push(note.id);
        else observed.set(pitchClass, [note.id]);
        lowest = Math.min(lowest, note.midi);
    }
    if (!observed.size) return { hasNotes: false, extra: [], missing: [], bassDifference: null };

    const missing = formula.tones.filter(tone => !observed.has(tone.pitchClass)).map(tone => ({
        name: formatAccidentals(tone.name), degree: formatAccidentals(tone.degree),
    }));
    const extra: TabChordComparison['extra'] = [];
    for (const [pitchClass, noteIds] of observed) {
        if (formula.tones.some(tone => tone.pitchClass === pitchClass)) continue;
        extra.push({ ...extraTone(root, pitchClass), noteIds });
    }
    const bassPitchClass = lowest % 12;
    const bassTone = formula.tones.find(tone => tone.pitchClass === bassPitchClass);
    const bassDifference = chord.bass && formula.bassPitchClass !== bassPitchClass ? {
        expected: formatAccidentals(chord.bass),
        observed: bassTone ? formatAccidentals(bassTone.name) : extraTone(root, bassPitchClass).name,
    } : null;
    return { hasNotes: true, extra, missing, bassDifference };
}
