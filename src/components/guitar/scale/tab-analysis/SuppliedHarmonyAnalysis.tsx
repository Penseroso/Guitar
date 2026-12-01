"use client";

import { useMemo, useState } from 'react';
import type { TonalFrame } from '@/domain/harmony/types';
import { getNoteName } from '@/domain/shared/notes';
import { formatAccidentals } from '@/domain/shared/spelling';
import { serializeExactTime } from '@/domain/tab/exact-time';
import { observeSuppliedProgression, type ChordPlacementMode } from '@/domain/tab/progression-observation';
import { analyzeSuppliedMelody } from '@/domain/tab/supplied-melody';
import { describeSuppliedChord, type SuppliedChordRow } from '@/domain/tab/supplied-harmony';
import type { TabDocument } from '@/domain/tab/types';
import type { TabAcrossBarsWrittenTimeSnapshot } from '@/domain/tab/written-time-across-bars';
import { PageControls } from './PageControls';
import { SuppliedHarmonyKeyReference } from './SuppliedHarmonyKeyReference';
import type { TabEvidenceTarget } from './tab-evidence';
import { ScoreReadingStrip } from './ScoreReadingStrip';
import readingStyles from './score-reading.module.css';
import styles from './supplied-harmony.module.css';

const PAGE_SIZE = 8;
const pageFor = (page: number, count: number) => Math.max(0, Math.min(page, Math.ceil(count / PAGE_SIZE) - 1));
const formattedDegree = (degree: string | null) => degree ? formatAccidentals(degree) : 'Outside formula';
const timeLabel = (time: ReturnType<typeof serializeExactTime>) => time.denominator === '1' ? time.numerator : `${time.numerator}/${time.denominator}`;
function chordEvidence(document: TabDocument, chords: readonly SuppliedChordRow[], written?: TabAcrossBarsWrittenTimeSnapshot): TabEvidenceTarget {
    const momentIds: string[] = [], noteIds: string[] = [];
    for (const chord of chords) {
        if (chord.placement?.kind === 'positions') {
            momentIds.push(...document.moments.slice(chord.placement.first, chord.placement.last + 1).map(moment => moment.id));
        } else if (written?.sourceDocument === document) {
            const details = describeSuppliedChord(document, chord, { scale: null, frame: null }, written);
            noteIds.push(...details?.notes.map(note => note.noteId) ?? []);
        }
    }
    return { ...(momentIds.length ? { momentIds: [...new Set(momentIds)] } : {}),
        ...(noteIds.length ? { noteIds: [...new Set(noteIds)] } : {}) };
}

