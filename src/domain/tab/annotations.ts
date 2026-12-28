import type { TabAnalyzedNote, TabChordCandidate, TabMelodicStep, TabSelectionAnalysis } from './analysis';
import { createTabCandidateFormatter } from './contextual-spelling';
import { resolveScaleRef } from '@/domain/scale/scale-ref';
import { getScalePresentationName } from '@/domain/scale/scaleSelector';
import { getKeyName } from '@/domain/shared/keys';
import { formatAccidentals } from '@/domain/shared/spelling';
import type { TabAnalysisContext } from './types';

/** Snapshot annotations describe evidence at score positions, independently of the cursor. */
export interface TabScoreAnnotation {
    id: string;
    kind: 'chord' | 'roman' | 'scale' | 'interval' | 'melody' | 'repeat' | 'arpeggio' | 'progression';
    start: number;
    end: number;
    startMomentId: string;
    endMomentId: string;
    label: string;
    detail: string;
    evidenceNoteIds?: readonly string[];
    chordChoices?: readonly TabChordCandidate[];
    melodicSteps?: readonly TabMelodicStep[];
    source: 'observed' | 'candidate' | 'reference';
    placement: 'above' | 'below';
}

export function formatScoreAnnotationNames(names: string[]) {
    return names.slice(0, 4).join(' · ') + (names.length > 4 ? ` +${names.length - 4}` : '');
}

function candidateDetail(candidates: TabChordCandidate[]) {
    return candidates.map(candidate => `${candidate.name}${candidate.omitted.length ? ` (missing ${candidate.omitted.join(', ')})` : ''}${candidate.added.length ? ` (added pitch classes ${candidate.added.join(', ')})` : ''}`).join(' or ');
}

