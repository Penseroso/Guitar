import type { WrittenChordRelation } from '@/domain/tab/supplied-harmony';

export interface ScoreHarmonyNote {
    name: string;
    chordName: string;
    degree: string | null;
    writtenRelation?: WrittenChordRelation;
}

// Keys identify original TAB note occurrences, including separate strings at the same pitch.
export interface ScoreHarmonyLayer {
    label: string;
    accessibleLabel?: string;
    notes: ReadonlyMap<string, ScoreHarmonyNote>;
    motions: ReadonlyMap<string, { fromId: string; semitones: number }>;
}
