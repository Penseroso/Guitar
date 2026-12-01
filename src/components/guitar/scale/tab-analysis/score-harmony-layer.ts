// Keys identify original TAB note occurrences, including separate strings at the same pitch.
export interface ScoreHarmonyLayer {
    label: string;
    notes: ReadonlyMap<string, { name: string; chordName: string; degree: string | null }>;
    motions: ReadonlyMap<string, { fromId: string; semitones: number }>;
}
