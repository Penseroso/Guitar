"use client";

import { useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { Check, Crosshair, Pencil, Plus, Trash2, X } from 'lucide-react';
import { CHORD_REGISTRY_LIST } from '@/domain/chord/registry';
import { resolveChord } from '@/domain/harmony/roman';
import type { ChordRef, TonalFrame } from '@/domain/harmony/types';
import { formatAccidentals } from '@/domain/shared/spelling';
import { isValidTabMeter } from '@/domain/tab/input-capabilities';
import { compareExactTimes } from '@/domain/tab/exact-time';
import { observeTabAcrossBarsWrittenTime } from '@/domain/tab/written-time-across-bars';
import {
    describeSuppliedChord, parseChordBoundary, prepareSuppliedChord, selectedChordPositions,
    type PositionChordBinding, type SaveChordError, type SuppliedChordRow, type SuppliedTabChord, type WrittenChordBinding,
} from '@/domain/tab/supplied-harmony';
import type { TabDocument, TabSelection } from '@/domain/tab/types';
import { SwipePicker } from '../../harmony/SwipePicker';
import type { TabWrittenPointReferences } from '@/domain/tab/written-point-analysis';
import type { ProjectReading } from '@/features/tab-analysis/project';
import type { TabAnalysisAction } from '@/features/tab-analysis/state';
import { PageControls } from './PageControls';
import { SuppliedHarmonyAnalysis } from './SuppliedHarmonyAnalysis';
import { resolveTabEvidence, type TabEvidenceTarget } from './tab-evidence';
import type { ScoreHarmonyLayer, ScoreHarmonyNote } from './score-harmony-layer';
import { observeSuppliedProgression } from '@/domain/tab/progression-observation';
import { analyzeSuppliedMelody } from '@/domain/tab/supplied-melody';
import shared from './written-time-panel.module.css';
import styles from './supplied-harmony.module.css';

type Mode = SuppliedTabChord['binding']['kind'];
type HarmonyState = { scoreId: number; originsRevision: number; suppliedHarmony: readonly SuppliedTabChord[] };
type Draft = {
    id: string;
    scoreId: number;
    document: TabDocument;
    mode: Mode;
    positions: PositionChordBinding | null;
    chord: ChordRef;
    start: string;
    end: string;
};
const PAGE_SIZE = 8;
const ROOTS = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];
const ROOT_OPTIONS = [{ value: '', label: 'Choose root' }, ...ROOTS.map(value => ({ value, label: formatAccidentals(value) }))];
const QUALITY_OPTIONS = [{ value: '', label: 'Choose quality' }, ...CHORD_REGISTRY_LIST.map(({ id, symbol }) => ({
    value: id, label: id === 'major' ? 'Major' : id === 'minor' ? 'Minor' : symbol,
}))];
const exactLabel = (time: { numerator: string; denominator: string }) => time.denominator === '1'
    ? time.numerator : `${time.numerator}/${time.denominator}`;
const errorMessage: Record<SaveChordError, string> = {
    'unsupported-chord': 'Choose a supported chord spelling and bass.',
    'unavailable-range': 'Check the chord boundaries.',
    overlap: 'This range overlaps a supplied chord. Change its boundaries or edit that chord.',
};

function writtenRangeLabel(binding: WrittenChordBinding) {
    return `${exactLabel(binding.start)}–${exactLabel(binding.end)}`;
}

function rangeLabel(row: SuppliedChordRow, document: TabDocument) {
    const { placement, entry } = row;
    if (placement?.kind === 'positions') {
        if (placement.first === placement.last) return `Position ${placement.first + 1}`;
        return `Positions ${placement.first + 1}–${placement.last + 1}`;
    }
    if (entry.binding.kind === 'written-time') return `${writtenRangeLabel(entry.binding)} quarter notes`;
    return positionLabel(entry.binding, document);
}

function positionLabel(binding: PositionChordBinding, document: TabDocument) {
    const first = document.moments.findIndex(moment => moment.id === binding.firstId);
    const last = document.moments.findIndex(moment => moment.id === binding.lastId);
    if (first >= 0 && last >= first) return first === last ? `Position ${first + 1}` : `Positions ${first + 1}–${last + 1}`;
    return 'Position range unavailable';
}
function compareRows(a: SuppliedChordRow, b: SuppliedChordRow) {
    const left = a.placement, right = b.placement;
    if (left?.kind === 'positions' && right?.kind === 'positions') return left.first - right.first;
    if (left?.kind === 'written-time' && right?.kind === 'written-time') return compareExactTimes(left.start, right.start);
    return Number(!!right) - Number(!!left);
}

