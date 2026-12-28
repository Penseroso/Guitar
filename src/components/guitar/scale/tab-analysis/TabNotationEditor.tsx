"use client";

import { useLayoutEffect, useRef, useState } from 'react';
import type { TabDocument, TabFraction, TabMoment } from '@/domain/tab/types';
import type { TabActiveCell, TabAnalysisAction } from '@/features/tab-analysis/state';
import { canSustainFromPrevious, normalizeTabFraction } from '@/domain/tab/input-capabilities';
import { hasTabJoinTimingConflict, hasTabSplitTimingConflict } from '@/domain/tab/editing';
import { suggestedBeatOffset } from '@/domain/tab/rhythm-entry';
import { SwipePicker } from '../../harmony/SwipePicker';
import { DurationChoices, durationName } from './DurationChoices';
import { commonDuration } from './ScoreRhythm';
import styles from './tab-analysis.module.css';

const fractionValue = (value?: TabFraction) => value ? `${value.numerator}/${value.denominator}` : '';
const fractionFromValue = (value: string): TabFraction | undefined => {
    if (!value) return undefined;
    const [numerator, denominator] = value.split('/').map(Number);
    return { numerator, denominator };
};
const meters = ['', '2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '9/8', '12/8'].map(value => ({ value, label: value || 'Unspecified' }));

/** The meter is currently score-wide; the bar header owns its entry, not its storage. */
export function TabMeasureEditor({ document, measure, dispatch }: { document: TabDocument; measure: number; dispatch: (action: TabAnalysisAction) => void }) {
    const value = fractionValue(document.meter);
    const options = meters.some(option => option.value === value) ? meters : [...meters, { value, label: value }];
    return <div role="group" aria-label={`Bar ${measure} meter`} className={styles.notationRow}>
        <span>Bar {measure} · Meter applies to all bars</span>
        <SwipePicker label="Time signature" value={value} options={options} onChange={next => dispatch({ type: 'set-meter', meter: fractionFromValue(next) })} />
    </div>;
}

export interface TabNotationDraftState { dirty: boolean; composing: boolean }
function PositionOffset({ moment, suggestion, dispatch, onDraftStateChange }: {
    moment: TabMoment;
    suggestion?: TabFraction;
    dispatch: (action: TabAnalysisAction) => void;
    onDraftStateChange?: (state: TabNotationDraftState) => void;
}) {
    const savedNumerator = moment.beatOffset?.numerator.toString() ?? '';
    const savedDenominator = moment.beatOffset?.denominator.toString() ?? '1';
    const [numerator, setNumerator] = useState(savedNumerator);
    const [denominator, setDenominator] = useState(savedDenominator);
    const composing = useRef(false);
    const report = (n: string, d: string, ime = composing.current) => onDraftStateChange?.({
        dirty: n !== savedNumerator || d !== savedDenominator, composing: ime,
    });
    useLayoutEffect(() => {
        onDraftStateChange?.({ dirty: false, composing: false });
        return () => onDraftStateChange?.({ dirty: false, composing: false });
    }, [moment.id, onDraftStateChange]);
    const valid = /^\d{1,4}$/.test(numerator) && /^\d{1,4}$/.test(denominator)
        && Number(numerator) <= 1024 && Number(denominator) >= 1 && Number(denominator) <= 1024;
    const dirty = numerator !== savedNumerator || denominator !== savedDenominator;
    return <div className={styles.notationRow} onCompositionStart={() => { composing.current = true; report(numerator, denominator, true); }}
        onCompositionEnd={() => { composing.current = false; report(numerator, denominator, false); }}
        onKeyDown={event => { if (event.nativeEvent.isComposing || composing.current) event.stopPropagation(); }}>
        <span>Start · quarter notes from bar start</span>
        <div className={styles.notationFraction}>
            <input type="text" inputMode="numeric" aria-label="Start numerator" placeholder="Unknown" value={numerator} onChange={event => { setNumerator(event.target.value); report(event.target.value, denominator); }} />
            <span aria-hidden="true">/</span>
            <input type="text" inputMode="numeric" aria-label="Start denominator" value={denominator} onChange={event => { setDenominator(event.target.value); report(numerator, event.target.value); }} />
            <button type="button" className={styles.textAction} disabled={!valid} onClick={() => {
                if (composing.current) return;
                const offset = normalizeTabFraction({ numerator: Number(numerator), denominator: Number(denominator) }, true);
                if (!offset) return;
                setNumerator(String(offset.numerator)); setDenominator(String(offset.denominator));
                onDraftStateChange?.({ dirty: false, composing: false });
                dispatch({ type: 'set-beat-offset', momentId: moment.id, offset });
            }}>Set start</button>
            {dirty && <button type="button" className={styles.textAction} onClick={() => {
                if (composing.current) return;
                setNumerator(savedNumerator); setDenominator(savedDenominator);
                onDraftStateChange?.({ dirty: false, composing: false });
            }}>Cancel start input</button>}
            {!dirty && suggestion && <button type="button" className={styles.textAction} onClick={() => {
                if (!composing.current) dispatch({ type: 'set-beat-offset', momentId: moment.id, offset: suggestion });
            }}>Use suggested start · {suggestion.denominator === 1 ? suggestion.numerator : fractionValue(suggestion)}</button>}
            {moment.beatOffset && <button type="button" className={styles.textAction} onClick={() => { if (!composing.current) dispatch({ type: 'set-beat-offset', momentId: moment.id, offset: undefined }); }}>Clear start</button>}
        </div>
    </div>;
}

/** Written starts are always optional, even with a known duration. */
export function TabNotationEditor({ document, cell, range, dispatch, onClose, onDraftStateChange }: {
    document: TabDocument; cell: TabActiveCell; range?: readonly TabMoment[];
    dispatch: (action: TabAnalysisAction) => void; onClose?: () => void;
    onDraftStateChange?: (state: TabNotationDraftState) => void;
}) {
    const moment = document.moments.find(item => item.id === cell.momentId);
    if (!moment) return null;
    const note = moment.notes.find(item => item.string === cell.string);
    const sustain = moment.sustains?.find(item => document.moments.some(onset => onset.notes.some(source => source.id === item.noteId && source.string === cell.string)));
    const muted = !!moment.mutes?.some(item => item.string === cell.string);
    const duration = range ? commonDuration(range) : moment.rest?.duration ?? note?.duration ?? sustain?.duration;
    const next = document.moments[moment.index + 1];
    const hasBarline = !!next && next.measure !== moment.measure;
    const conflict = hasBarline ? hasTabJoinTimingConflict(document, moment.id) : hasTabSplitTimingConflict(document, moment.id);
    return <div role="group" aria-label={`Position ${moment.index + 1} notation`}>
        <div className={styles.notationRow}>
            <span>Position {moment.index + 1} · Bar {moment.measure} · String {cell.string + 1}</span>
            {onClose && <button className={styles.textAction} type="button" aria-label="Close position editor" onClick={onClose}>×</button>}
        </div>
        <div className={styles.notationRow}>
            <span>{moment.rest ? 'Whole position · rest' : `String ${cell.string + 1} · ${sustain ? 'tied continuation' : muted ? 'muted' : note ? `fret ${note.fret}` : 'empty'}`}</span>
            <div className={styles.actions}>
                <button type="button" className={styles.textAction} aria-pressed={!!moment.rest} onClick={() => dispatch({ type: 'set-rest', momentId: moment.id, enabled: !moment.rest })}>Rest</button>
                <button type="button" className={styles.textAction} aria-pressed={muted} onClick={() => dispatch({ type: 'set-mute', ...cell, enabled: !muted })}>Mute x</button>
                <button type="button" className={styles.textAction} aria-pressed={!!sustain} disabled={!sustain && !canSustainFromPrevious(document, moment.id, cell.string)} onClick={() => dispatch({ type: 'set-sustain', ...cell, enabled: !sustain })}>Tie previous</button>
            </div>
        </div>
        {(range || note || sustain || moment.rest) && <div className={styles.notationRow}>
            <span>Duration · {range && `All notes in positions ${range[0].index + 1}–${range[range.length - 1].index + 1} · `}{duration === null ? 'Mixed' : durationName(duration)}</span>
            <DurationChoices value={duration} onChange={duration => dispatch({ type: 'choose-duration', duration })} />
        </div>}
        <PositionOffset key={`${moment.id}:${fractionValue(moment.beatOffset)}`} moment={moment}
            suggestion={suggestedBeatOffset(document, moment.id)} dispatch={dispatch} onDraftStateChange={onDraftStateChange} />
        <div className={styles.notationRow}>
            <button type="button" className={styles.textAction} aria-pressed={hasBarline}
                disabled={conflict || (!hasBarline && (document.measureCount >= 1024 || (!next && document.moments.length >= 1024)))}
                onClick={() => dispatch({ type: hasBarline ? 'join-measure' : 'split-measure', afterId: moment.id })}>
                {hasBarline ? 'Remove barline after position' : 'Add barline after position'}
            </button>
            {conflict && <span className={styles.meta}>Clear starts in {hasBarline ? 'the following bar' : 'positions after this one'} before changing this barline.</span>}
        </div>
        {!!note?.techniques?.length && <p className={styles.meta}>Techniques: {note.techniques.map(technique => {
            if ('targetFret' in technique) return `${technique.kind} target ${technique.targetFret} (fret-equivalent)`;
            if ('toNoteId' in technique) {
                const target = document.moments.flatMap(item => item.notes).find(item => item.id === technique.toNoteId);
                return `${technique.kind} to fret ${target?.fret ?? '?'}`;
            }
            return 'vibrato';
        }).join(' · ')}</p>}
    </div>;
}