export function SuppliedHarmonyAnalysis({ document, rows, mode, frame, written, selected, sharedProgression, sharedMelody, onToggleNote, onRevealEvidence, onSetKeyReference }: {
    document: TabDocument;
    rows: readonly SuppliedChordRow[];
    mode: ChordPlacementMode;
    frame: TonalFrame | null;
    written?: TabAcrossBarsWrittenTimeSnapshot;
    selected: readonly string[];
    sharedProgression?: ReturnType<typeof observeSuppliedProgression>;
    sharedMelody?: ReturnType<typeof analyzeSuppliedMelody>;
    onToggleNote: (id: string) => void;
    onRevealEvidence?: (target: TabEvidenceTarget, origin: HTMLElement) => void;
    onSetKeyReference?: (frame: TonalFrame) => void;
}) {
    const [progressionPage, setProgressionPage] = useState(0);
    const [melodyPage, setMelodyPage] = useState(0);
    const progression = useMemo(() => sharedProgression ?? observeSuppliedProgression(rows, mode, frame), [sharedProgression, rows, mode, frame]);
    const melody = useMemo(() => sharedMelody ?? analyzeSuppliedMelody(document, progression, mode, selected, written),
        [sharedMelody, document, progression, mode, selected, written]);
    const progressionPageIndex = pageFor(progressionPage, progression.transitions.length);
    const visibleTransitions = useMemo(() => progression.transitions.slice(progressionPageIndex * PAGE_SIZE, (progressionPageIndex + 1) * PAGE_SIZE),
        [progression.transitions, progressionPageIndex]);
    const canRevealEvidence = !!onRevealEvidence;
    const writtenEvidence = useMemo(() => canRevealEvidence && mode === 'written-time' && written?.sourceDocument === document && written.data.status === 'ready'
        ? new Map(visibleTransitions.map(({ prefix, from, to }) => [from.entry.id, chordEvidence(document, prefix ? [prefix, from, to] : [from, to], written)]))
        : null, [canRevealEvidence, document, mode, written, visibleTransitions]);
    const patterns = [
        ...melody.shapes.map(shape => ({
            key: `shape-${shape.middle.id}`,
            title: shape.kind === 'passing' ? 'Possible passing motion' : 'Possible neighbor motion',
            evidence: `${shape.before.name} → ${shape.middle.name} → ${shape.after.name} · ${shape.middle.chord!.chord.name} · Positions ${shape.before.position + 1}–${shape.after.position + 1}`,
            target: { noteIds: [shape.before.id, shape.middle.id, shape.after.id] },
        })),
        ...melody.held.map(change => ({
            key: `held-${change.note.id}-${change.to.entry.id}`,
            title: `${change.note.name} across ${change.from.chord.name} → ${change.to.chord.name}`,
            evidence: `${formattedDegree(change.fromDegree)} → ${formattedDegree(change.toDegree)} · Written boundary ${timeLabel(serializeExactTime(change.boundary))} · Position ${change.note.position + 1}`,
            target: { noteIds: [change.note.id] },
        })),
        ...melody.suspensions.map(pattern => ({
            key: `suspension-${pattern.note.id}-${pattern.to.entry.id}`,
            title: 'Possible written 4–3 suspension',
            evidence: `${pattern.note.name} prepared in ${pattern.from.chord.name}, written across ${pattern.to.chord.name}, then ${pattern.next.name} · Positions ${pattern.note.position + 1} → ${pattern.next.position + 1}`,
            target: { noteIds: [pattern.note.id, pattern.next.id] },
        })),
    ];
    const patternPage = pageFor(melodyPage, patterns.length);
    return <>
        <ScoreReadingStrip document={document} chords={progression.chords} melody={melody}
            conflict={progression.conflict || progression.needsReview > 0} written={mode === 'written-time'}
            onRevealEvidence={onRevealEvidence} onToggleNote={onToggleNote} />
        {progression.needsReview > 0 && <p>Review unplaced chords before reading the progression.</p>}
        {progression.conflict && <p>Resolve overlapping chord placements first.</p>}
        {visibleTransitions.length > 0 && <>
            <h4 className={styles.analysisTitle}>Chord relationships</h4>
            <ul className={readingStyles.relationships} aria-label="Chord relationships">
                {visibleTransitions.map(({ from, to, adjacent, prefix, reading, facts }) => {
                    const chords = prefix ? [prefix, from, to] : [from, to];
                    const names = chords.map(row => row.chord.name);
                    const target = writtenEvidence?.get(from.entry.id);
                    const label = names.join(adjacent ? ' → ' : ' · ');
                    const caption = <>
                        <strong>{label}</strong>
                        {!adjacent && <span className={readingStyles.facts}>Unassigned span between chords</span>}
                        {reading && <span>{reading.label} · {reading.kind === 'tritone' ? 'Possible tritone substitute approach · Jazz/pop'
                            : reading.kind === 'applied' ? 'Possible secondary dominant' : 'Dominant motion'}</span>}
                        {facts && <span className={readingStyles.facts}>Shared · {facts.shared.map(pitch => getNoteName(pitch)).join(', ') || 'None'}</span>}
                    </>;
                    const cadence = reading?.kind === 'tonic' && (reading.endingEvidence.length > 0
                        ? `Cadence needs ${reading.endingEvidence.join(', ').toLowerCase()}`
                        : reading.endingUnsupported ? 'Chord pair outside the supported cadence vocabulary' : null);
                    return <li key={from.entry.id}>
                        {onRevealEvidence && (mode === 'positions' || !!target?.noteIds?.length)
                            ? <button type="button" className={readingStyles.relationship} data-evidence-action="true"
                                aria-label={`Show on tab: ${names.join(' to ')}`}
                                onClick={event => onRevealEvidence(target ?? chordEvidence(document, chords), event.currentTarget)}>{caption}</button>
                            : <div className={readingStyles.relationship}>{caption}</div>}
                        {cadence && <details><summary>Cadence</summary><p>{cadence}</p></details>}
                    </li>;
                })}
            </ul>
            <PageControls page={progressionPageIndex} count={Math.ceil(progression.transitions.length / PAGE_SIZE)}
                name="Chord relationship pages" onChange={setProgressionPage} />
        </>}
        {onSetKeyReference ? <SuppliedHarmonyKeyReference frame={progression.frame} onApply={onSetKeyReference}/>
            : progression.frame ? <p>Key reference · {formatAccidentals(progression.frame.tonic)} {progression.frame.mode}</p> : null}
        {patterns.length > 0 && <>
            <h4 className={styles.analysisTitle}>Melodic readings</h4>
            <ul className={readingStyles.observations} aria-label="Melodic readings">
                {patterns.slice(patternPage * PAGE_SIZE, (patternPage + 1) * PAGE_SIZE).map(pattern => <li key={pattern.key}>
                    {onRevealEvidence ? <button type="button" className={readingStyles.observation} data-evidence-action="true"
                        aria-label={`Show on tab: ${pattern.title}`} onClick={event => onRevealEvidence(pattern.target, event.currentTarget)}>
                        <strong>{pattern.title}</strong><small>{pattern.evidence}</small>
                    </button> : <p><strong>{pattern.title}</strong> · {pattern.evidence}</p>}
                </li>)}
            </ul>
            <PageControls page={patternPage} count={Math.ceil(patterns.length / PAGE_SIZE)}
                name="Melodic reading pages" onChange={setMelodyPage} />
        </>}
    </>;
}