export function SuppliedHarmonyPanel({ document, selection, harmony, rows, references, onEdit, onRevealEvidence, requestedChord, renderLayout, onSetKeyReference, onChooseMelody, initialReading, onReadingChange, onReturnToScore, dismissRef, onOpen }: {
    onOpen?: () => void;
    onReturnToScore?: () => void;
    dismissRef?: Ref<() => boolean>;
    initialReading?: ProjectReading;
    onReadingChange?: (document: TabDocument, reading: ProjectReading) => void;
    document: TabDocument;
    selection: TabSelection;
    harmony: HarmonyState;
    rows: readonly SuppliedChordRow[];
    references?: TabWrittenPointReferences;
    onEdit: (action: TabAnalysisAction) => void;
    onRevealEvidence?: (target: TabEvidenceTarget, origin: HTMLElement) => void;
    requestedChord?: { id: string; request: number; origin?: HTMLButtonElement };
    renderLayout?: (trigger: ReactNode, body: ReactNode, selectionActions: ReactNode, layer: ScoreHarmonyLayer | null, layerControl: ReactNode, panelDraftOpen: boolean) => ReactNode;
    onSetKeyReference?: (frame: TonalFrame) => void;
    onChooseMelody?: (origin: HTMLButtonElement, read: (ids: string[]) => void, currentIds: readonly string[]) => void;
}) {
    const [open, setOpen] = useState(false);
    const [mode, setMode] = useState<Mode>(initialReading?.mode ?? 'positions');
    const [draft, setDraft] = useState<Draft | null>(null);
    const [chosenId, setChosenId] = useState<string | null>(null);
    const [listPage, setListPage] = useState(0);
    const [notePage, setNotePage] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [readingOpen, setReadingOpen] = useState(false);
    const [degreesVisible, setDegreesVisible] = useState(false);
    const [closedLayerSource, setClosedLayerSource] = useState<{ document: TabDocument; rows: readonly SuppliedChordRow[] } | null>(null);
    const [layerSubject, setLayerSubject] = useState<'chord' | 'melody'>('melody');
    const [openingSource, setOpeningSource] = useState<'trigger' | 'score'>('trigger');
    const [handledRequest, setHandledRequest] = useState<{ id: string; request: number; accepted: boolean; origin?: HTMLButtonElement } | null>(null);
    const [requestNotice, setRequestNotice] = useState<string | null>(null);
    const [melody, setMelody] = useState<{ document: TabDocument; ids: string[] }>({ document, ids: initialReading?.ids ?? [] });
    const currentMelody = melody.document === document ? melody : { document, ids: [] };
    if (melody !== currentMelody) setMelody(currentMelody);
    useLayoutEffect(() => { onReadingChange?.(document, { mode, ids: currentMelody.ids }); }, [document, mode, currentMelody.ids, onReadingChange]);
    const degreeDescription = useId();
    const composing = useRef(false);
    const toggle = useRef<HTMLButtonElement>(null);
    const add = useRef<HTMLButtonElement>(null);
    const placementSummary = useRef<HTMLElement>(null);
    const editButton = useRef<HTMLButtonElement>(null);
    const returnAfterEdit = useRef<'edit' | 'add' | null>(null);
    const draftOrigin = useRef<HTMLButtonElement | null>(null);
    const editorHeading = useRef<HTMLHeadingElement>(null);
    const progressionButton = useRef<HTMLButtonElement>(null);
    const analysisHeading = useRef<HTMLHeadingElement>(null);
    const detailHeading = useRef<HTMLHeadingElement>(null);
    const bodyHeading = useRef<HTMLHeadingElement>(null);
    const panelBody = useRef<HTMLElement>(null);
    const pendingReveal = useRef<{ origin?: HTMLButtonElement } | null>(null);
    const [bodyFocusRequest, setBodyFocusRequest] = useState(0);
    const meter = document.meter;
    const hasMeter = !!meter && isValidTabMeter(meter);
    const selectedPositions = selectedChordPositions(document, selection);
    const entries = rows.filter(row => row.entry.binding.kind === mode).sort(compareRows);
    const chosen = rows.find(row => row.entry.id === chosenId && row.entry.binding.kind === mode);
    const listPages = Math.ceil(entries.length / PAGE_SIZE);
    const currentListPage = Math.max(0, Math.min(listPage, listPages - 1));
    const layerAvailable = !!renderLayout && !draft;
    const readingMelody = readingOpen && currentMelody.ids.length > 0;
    // Written chord roles belong to the selected overlap; the melody detail uses the note's onset.
    const selectedMelody = mode === 'positions' && readingMelody && layerSubject === 'melody';
    const showChord = open || (layerAvailable && degreesVisible && !selectedMelody);
    const observeWritten = mode === 'written-time' && !draft && ((showChord && !!chosen?.placement)
        || (open && readingOpen && entries.length > 0 && (readingMelody || !!onRevealEvidence)));
    const written = useMemo(() => observeWritten
        ? observeTabAcrossBarsWrittenTime(document, 1, { model: 'regular-bar-origins' }) : undefined, [document, observeWritten]);
    const details = useMemo(() => showChord && chosen
        ? describeSuppliedChord(document, chosen, references ?? { scale: null, frame: null }, written)
        : null, [showChord, chosen, document, references, written]);
    const detailNotes = details?.notes ?? [];
    // The details and score share the same interpretation, including ambiguous and unassigned notes.
    const readProgression = !draft && readingOpen && entries.length > 0
        && (open || (layerAvailable && degreesVisible && selectedMelody));
    const frame = references?.frame ?? null;
    const progression = useMemo(() => readProgression ? observeSuppliedProgression(rows, mode, frame) : null,
        [readProgression, rows, mode, frame]);
    const melodyReading = useMemo(() => progression ? analyzeSuppliedMelody(document, progression, mode, currentMelody.ids, written) : null,
        [progression, document, mode, currentMelody.ids, written]);
    const layer = useMemo<ScoreHarmonyLayer | null>(() => {
        if (!layerAvailable || !degreesVisible) return null;
        const notes = new Map<string, ScoreHarmonyNote>();
        const motions = new Map<string, { fromId: string; semitones: number }>();
        let label: string;
        let accessibleLabel: string | undefined;
        if (selectedMelody && melodyReading) {
            label = 'Selected melody';
            for (const note of melodyReading.notes) {
                if (note.chord) notes.set(note.id, { name: note.name, chordName: note.chord.chord.name, degree: note.degree });
            }
            for (const { from, to, semitones } of melodyReading.motions) {
                motions.set(to.id, { fromId: from.id, semitones });
            }
        } else if (!selectedMelody && chosen?.chord && chosen.placement && details) {
            const chordName = chosen.chord.name;
            label = chordName;
            if (chosen.entry.binding.kind === 'written-time') {
                const range = writtenRangeLabel(chosen.entry.binding);
                label = `${chordName} · ${range} ♩`;
                accessibleLabel = `${chordName}, ${range} quarter notes from score start`;
            }
            for (const note of details.notes) {
                notes.set(note.noteId, { name: note.name, chordName, degree: note.chordDegree, writtenRelation: note.written?.relation });
            }
        } else return null;
        const ids = new Set(notes.keys());
        for (const [toId, { fromId }] of motions) { ids.add(fromId); ids.add(toId); }
        return ids.size && resolveTabEvidence(document, { noteIds: [...ids] }) ? { label, accessibleLabel, notes, motions } : null;
    }, [layerAvailable, degreesVisible, selectedMelody, melodyReading, chosen, details, document]);
    const chordLayerAvailable = layerAvailable && !!chosen?.chord && !!chosen.placement
        && (detailNotes.length > 0 || (!showChord && chosen.placement.kind === 'positions'));
    const melodyLayerAvailable = layerAvailable && mode === 'positions' && readingMelody && entries.length > 0
        && (!melodyReading || melodyReading.motions.length > 0 || melodyReading.notes.some(note => note.chord));
    const hasLayerSource = selectedMelody ? melodyLayerAvailable : chordLayerAvailable;
    // Keep the score switch reachable while the detail panel is closed, without running a hidden analysis.
    const retainedSource = !open && closedLayerSource?.document === document && closedLayerSource.rows === rows;
    const layerControl = (hasLayerSource || retainedSource)
        ? <div className={styles.actions}><button type="button" className={shared.action} aria-pressed={degreesVisible}
            onClick={() => setDegreesVisible(visible => !visible)}>Chord degrees</button></div> : null;
    const notePages = Math.ceil(detailNotes.length / PAGE_SIZE);
    const currentNotePage = Math.max(0, Math.min(notePage, notePages - 1));
    const selectedRange = selection.start === selection.end
        ? `Position ${selection.start + 1}` : `Positions ${Math.min(selection.start, selection.end) + 1}–${Math.max(selection.start, selection.end) + 1}`;
    const selectedMoments = useMemo(() => document.moments.slice(Math.min(selection.start, selection.end), Math.max(selection.start, selection.end) + 1),
        [document, selection.start, selection.end]);
    const singleNoteRange = useMemo(() => selectedMoments.length > 0 && selectedMoments.every(moment => moment.notes.length === 1 && !moment.rest)
        ? selectedMoments.map(moment => moment.notes[0].id) : null, [selectedMoments]);
    const selectedNoteIds = useMemo(() => new Set(currentMelody.ids), [currentMelody.ids]);
    const rangeInReading = !!singleNoteRange && singleNoteRange.length === selectedNoteIds.size
        && singleNoteRange.every(id => selectedNoteIds.has(id));
    const toggleMelodyNote = (id: string) => {
        setLayerSubject('melody');
        setMelody({ document, ids: selectedNoteIds.has(id) ? currentMelody.ids.filter(noteId => noteId !== id) : [...currentMelody.ids, id] });
    };
    const showReading = () => {
        setChosenId(null);
        setReadingOpen(true);
        setLayerSubject('melody');
        setBodyFocusRequest(previous => previous + 1);
    };
    const hasPanelDraft = () => {
        const draftElement = panelBody.current?.querySelector<HTMLElement>('[data-project-draft]');
        if (!draft && !composing.current && !draftElement) return false;
        if (!composing.current && draftElement && !draftElement.contains(draftElement.ownerDocument.activeElement)) {
            const heading = draftElement.querySelector<HTMLElement>('[tabindex="-1"]');
            heading?.focus({ preventScroll: true });
            heading?.scrollIntoView?.({ block: 'nearest' });
        }
        return true;
    };
    const showChordList = () => {
        if (hasPanelDraft()) return;
        setReadingOpen(false);
        setBodyFocusRequest(previous => previous + 1);
    };
    const readSelectedMelody = (ids: string[]) => {
        if (hasPanelDraft()) return;
        onOpen?.();
        if (!entries.length && rows.length) switchMode(rows[0].entry.binding.kind);
        setMelody({ document, ids });
        setOpen(true);
        setOpeningSource('trigger');
        showReading();
    };
    if (requestedChord && (requestedChord.id !== handledRequest?.id || requestedChord.request !== handledRequest?.request)) {
        const row = rows.find(row => row.entry.id === requestedChord.id && row.entry.binding.kind === 'positions' && row.placement?.kind === 'positions');
        const accepted = !draft && !!row;
        setHandledRequest({ ...requestedChord, accepted });
        if (accepted) {
            const positions = rows.filter(row => row.entry.binding.kind === 'positions').sort(compareRows);
            setOpen(true); setOpeningSource('score'); setMode('positions'); setChosenId(requestedChord.id);
            setLayerSubject('chord'); setDegreesVisible(true); setReadingOpen(false);
            if (mode !== 'positions') setMelody({ document, ids: [] });
            setListPage(Math.floor(positions.findIndex(row => row.entry.id === requestedChord.id) / PAGE_SIZE));
            setNotePage(0); setRequestNotice(null);
        } else setRequestNotice(draft ? 'Finish or cancel chord input first.' : 'This chord position is no longer available.');
    }
    useLayoutEffect(() => {
        if (handledRequest?.accepted) pendingReveal.current = { origin: handledRequest.origin };
    }, [handledRequest]);
    useLayoutEffect(() => {
        if (!open || readingOpen || draft || !chosen) return;
        const request = pendingReveal.current;
        if (!request) return;
        pendingReveal.current = null;
        if (onRevealEvidence && details?.notes.length && request.origin?.isConnected) {
            onRevealEvidence({ noteIds: [details.notes[0].noteId] }, request.origin);
            return;
        }
        detailHeading.current?.focus({ preventScroll: true });
        detailHeading.current?.scrollIntoView?.({ block: 'nearest' });
    }, [open, readingOpen, draft, chosen, details, onRevealEvidence, handledRequest]);
    useLayoutEffect(() => {
        if (!bodyFocusRequest) return;
        const target = analysisHeading.current ?? progressionButton.current ?? bodyHeading.current;
        target?.focus({ preventScroll: true });
        target?.scrollIntoView?.({ block: 'nearest' });
    }, [bodyFocusRequest]);
    const dismissProgression = () => {
        if (hasPanelDraft()) return false;
        if (open) {
            setClosedLayerSource(hasLayerSource ? { document, rows } : null);
            setOpen(false);
        }
        return true;
    };
    useImperativeHandle(dismissRef, () => dismissProgression);
    const closePanel = () => {
        if (!dismissProgression()) return;
        const origin = openingSource === 'score' && requestedChord?.id === chosenId && requestedChord.request === handledRequest?.request ? requestedChord.origin : null;
        const destination = origin?.isConnected ? origin : toggle.current;
        if (destination) {
            destination.focus({ preventScroll: true });
            destination.scrollIntoView?.({ block: 'nearest' });
        } else onReturnToScore?.();
    };
    const chosenEvidence = (): TabEvidenceTarget => chosen?.placement?.kind === 'positions'
        ? { momentIds: document.moments.slice(chosen.placement.first, chosen.placement.last + 1).map(moment => moment.id) }
        : { noteIds: detailNotes.map(note => note.noteId) };

    const edit = (row?: SuppliedChordRow, origin?: HTMLButtonElement) => {
        setReadingOpen(false);
        const binding = row?.entry.binding;
        draftOrigin.current = origin ?? null;
        setError(null);
        setDraft({
            id: row?.entry.id ?? '',
            scoreId: harmony.scoreId,
            document,
            mode: origin ? 'positions' : mode,
            positions: binding?.kind === 'positions' && row?.placement ? binding : selectedPositions,
            chord: row?.entry.chord ?? { root: '', chordId: '' },
            start: binding?.kind === 'written-time' ? exactLabel(binding.start) : '',
            end: binding?.kind === 'written-time' ? exactLabel(binding.end) : '',
        });
        requestAnimationFrame(() => {
            editorHeading.current?.focus({ preventScroll: true });
            if (origin) editorHeading.current?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
        });
    };
    const cancel = () => {
        if (composing.current) return;
        returnAfterEdit.current = draft?.id ? 'edit' : 'add';
        setDraft(null);
        setError(null);
    };
    useLayoutEffect(() => {
        const back = returnAfterEdit.current;
        if (draft || !back) return;
        returnAfterEdit.current = null;
        const origin = draftOrigin.current;
        draftOrigin.current = null;
        const placement = add.current?.closest('details')?.open ? add.current : placementSummary.current;
        const destination = origin?.isConnected ? origin : (back === 'edit' ? editButton.current : null) ?? placement;
        destination?.focus({ preventScroll: true });
        if (origin) destination?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
    }, [draft, chosen]);
    const update = (patch: Partial<Draft>) => {
        if (!draft) return;
        setError(null);
        setDraft({ ...draft, ...patch });
    };
    const expired = !!draft && (draft.scoreId !== harmony.scoreId
        || (!!draft.id && !rows.some(row => row.entry.id === draft.id && row.entry.binding.kind === draft.mode)));
    let draftChord;
    if (draft?.chord.root && draft.chord.chordId) {
        try { draftChord = resolveChord({ root: draft.chord.root, chordId: draft.chord.chordId }); }
        catch { /* Show unsupported spelling if the user applies it. */ }
    }
    const apply = () => {
        if (!draft || expired || composing.current) return;
        if (draft.document !== document) {
            setError('The score changed. Recheck the range before applying.');
            return;
        }
        const start = draft.mode === 'written-time' ? parseChordBoundary(draft.start) : null;
        const end = draft.mode === 'written-time' ? parseChordBoundary(draft.end) : null;
        const binding = draft.mode === 'positions' ? draft.positions : start && end
            ? { kind: 'written-time' as const, start, end, originsRevision: harmony.originsRevision } : null;
        if (!binding) {
            setError('Enter a start and an end in quarter notes, for example 0 and 3/2.');
            return;
        }
        const entry = { id: draft.id, scoreId: harmony.scoreId, chord: draft.chord, binding };
        const result = prepareSuppliedChord(document, harmony.scoreId, harmony.originsRevision, harmony.suppliedHarmony, entry);
        if ('error' in result) {
            setError(errorMessage[result.error]);
            return;
        }
        onEdit({ type: 'save-supplied-chord', entry: result.entry, document });
        cancel();
    };
    const switchMode = (value: Mode) => {
        if (value === mode) return;
        setMode(value);
        setChosenId(null);
        setListPage(0);
        setNotePage(0);
        setMelody({ document, ids: [] });
    };

    const trigger = <button type="button" ref={toggle} className={shared.action} aria-expanded={open} disabled={draft !== null}
        aria-label={`Read with my chords${rows.length ? ` · ${rows.length}` : ''}`}
        onClick={() => {
            if (open) closePanel();
            else {
                onOpen?.();
                setOpen(true); setOpeningSource('trigger'); setChosenId(null);
                if (rows.length) {
                    if (!entries.length) switchMode(rows[0].entry.binding.kind);
                    showReading();
                }
                else { setReadingOpen(false); setBodyFocusRequest(previous => previous + 1); }
            }
        }}>My chords{rows.length > 0 ? ` · ${rows.length}` : ''}</button>;
    const selectionActions = selectedPositions && selection.start !== selection.end && <div className={styles.actions} role="group" aria-label="Selected TAB range"
        onPointerDownCapture={event => { if (draft) event.preventDefault(); }}>
        <span>{selectedRange}</span>
        <button type="button" className={shared.action} aria-label="Add chord to selection" aria-disabled={!!draft} onClick={event => {
            if (hasPanelDraft()) return;
            onOpen?.();
            setOpen(true);
            setOpeningSource('trigger');
            edit(undefined, event.currentTarget);
        }}>Chord</button>
        {singleNoteRange && <button type="button" className={shared.action} aria-label="Read selected melody" aria-disabled={!!draft}
            onClick={() => { if (!draft) readSelectedMelody(singleNoteRange); }}>Melody</button>}
        {!singleNoteRange && onChooseMelody && selectedMoments.some(moment => !moment.rest && moment.notes.length > 0)
            && <button type="button" className={shared.action} aria-label="Choose melody notes" aria-disabled={!!draft}
                onClick={event => {
                    const origin = event.currentTarget;
                    if (!hasPanelDraft()) onChooseMelody(origin, readSelectedMelody, currentMelody.ids);
                }}>Melody</button>}
    </div>;
    const body = <>
        {requestNotice && <p role="status">{requestNotice}</p>}
        {open && <section ref={panelBody} aria-label="Supplied chord progression" className={styles.body} onKeyDown={event => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing || composing.current) return;
            event.preventDefault();
            event.stopPropagation();
            if (draft) cancel();
            else if (readingOpen) showChordList();
            else closePanel();
        }}>
            <div className={styles.bodyHeading}>
                <h3 ref={readingOpen ? analysisHeading : bodyHeading} tabIndex={-1} className={styles.analysisTitle}
                    aria-label={readingOpen ? 'Progression reading' : undefined}>{readingOpen ? 'Progression' : 'My chords'}</h3>
                <div className={styles.actions}>
                    {!draft && (readingOpen
                        ? <button type="button" className={shared.action} aria-label="Edit supplied chords" onClick={showChordList}>Chords</button>
                        : entries.length > 0 && <button type="button" ref={progressionButton} className={shared.action}
                            aria-label={`Read progression${currentMelody.ids.length ? ` · ${currentMelody.ids.length} notes` : ''}`}
                            onClick={showReading}>Progression</button>)}
                    <button type="button" className={`${shared.action} ${styles.iconAction}`} aria-label="Close supplied chord reading" title="Close" disabled={!!draft}
                        onClick={closePanel}><X size={16} aria-hidden="true" /></button>
                </div>
            </div>
            {!readingOpen && <details hidden={!!draft} className={styles.placement} open={entries.length === 0 || undefined}>
                <summary ref={placementSummary}>Placement</summary>
                <div className={styles.actions} role="group" aria-label="Chord placement">
                    <button type="button" className={shared.action} aria-pressed={mode === 'positions'} disabled={!!draft}
                        onClick={() => switchMode('positions')}>By position</button>
                    <button type="button" className={shared.action} aria-pressed={mode === 'written-time'} disabled={!!draft}
                        onClick={() => switchMode('written-time')}>By written time</button>
                    <button type="button" ref={add} className={shared.action} aria-disabled={!!draft || (mode === 'written-time' && !hasMeter)}
                        onClick={() => { if (!draft && (mode === 'positions' || hasMeter)) edit(); }}>Add chord</button>
                    {mode === 'positions' && !draft && <span>{selectedRange}</span>}
                </div>
                {mode === 'written-time' && <p>{hasMeter ? `Regular full bars · ${meter!.numerator}/${meter!.denominator}` : 'Set the score meter to place chords by written time.'}</p>}
            </details>}
            {draft && <div data-project-draft className={styles.editor} onPointerDownCapture={event => {
                if (composing.current && event.target !== event.currentTarget.ownerDocument.activeElement) {
                    event.preventDefault();
                    event.stopPropagation();
                }
            }} onClickCapture={event => {
                if (composing.current && event.target !== event.currentTarget.ownerDocument.activeElement) {
                    event.preventDefault();
                    event.stopPropagation();
                }
            }} onCompositionStart={() => { composing.current = true; }}
                onCompositionEnd={() => { composing.current = false; }}>
                <h3 ref={editorHeading} tabIndex={-1}>{draft.id ? 'Edit supplied chord' : 'Add supplied chord'}</h3>
                {draft.mode === 'positions' && draft.positions && <p>{positionLabel(draft.positions, document)}</p>}
                {draft.mode === 'written-time' && <div className={styles.actions}>
                    <label>Start <input aria-label="Chord start" value={draft.start} placeholder="0" onChange={event => update({ start: event.target.value })} /></label>
                    <label>End <input aria-label="Chord end" value={draft.end} placeholder="3/2" onChange={event => update({ end: event.target.value })} /></label>
                    <span>Quarter notes from score start</span>
                </div>}
                {expired ? <p role="status">This chord draft belongs to an earlier score or edit. Cancel to continue.</p>
                    : draft.document !== document && <p role="status">Score changed while editing.</p>}
                {!expired && ((draft.mode === 'positions' && draft.id) || draft.document !== document) && <button type="button" className={shared.action}
                    onClick={() => { if (!composing.current) update({ document, positions: selectedPositions }); }}>
                    {draft.mode === 'positions' ? 'Use selected positions' : 'Review with current meter'}
                </button>}
                <div className={styles.pickers}>
                    <SwipePicker label="Chord root" value={draft.chord.root} options={ROOT_OPTIONS}
                        onChange={root => update({ chord: { ...draft.chord, root, bass: undefined } })} />
                    <SwipePicker label="Chord quality" value={draft.chord.chordId} options={QUALITY_OPTIONS}
                        onChange={chordId => update({ chord: { ...draft.chord, chordId, bass: undefined } })} />
                    {draftChord && <SwipePicker label="Chord bass" value={draft.chord.bass ?? ''} options={[
                        { value: '', label: 'Unspecified' },
                        ...draftChord.tones.filter(tone => tone.degree !== '1').map(tone => ({ value: tone.name, label: formatAccidentals(tone.name) })),
                    ]} onChange={bass => update({ chord: { ...draft.chord, bass: bass || undefined } })} />}
                </div>
                <div className={styles.actions}>
                    <span>Concert pitch</span>
                    <button type="button" className={shared.action} disabled={expired || !draft.chord.root || !draft.chord.chordId} onClick={apply}>Apply chord</button>
                    <button type="button" className={shared.action} onClick={cancel}>Cancel chord input</button>
                </div>
                {error && <p role="alert">{error}</p>}
            </div>}
            {!draft && !readingOpen && entries.length > 0 && <ul className={styles.chordStrip} aria-label="Supplied chords">
                {entries.slice(currentListPage * PAGE_SIZE, (currentListPage + 1) * PAGE_SIZE).map(row => <li key={row.entry.id}>
                    <button type="button" className={shared.action} aria-pressed={chosenId === row.entry.id} disabled={!!draft}
                        onClick={event => {
                            pendingReveal.current = chosenId === row.entry.id ? null : { origin: event.currentTarget };
                            setChosenId(chosenId === row.entry.id ? null : row.entry.id);
                            setLayerSubject('chord'); setDegreesVisible(true); setNotePage(0);
                        }}>
                        <strong>{row.chord?.name ?? row.entry.chord.root}</strong>{' '}
                        <span>{rangeLabel(row, document)}{!row.placement && ' · Review placement'}</span>
                    </button>
                </li>)}
            </ul>}
            {!draft && !readingOpen && <PageControls page={currentListPage} count={listPages} name="Chord pages" onChange={setListPage} />}
            {chosen && !draft && !readingOpen && <div className={styles.detail}>
                <div className={styles.bodyHeading}>
                    <h3 ref={detailHeading} tabIndex={-1} className={styles.analysisTitle}>{chosen.chord?.name ?? chosen.entry.chord.root}</h3>
                    <div className={styles.actions}>
                        {onRevealEvidence && (chosen.placement?.kind === 'positions' || detailNotes.length > 0) && <button type="button" className={shared.action} data-evidence-action="true"
                            aria-label={`Show on tab: ${chosen.chord?.name ?? chosen.entry.chord.root}`}
                            title="Show on tab" onClick={event => onRevealEvidence(chosenEvidence(), event.currentTarget)}><Crosshair size={16} aria-hidden="true" /></button>}
                        <button type="button" ref={editButton} className={`${shared.action} ${styles.iconAction}`} aria-label="Edit chord and placement" title="Edit placement"
                            onClick={() => edit(chosen)}><Pencil size={16} aria-hidden="true" /></button>
                        <button type="button" className={`${shared.action} ${styles.iconAction}`} aria-label="Remove chord" title="Remove"
                            onClick={() => {
                                onEdit({ type: 'remove-supplied-chord', id: chosen.entry.id, scoreId: harmony.scoreId });
                                returnAfterEdit.current = 'add';
                                setChosenId(null);
                            }}><Trash2 size={16} aria-hidden="true" /></button>
                    </div>
                </div>
                {!chosen.placement && <p>Review this chord’s placement before using it.</p>}
                {details?.roman && references?.frame && <p>{details.roman} in {references.frame.tonic} {references.frame.mode}</p>}
                {details?.timing && <p>{details.timing === 'complete' ? 'Written note overlaps' : 'Known written note overlaps · Some timing is unavailable'}</p>}
                {!!details?.invalidNotes && <p>{details.invalidNotes} notes have unsupported pitches.</p>}
                {details && !detailNotes.length && <p>{mode === 'positions' ? 'No pitched notes in this range.' : 'No known written overlaps in this range.'}</p>}
                {detailNotes.length > 0 && <details key={chosen.entry.id} className={styles.noteDetails}><summary aria-label="Chord notes">Notes · {detailNotes.length}</summary>
                    <ul className={styles.rows} aria-label="Notes against supplied chord">
                        {detailNotes.slice(currentNotePage * PAGE_SIZE, (currentNotePage + 1) * PAGE_SIZE).map((note, index) => {
                            const degree = note.chordDegree ? formatAccidentals(note.chordDegree) : 'Outside chord';
                            const label = <>
                                <strong>{note.name} · {degree}</strong>
                                <span>Bar {note.bar} · Pos. {note.position} · String {note.string + 1}</span>
                            </>;
                            return <li key={`${note.noteId}:${index}`} className={styles.evidenceRow}>
                                <div className={styles.evidenceCopy}>
                                    {onRevealEvidence ? <button type="button" className={`${shared.action} ${styles.sourceChoice}`} data-evidence-action="true"
                                        aria-label={`Show on tab: ${note.name}, position ${note.position}, string ${note.string + 1}`}
                                        aria-describedby={`${degreeDescription}-${index}`}
                                        onClick={event => onRevealEvidence({ noteIds: [note.noteId] }, event.currentTarget)}>{label}</button>
                                        : <div className={styles.sourceChoice}>{label}</div>}
                                    {onRevealEvidence && <span hidden id={`${degreeDescription}-${index}`}>{chosen.chord?.name ?? chosen.entry.chord.root} · {degree}</span>}
                                    {note.inScale !== null && <span className={styles.noteSource}>{note.scaleDegree ? `Scale ${formatAccidentals(note.scaleDegree)}${note.scaleNoteName !== note.name ? ` (${note.scaleNoteName})` : ''}` : 'Outside reference scale'}</span>}
                                    {note.written && <span className={styles.noteSource}>{exactLabel(note.written.overlap.start)}–{exactLabel(note.written.overlap.end)} ♩</span>}
                                </div>
                                <button type="button" className={`${shared.action} ${styles.iconAction} ${styles.evidenceAction}`} aria-pressed={selectedNoteIds.has(note.noteId)}
                                    title={selectedNoteIds.has(note.noteId) ? 'Remove from melody' : 'Select for melody'}
                                    aria-label={`${note.name}, position ${note.position}, string ${note.string + 1}, select for melody`}
                                    onClick={() => toggleMelodyNote(note.noteId)}>
                                    {selectedNoteIds.has(note.noteId) ? <Check size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
                                </button>
                            </li>;
                        })}
                    </ul>
                    <PageControls page={currentNotePage} count={notePages} name="Relationship pages" onChange={setNotePage} />
                </details>}
            </div>}
            {readingOpen && !draft && !entries.length && currentMelody.ids.length > 0 && <p role="status">Add a chord to read roles for the selected melody.</p>}
            {readingOpen && !draft && entries.length > 0 && <section className={styles.detail} aria-label="Progression reading">
                <div className={styles.actions}>
                    {singleNoteRange && !rangeInReading && <button type="button" className={shared.action} aria-label="Use single-note range"
                        onClick={() => {
                            setLayerSubject('melody');
                            setMelody({ document, ids: singleNoteRange });
                            analysisHeading.current?.focus({ preventScroll: true });
                        }}>Use selected notes</button>}
                    {melodyLayerAvailable && melodyReading && onRevealEvidence && <button type="button" className={shared.action} data-evidence-action="true"
                        aria-label="Show melody on tab" title="Show melody on tab" onClick={event => {
                            setDegreesVisible(true);
                            setLayerSubject('melody');
                            const first = melodyReading.notes.find(note => note.chord) ?? melodyReading.motions[0].from;
                            onRevealEvidence({ noteIds: [first.id] }, event.currentTarget);
                        }}><Crosshair size={16} aria-hidden="true" /></button>}
                    {currentMelody.ids.length > 0 && <button type="button" className={shared.action}
                        onClick={() => { setMelody({ document, ids: [] }); analysisHeading.current?.focus({ preventScroll: true }); }}>Clear melody</button>}
                </div>
                <SuppliedHarmonyAnalysis key={mode} document={document} rows={rows} mode={mode} frame={frame} sharedProgression={progression ?? undefined} sharedMelody={melodyReading ?? undefined}
                    onRevealEvidence={onRevealEvidence}
                    onSetKeyReference={onSetKeyReference}
                    written={written} selected={currentMelody.ids} onToggleNote={id => {
                        toggleMelodyNote(id);
                        analysisHeading.current?.focus({ preventScroll: true });
                    }} />
            </section>}
        </section>}
    </>;
    return renderLayout ? renderLayout(trigger, body, selectionActions, layer, layerControl, !!draft) : <div className={styles.progression}>{trigger}{body}</div>;
}
