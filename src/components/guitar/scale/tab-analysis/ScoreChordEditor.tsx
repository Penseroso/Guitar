'use client';

import React, { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { getKeyName } from '@/domain/shared/keys';
import { formatAccidentals } from '@/domain/shared/spelling';
import { resolveChord } from '@/domain/harmony/roman';
import type { ChordRef, TonalFrame } from '@/domain/harmony/types';
import { buildTabChordCandidates, type TabChordCandidate } from '@/domain/tab/chord-candidates';
import { createTabCandidateFormatter } from '@/domain/tab/contextual-spelling';
import { compareTabChordAtPosition, formatTabChordSymbol, parseTabChordSymbol } from '@/domain/tab/chord-symbol';
import type { TabMoment } from '@/domain/tab/types';
import styles from './tab-score-editor.module.css';

export function ScoreChordEditor({ moment, position, range, existing, choices, frame, origin, stale, onSave, onClose, onRead, onHighlight }: {
    moment: TabMoment;
    position: number;
    range?: string;
    existing?: ChordRef;
    choices?: readonly TabChordCandidate[];
    frame: TonalFrame | null;
    origin: HTMLButtonElement;
    stale: boolean;
    onSave: (chord: ChordRef) => string | null;
    onClose: () => void;
    onRead?: () => void;
    onHighlight: (noteIds: ReadonlySet<string> | null) => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const field = useRef<HTMLInputElement>(null);
    const composing = useRef(false);
    const [text, setText] = useState(() => existing ? formatTabChordSymbol(existing) : '');
    const [error, setError] = useState('');
    const id = useId();
    const chord = useMemo(() => parseTabChordSymbol(text), [text]);
    const comparison = useMemo(() => chord ? compareTabChordAtPosition(moment, chord) : null, [moment, chord]);
    const candidates = useMemo(() => {
        if (existing) return [];
        if (choices) return choices;
        const pitches = [...new Set(moment.notes.map(note => note.pitchClass))].sort((a, b) => a - b);
        return pitches.length < 2 || moment.notes.length < 3 ? [] : buildTabChordCandidates(pitches)
            .filter(candidate => candidate.match === 'exact').map(createTabCandidateFormatter(frame, 'chord-label'));
    }, [moment, frame, existing, choices]);
    const sourcePitches = useMemo(() => {
        if (!candidates.length) return [];
        const exactName = candidates.length === 1 ? parseTabChordSymbol(candidates[0].name) : null;
        const tones = exactName ? resolveChord(exactName).tones : [];
        const pitches = new Set([...moment.notes].sort((a, b) => a.midi - b.midi).map(note => note.pitchClass));
        return [...pitches].map(pitch => formatAccidentals(tones.find(tone => tone.pitchClass === pitch)?.name ?? getKeyName(pitch)));
    }, [candidates, moment]);
    useLayoutEffect(() => {
        onHighlight(comparison && !stale ? new Set(comparison.extra.flatMap(tone => tone.noteIds)) : null);
        return () => onHighlight(null);
    }, [comparison, stale, onHighlight]);
    useLayoutEffect(() => {
        const node = dialog.current!;
        // The modal keeps the score and project actions inert until an explicit save or cancel.
        if (node.showModal) node.showModal(); else node.setAttribute('open', '');
        field.current?.focus({ preventScroll: true });
        field.current?.select();
        return () => { if (node.open && node.close) node.close(); };
    }, []);
    useLayoutEffect(() => {
        const node = dialog.current!;
        const place = () => {
            const anchor = origin.getBoundingClientRect(), box = node.getBoundingClientRect();
            const vv = window.visualViewport;
            const left = vv?.offsetLeft ?? 0, top = vv?.offsetTop ?? 0;
            const right = left + (vv?.width ?? window.innerWidth), bottom = top + (vv?.height ?? window.innerHeight);
            const preferredTop = anchor.top - box.height >= top + 4 ? anchor.top - box.height : anchor.bottom;
            node.style.left = `${Math.max(left + 4, Math.min(anchor.left, right - box.width - 4))}px`;
            node.style.top = `${Math.max(top + 4, Math.min(preferredTop, bottom - box.height - 4))}px`;
        };
        place();
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
        observer?.observe(node);
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        window.visualViewport?.addEventListener('resize', place);
        return () => {
            observer?.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true);
            window.visualViewport?.removeEventListener('resize', place);
        };
    }, [origin]);
    function save(value: ChordRef | null) {
        if (composing.current || stale) return;
        if (!value) { setError('Enter a supported chord name.'); return; }
        setError(onSave(value) ?? '');
    }
    return <dialog ref={dialog} className={styles.chordEditor} aria-label={`Chord at position ${position}`} data-inline-chord-draft data-project-draft
        onCancel={event => { event.preventDefault(); if (!composing.current) onClose(); }}
        onKeyDown={event => {
            if (event.nativeEvent.isComposing || composing.current) return;
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
            if (event.key === 'Enter' && event.target === field.current) { event.preventDefault(); save(chord); }
        }}>
        <div className={styles.chordCaption}>Bar {moment.measure} · {range ?? `Position ${position}`}</div>
        <div className={styles.chordField}>
            <input ref={field} aria-label="Chord name" aria-describedby={id} placeholder="Chord name" autoComplete="off" autoCapitalize="none" spellCheck={false}
                value={text} onChange={event => { setText(event.target.value); setError(''); }}
                onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
            <button type="button" aria-label="Save chord name" title="Save" disabled={stale || !chord} onClick={() => save(chord)}><Check size={16} /></button>
            <button type="button" aria-label="Cancel chord name" title="Cancel" onClick={() => { if (!composing.current) onClose(); }}><X size={16} /></button>
        </div>
        <div id={id} role="status" className={styles.chordComparison}>
            {range && comparison?.hasNotes && <small>Frets at position {position}</small>}
            {stale ? 'Score changed. Reopen this position.' : error ? error : comparison?.hasNotes && <>
                {!comparison.extra.length && !comparison.missing.length && !comparison.bassDifference && <span>✓ {formatTabChordSymbol(chord!)}</span>}
                {comparison.extra.map(tone => <span key={tone.name}>{tone.name} · {tone.degree} <small>outside</small></span>)}
                {comparison.missing.map(tone => <span key={tone.name}>{tone.name} · {tone.degree} <small>unplayed</small></span>)}
                {comparison.bassDifference && <span>Lowest {comparison.bassDifference.observed} · Slash {comparison.bassDifference.expected}</span>}
            </>}
        </div>
        {!stale && sourcePitches.length > 0 && <p className={styles.chordPitches} aria-label="Observed pitches">
            {sourcePitches.join(' · ')}
        </p>}
        {!existing && !stale && candidates.length > 0 && <div className={styles.chordChoices} role="group" aria-label="Matching chord names">
            {candidates.map(candidate => <button key={candidate.key} type="button" aria-label={`Use ${candidate.name} at position ${position}`} onClick={() => save(candidate.chord)}>{candidate.name}</button>)}
        </div>}
        {onRead && !stale && <button type="button" className={styles.chordRead} disabled={!existing || text !== formatTabChordSymbol(existing)} onClick={onRead}>Chord reading</button>}
    </dialog>;
}
