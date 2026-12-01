import { frameChords, resolveChord, romanLabel } from '@/domain/harmony/roman';
import type { TonalFrame } from '@/domain/harmony/types';
import { parseNoteName } from '@/domain/shared/spelling';
import type { TabChordCandidate } from './analysis';

/** Presentation adapter only: shared frame spelling supplies roots; candidates stay unchanged. */
export function createTabCandidateFormatter(frame: TonalFrame | null) {
    const roots = new Map<number, string>();
    if (frame) {
        try {
            for (const chord of frameChords(frame)) roots.set(parseNoteName(chord.root)!.pitchClass, chord.root);
        } catch {
            // Unsupported frames supply neither contextual roots nor inferred Romans.
            roots.clear();
        }
    }
    const respelledNames = new Map<string, string | null>();
    return (candidate: TabChordCandidate): TabChordCandidate & { roman: string | null } => {
        const pitchClass = parseNoteName(candidate.chord.root)?.pitchClass;
        const root = pitchClass === undefined ? undefined : roots.get(pitchClass);
        // Chromatic roots retain the existing neutral spelling and abstention policy.
        if (!frame || !root) return { ...candidate, roman: null };
        const chord = { ...candidate.chord, root };
        let name = candidate.name;
        if (root !== candidate.chord.root) {
            if (!respelledNames.has(candidate.key)) {
                // A supported frame root can give this particular formula a triple accidental.
                try { respelledNames.set(candidate.key, resolveChord(chord).name); }
                catch { respelledNames.set(candidate.key, null); }
            }
            const respelled = respelledNames.get(candidate.key);
            if (!respelled) return { ...candidate, roman: null };
            name = respelled;
        }
        return { ...candidate, chord, name, roman: romanLabel(chord, frame) };
    };
}