/** Build compact score labels without choosing an ambiguous chord, scale or key. */
export function buildTabScoreAnnotations(
    analysis: TabSelectionAnalysis,
    context: TabAnalysisContext,
): TabScoreAnnotation[] {
    const annotations: TabScoreAnnotation[] = [];
    const momentsByIndex = new Map(analysis.moments.map(moment => [moment.index, moment]));
    const add = (kind: TabScoreAnnotation['kind'], start: number, end: number, label: string,
        detail: string, source: TabScoreAnnotation['source'], placement: TabScoreAnnotation['placement'],
        evidence: Pick<TabScoreAnnotation, 'melodicSteps' | 'chordChoices'> & { evidenceNoteIds: readonly string[] }) => {
        const first = momentsByIndex.get(start), last = momentsByIndex.get(end);
        if (!first || !last) return;
        annotations.push({ id: `${kind}:${first.id}:${last.id}:${label}`, kind, start, end,
            startMomentId: first.id, endMomentId: last.id, label, detail, source, placement, ...evidence });
    };
    const notesInSpan = (start: number, end: number) => {
        const notes: TabAnalyzedNote[] = [];
        for (let i = start; i <= end; i++) notes.push(...(momentsByIndex.get(i)?.notes ?? []));
        return notes;
    };
    const pitchCollection = (notes: TabAnalyzedNote[]) =>
        [...new Set(notes.map(note => formatAccidentals(note.name.replace(/-?\d+$/, ''))))].join(' · ');
    const contextualCandidate = createTabCandidateFormatter(context.frame);
    const writableCandidate = createTabCandidateFormatter(context.frame, 'chord-label');
    const romanDetail = (readings: ReturnType<typeof contextualCandidate>[]) =>
        `${readings.map(candidate => `${candidate.name} → ${candidate.roman}`).join(' or ')} · Supplied key ${formatAccidentals(context.frame!.tonic)} ${context.frame!.mode}`;

    for (const moment of analysis.moments) {
        if (moment.kind !== 'chord' || !moment.candidates.length) continue;
        const evidenceNoteIds = moment.notes.map(note => note.id);
        const exact = moment.candidates.filter(candidate => candidate.match === 'exact');
        if (!exact.length) {
            add('chord', moment.index, moment.index, 'Chord candidate',
                `No complete match. Possible readings include ${candidateDetail(moment.candidates.map(contextualCandidate))}.`, 'candidate', 'above', { evidenceNoteIds });
            continue;
        }
        const source = exact.length === 1 ? 'observed' : 'candidate';
        const choices = exact.map(writableCandidate);
        add('chord', moment.index, moment.index, formatScoreAnnotationNames(choices.map(candidate => candidate.name)),
            `These simultaneous notes match ${candidateDetail(choices)}. The ensemble bass and harmonic function are unknown.`, source, 'above', { chordChoices: choices, evidenceNoteIds });
        // Avoid presenting a partial set of Roman alternatives as a resolved reading.
        const readings = context.frame ? exact.map(contextualCandidate) : [];
        if (readings.length && readings.every(candidate => candidate.roman !== null)) {
            const romans = [...new Set(readings.map(candidate => candidate.roman!))];
            add('roman', moment.index, moment.index, formatScoreAnnotationNames(romans),
                `${romanDetail(readings)}. The numeral shows the chord's position in your key.`, source, 'below', { evidenceNoteIds });
        }
    }

    const nonempty = analysis.moments.filter(moment => moment.kind !== 'empty');
    if (context.scale && nonempty.length) {
        const scale = resolveScaleRef(context.scale);
        if (scale && !analysis.diagnostics.includes('The selected scale is unsupported.')) {
            const outside = analysis.notes.filter(note => note.inScale === false).length;
            add('scale', nonempty[0].index, nonempty.at(-1)!.index,
                `${formatAccidentals(getKeyName(scale.tonic))} ${getScalePresentationName(scale.name)} · reference`,
                `${outside ? `${outside} note occurrence${outside === 1 ? '' : 's'} outside the reference collection.` : 'All observed notes belong to the reference collection.'} This scale checks note membership. Roman numerals use the key you set separately.`,
                'reference', 'above', { evidenceNoteIds: analysis.notes.map(note => note.id) });
        }
    }

    // Consecutive equal dyad intervals share one quiet label per explicit measure.
    let dyads: TabSelectionAnalysis['moments'] = [];
    const flushDyad = () => {
        const first = dyads[0];
        if (!first?.interval) return;
        const last = dyads[dyads.length - 1];
        const distance = Math.abs(first.interval.semitones);
        const pairs = dyads.slice(0, 3).map(moment => [...moment.notes].sort((a, b) => a.midi - b.midi).map(note => note.name).join(' + '));
        const tail = dyads.length > pairs.length ? ` · +${dyads.length - pairs.length} more pairs` : '';
        add('interval', first.index, last.index, first.interval.label,
            `${distance} semitone${distance === 1 ? '' : 's'} apart · ${pairs.join(' · ')}${tail}`,
            'observed', 'below', { evidenceNoteIds: dyads.flatMap(moment => moment.notes.map(note => note.id)) });
        dyads = [];
    };
    for (const moment of analysis.moments) {
        if (moment.kind !== 'dyad' || !moment.interval) { flushDyad(); continue; }
        const previous = dyads.at(-1);
        if (previous && (previous.interval?.label !== moment.interval.label || previous.measure !== moment.measure || previous.index + 1 !== moment.index)) flushDyad();
        dyads.push(moment);
    }
    flushDyad();

    const contourLabels = { ascending: 'Ascending line', descending: 'Descending line', level: 'Repeated note', mixed: 'Melodic line' };
    for (const run of analysis.melodicRuns) {
        // A specific repeated pattern explains a mixed run better than another generic span.
        if (run.contour === 'mixed' && analysis.repeatedPatterns.some(pattern => pattern.occurrences.some(occurrence => occurrence.start >= run.start && occurrence.end <= run.end))) continue;
        const sequence = notesInSpan(run.start, run.end).map(note => note.name);
        const preview = sequence.slice(0, 12).join(' → ');
        add('melody', run.start, run.end, contourLabels[run.contour],
            sequence.length > 12 ? `${preview} · +${sequence.length - 12} more notes` : preview, 'observed', 'below',
            { evidenceNoteIds: run.noteIds, melodicSteps: run.intervals });
    }
    // Keep the score readable; the full ranked pattern set stays in the analysis snapshot.
    const pattern = analysis.repeatedPatterns[0];
    if (pattern) {
        const ids = new Set<string>();
        for (const occurrence of pattern.occurrences) {
            for (let index = occurrence.start; index <= occurrence.end; index++) {
                for (const note of momentsByIndex.get(index)?.notes ?? []) ids.add(note.id);
            }
        }
        const evidenceNoteIds = [...ids];
        const steps = pattern.semitones.map(interval => interval > 0 ? `+${interval}` : String(interval)).join(' → ');
        const positions = pattern.occurrences.slice(0, 3).map(({ start, end }) => `${start + 1}–${end + 1}`).join(', ');
        const extra = pattern.occurrences.length > 3 ? ` · +${pattern.occurrences.length - 3} more` : '';
        const detail = `${steps} semitones · ${pattern.occurrences.length} occurrences · Positions ${positions}${extra}`;
        for (const occurrence of pattern.occurrences) {
            add('repeat', occurrence.start, occurrence.end, 'Repeated intervals', detail, 'observed', 'below', { evidenceNoteIds });
        }
    }
    for (const arpeggio of analysis.arpeggios) {
        const candidates = arpeggio.candidates.map(contextualCandidate);
        const notes = notesInSpan(arpeggio.start, arpeggio.end);
        add('arpeggio', arpeggio.start, arpeggio.end, `${formatScoreAnnotationNames(candidates.map(candidate => candidate.name))} arpeggio?`,
            `${pitchCollection(notes)} · Played one at a time, these notes could outline ${candidateDetail(candidates)}. The accompaniment is unknown.`,
            'candidate', 'above', { evidenceNoteIds: notes.map(note => note.id) });
    }
    for (const span of analysis.harmonicSpans) {
        if (span.basis !== 'whole-bar-collection') continue;
        const candidates = span.candidates.map(contextualCandidate);
        const notes = notesInSpan(span.start, span.end);
        const evidence = { evidenceNoteIds: notes.map(note => note.id) };
        const missingFifth = candidates.every(candidate => candidate.match === 'incomplete');
        if (missingFifth) {
            add('arpeggio', span.start, span.end, `${formatScoreAnnotationNames(candidates.map(candidate => candidate.name))} (no 5)?`,
                `${pitchCollection(notes)} · Grouping the whole bar suggests ${candidates.map(candidate => candidate.name).join(' or ')}. The fifth is missing from the TAB.`, 'candidate', 'above', evidence);
        }
        if (candidates.every(candidate => candidate.roman !== null)) {
            add('roman', span.start, span.end, `${formatScoreAnnotationNames([...new Set(candidates.map(candidate => candidate.roman!))])}?`,
                `${romanDetail(candidates)}. This assumes the whole bar outlines one chord.${missingFifth ? ' The fifth is missing.' : ''}`, 'candidate', 'below', evidence);
        }
    }
    for (const progression of analysis.progressionReadings) {
        // The observer requires adjacent spans, each a simultaneous chord or a complete single-note bar.
        add('progression', progression.start, progression.end, progression.label,
            progression.evidence, progression.source, 'below', { evidenceNoteIds: notesInSpan(progression.start, progression.end).map(note => note.id) });
    }
    return annotations;
}
