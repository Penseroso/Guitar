import type { TonalFrame } from '@/domain/harmony/types';
import { buildTabChordCandidates } from '@/domain/tab/chord-candidates';
import { createTabCandidateFormatter } from '@/domain/tab/contextual-spelling';
import type { TabMoment } from '@/domain/tab/types';

export function scoreChordChoices(moment: TabMoment, frame: TonalFrame | null) {
    if (moment.notes.length < 3) return [];
    const pitches = [...new Set(moment.notes.map(note => note.pitchClass))].sort((a, b) => a - b);
    if (pitches.length < 2) return [];
    return buildTabChordCandidates(pitches)
        .filter(candidate => candidate.match === 'exact')
        .map(createTabCandidateFormatter(frame, 'chord-label'));
}
