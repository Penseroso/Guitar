"use client";

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MAX_EDITABLE_TAB_MOMENTS, isEmptyTabMoment } from '@/domain/tab/editing';
import { useScoreLayout } from './useScoreLayout';
import { ScoreEditTools, type ScoreCommand } from './ScoreEditTools';
import { ScoreRhythm, commonDuration } from './ScoreRhythm';
import { durationLabel, durationShortcut } from './DurationChoices';
import { ScoreResults, annotationLocation } from './ScoreResults';
import { scoreChordChoices } from './score-chord-choices';
import { anchorScorePopup } from './anchor-score-popup';
import editStyles from './score-edit-tools.module.css';
import { Trash2 } from 'lucide-react';
import type { TabDocument, TabFraction, TabMoment, TabNote, TabSelection } from '@/domain/tab/types';
import { formatScoreAnnotationNames, type TabScoreAnnotation } from '@/domain/tab/annotations';
import { formatTabChordSymbol } from '@/domain/tab/chord-symbol';
import type { ProjectReading } from '@/features/tab-analysis/project';
import type { TabAnalysisAction } from '@/features/tab-analysis/state';
import { TabMeasureEditor, TabNotationEditor, type TabNotationDraftState } from './TabNotationEditor';
import { inspectTabTiming, type TabTimingInspection, type TabTimingTarget } from '@/domain/tab/timing-inspection';
import { TimingInspectionPanel } from './TimingInspectionPanel';
import { observeTabWrittenTime, type TabWrittenTimeSnapshot } from '@/domain/tab/written-time';
import { WrittenTimePanel } from './WrittenTimePanel';
import { isValidTabMeter } from '@/domain/tab/input-capabilities';
import { observeTabAcrossBarsWrittenTime, type TabAcrossBarsWrittenTimeSnapshot } from '@/domain/tab/written-time-across-bars';
import { AcrossBarsWrittenTimePanel } from './AcrossBarsWrittenTimePanel';
import type { TabWrittenPointReferences } from '@/domain/tab/written-point-analysis';
import { prepareSuppliedChord, resolveSuppliedHarmony, type SuppliedChordRow, type SuppliedTabChord } from '@/domain/tab/supplied-harmony';
import { ScoreChordEditor } from './ScoreChordEditor';
import { SuppliedHarmonyPanel } from './SuppliedHarmonyPanel';
import { resolveTabEvidence, type TabEvidenceTarget } from './tab-evidence';
import { adjacentMelodyCell, type MelodyCell } from './tab-melody-selection';
import harmonyStyles from './supplied-harmony.module.css';
import acrossStyles from './across-bars-written-time.module.css';
import timingStyles from './timing-inspection.module.css';
import { getKeyName } from '@/domain/shared/keys';
import { formatAccidentals } from '@/domain/shared/spelling';
import type { ScoreHarmonyLayer } from './score-harmony-layer';
import styles from './tab-score-editor.module.css';
import workspaceStyles from './tab-analysis.module.css';

export interface TabActiveCell { momentId: string; string: number }
export type TabDraftStatus = 'note' | 'mute' | 'empty' | 'invalid' | null;
interface Draft { cell: TabActiveCell; text: string; revision: number }
interface MelodyPicker {
    document: TabDocument;
    chords: readonly SuppliedTabChord[];
    origin: HTMLButtonElement;
    read: (ids: string[]) => void;
    cells: readonly MelodyCell[];
    byCell: ReadonlyMap<string, MelodyCell>;
    singleNotes: readonly MelodyCell[];
    cursor: MelodyCell;
    picked: ReadonlyMap<string, string>;
}
const cellKey = (cell: TabActiveCell) => `${cell.momentId}:${cell.string}`;
const durationDetail = (duration?: TabFraction) => duration ? `duration ${duration.numerator}/${duration.denominator} quarter notes` : '';

function parseFret(text: string, allowMute: boolean) {
    if (text === '') return null;
    if (allowMute && /^[xX]$/.test(text)) return 'x';
    return /^\d{1,2}$/.test(text) && Number(text) <= 36 ? Number(text) : undefined;
}

function previewFret(document: TabDocument, selected: TabMoment | undefined, draft: Draft | null, allowMute: boolean) {
    if (!draft || !selected || selected.id !== draft.cell.momentId) return selected;
    const fret = parseFret(draft.text, allowMute);
    if (fret === undefined) return { ...selected, notes: [] };
    // Preview only this attack. Do not rebuild technique links across the score on every digit.
    const notes = selected.notes.filter(note => note.string !== draft.cell.string);
    if (typeof fret === 'number') {
        const midi = document.tuningMidi[draft.cell.string] + document.capo + fret;
        notes.push({ id: 'preview', string: draft.cell.string, fret, midi, pitchClass: midi % 12, source: null });
    }
    return { ...selected, notes };
}

function describeMovement(semitones: number) {
    if (semitones === 0) return 'same pitch';
    const distance = Math.abs(semitones);
    return `${semitones > 0 ? 'up' : 'down'} ${distance} semitone${distance === 1 ? '' : 's'}`;
}

function focusEvidenceElement(element?: HTMLElement | null, block: ScrollLogicalPosition = 'nearest') {
    element?.focus({ preventScroll: true });
    element?.scrollIntoView?.({ block, inline: 'nearest', behavior: 'instant' });
}

function techniquePresentation(note: TabNote, notes: ReadonlyMap<string, TabNote>) {
    return (note.techniques ?? []).map(technique => {
        if (technique.kind === 'vibrato') return { mark: '~', detail: `vibrato ${technique.notation}` };
        if ('targetFret' in technique) return {
            mark: `${technique.kind === 'bend' ? 'b' : 'r'}${technique.targetFret}`,
            detail: `${technique.kind} target fret-equivalent ${technique.targetFret}; not a new attack`,
        };
        const target = notes.get(technique.toNoteId);
        const mark = technique.notation ?? (technique.kind === 'hammer-on' ? 'h' : technique.kind === 'pull-off' ? 'p' : target && target.fret < note.fret ? '\\' : '/');
        return { mark, detail: `${technique.kind}${target ? ` to fret ${target.fret}` : ''}` };
    });
}

// Panel-only changes should not rebuild the score grid when its reading has not changed.
function ScoreSystems({ layer, renderSystems, tools, scoreFirst, panelDraftOpen, rangeTools, rangeSystem }: {
    layer: ScoreHarmonyLayer | null;
    renderSystems: (layer: ScoreHarmonyLayer | null, panelDraftOpen: boolean) => React.ReactElement[];
    tools: React.ReactElement;
    rangeTools: React.ReactNode;
    rangeSystem: number;
    panelDraftOpen: boolean;
    scoreFirst: boolean;
}) {
    const systems = useMemo(() => renderSystems(layer, panelDraftOpen), [layer, renderSystems, panelDraftOpen]);
    const parts: React.ReactNode[] = scoreFirst ? [] : [tools];
    systems.forEach((system, index) => {
        parts.push(system);
        if (index === rangeSystem) parts.push(rangeTools);
        if (scoreFirst && index === 0) parts.push(tools);
    });
    return <>{parts}</>;
}

export function TabScoreView({ document, selection, onSelect, extend, focusedNoteId,
    activeCell, onActiveCellChange, onSetFret, onUndo, onRedo, entryDuration, analyzedPitches,
    annotations = [], onInsertMoment, onDeleteMoments, onDraftStatusChange, onSetMute, onEdit, readingReferences, harmony, patternActions, timingContext, scoreFooter, projectGuard, onReadingChange, scoreFirst = false,
}: {
    document: TabDocument;
    selection: TabSelection;
    onSelect: (selection: TabSelection) => void;
    extend: boolean;
    focusedNoteId: string | null;
    activeCell: TabActiveCell | null;
    onActiveCellChange: (cell: TabActiveCell) => void;
    onSetFret: (change: TabActiveCell & { fret: number | null }) => void;
    onSetMute?: (change: TabActiveCell & { enabled: boolean }) => void;
    onUndo: () => void;
    onRedo: () => void;
    annotations?: readonly TabScoreAnnotation[];
    onInsertMoment?: (afterId: string) => void;
    onDeleteMoments?: (momentIds: string[]) => void;
    onDraftStatusChange?: (status: TabDraftStatus) => void;
    onEdit?: (action: TabAnalysisAction) => void;
    readingReferences?: TabWrittenPointReferences;
    projectGuard?: React.Ref<() => boolean>;
    onReadingChange?: (document: TabDocument, reading: ProjectReading) => void;
    harmony?: { reading?: ProjectReading; scoreId: number; originsRevision: number; suppliedHarmony: readonly SuppliedTabChord[] };
    patternActions?: {
        enabled: boolean; stale: boolean; onAnalyze: () => void;
        controls: React.ReactNode; status: React.ReactNode;
    };
    analyzedPitches?: ReadonlyMap<string, string>;
    entryDuration?: TabFraction;
    timingContext?: React.ReactNode;
    scoreFooter?: React.ReactNode;
    scoreFirst?: boolean;
}) {
    const buttons = useRef(new Map<string, HTMLButtonElement>());
    const headers = useRef(new Map<string, HTMLButtonElement>());
    const insertionButtons = useRef(new Map<string, HTMLButtonElement>());
    const drag = useRef<{ pointerId: number; startId: string; moved: boolean; longPressed?: boolean } | null>(null);
    const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number; pointerId: number } | null>(null);
    const skipHeaderClick = useRef(false);
    const pendingHeader = useRef<string | null>(null);
    const pendingInsertion = useRef<{ document: TabDocument; afterId: string; successorId: string | undefined; string: number } | null>(null);
    const pendingBar = useRef<TabDocument | null>(null);
    const pendingHistory = useRef<{ document: TabDocument; columns: boolean } | null>(null);
    const input = useRef<HTMLInputElement>(null);
    const notationDraft = useRef<TabNotationDraftState>({ dirty: false, composing: false });
    const [timingReport, setTimingReport] = useState<{ document: TabDocument; result: TabTimingInspection; serial: number } | null>(null);
    // An imported/reopened score starts with its transcribing surface, even if the old score had tools open.
    const [disclosure, setDisclosure] = useState<{ scoreId: number | undefined; tool: 'analysis' | 'timing' } | null>(null);
    const tool = disclosure && disclosure.scoreId === harmony?.scoreId ? disclosure.tool : null;
    const analyzeButton = useRef<HTMLButtonElement>(null);
    const dismissProgression = useRef<() => boolean>(null);
    const harmonyDetails = useRef<HTMLDivElement>(null);
    const timingButton = useRef<HTMLButtonElement>(null);
    const [timingStale, setTimingStale] = useState(false);
    const [timingNotice, setTimingNotice] = useState<string | null>(null);
    const [writtenReport, setWrittenReport] = useState<
        | { kind: 'local'; snapshot: TabWrittenTimeSnapshot; serial: number }
        | { kind: 'across'; snapshot: TabAcrossBarsWrittenTimeSnapshot; serial: number }
        | null>(null);
    const [writtenStale, setWrittenStale] = useState<'score' | 'bar' | null>(null);
    const reportNotationDraft = useCallback((state: TabNotationDraftState) => {
        notationDraft.current = state;
        if (!state.dirty && !state.composing) setTimingNotice(null);
    }, []);
    const timingSerial = useRef(0);
    const checkButton = useRef<HTMLButtonElement>(null);
    const writtenButton = useRef<HTMLButtonElement>(null);
    const writtenSerial = useRef(0);
    const timingReturn = useRef<{ document: TabDocument; origin: HTMLButtonElement } | null>(null);
    const meterEditor = useRef<HTMLDivElement>(null);
    const positionEditor = useRef<HTMLDivElement>(null);
    const positionTrigger = useRef<HTMLButtonElement>(null);
    const inputError = useRef<HTMLDivElement>(null);
    const anchor = useRef(selection.start);
    const emittedSelection = useRef(selection);
    const pendingFocus = useRef<string | null>(null);
    const inputSelection = useRef<'all' | 'end'>('end');
    const composing = useRef(false);
    const revision = useRef(0);
    const draftRef = useRef<Draft | null>(null);
    const [draft, setDraftState] = useState<Draft | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [openAnnotation, setOpenAnnotation] = useState<{
        annotation: TabScoreAnnotation; document: TabDocument; systemIndex: number; origin: HTMLButtonElement; fromResults?: boolean;
    } | null>(null);
    const currentAnnotation = openAnnotation?.document === document && annotations.includes(openAnnotation.annotation) ? openAnnotation : null;
    if (openAnnotation && !currentAnnotation) setOpenAnnotation(null);
    const annotationNotes = useMemo(() => {
        const noteIds = currentAnnotation?.annotation.evidenceNoteIds;
        return noteIds && resolveTabEvidence(document, { noteIds })?.noteIds;
    }, [document, currentAnnotation]);
    const selectedSteps = useMemo(() => new Map(currentAnnotation?.annotation.melodicSteps?.map(step =>
        [step.to, step.interval.semitones])), [currentAnnotation]);
    const [columnMode, setColumnMode] = useState(false);
    const [insertionCursor, setInsertionCursor] = useState<string | null>(null);
    const [touchActions, setTouchActions] = useState<string | null>(null);
    const [meterBar, setMeterBar] = useState<number | null>(null);
    const [positionPopup, setPositionPopup] = useState<string | null>(null);
    const [continuous, setContinuous] = useState(true);
    const [clipboard, setClipboard] = useState<readonly TabMoment[]>([]);
    const [feedback, setFeedback] = useState('');
    const queued = useRef<{ command: ScoreCommand; origin?: HTMLButtonElement } | null>(null);
    const harmonyControls = useRef<HTMLDivElement>(null);
    const writtenDetails = useRef<HTMLDivElement>(null);
    const timingDetails = useRef<HTMLDivElement>(null);
    const showDetails = useRef<'written' | 'timing' | null>(null);
    const chordSlotButtons = useRef(new Map<string, HTMLButtonElement>());
    const chordFocus = useRef<{ momentId: string; origin: HTMLButtonElement; saved: boolean } | null>(null);
    const [comparedNotes, setComparedNotes] = useState<ReadonlySet<string> | null>(null);
    const [chordEditor, setChordEditor] = useState<{
        document: TabDocument; entries: readonly SuppliedTabChord[]; moment: TabMoment; position: number;
        origin: HTMLButtonElement; existing?: SuppliedChordRow; choices?: TabScoreAnnotation['chordChoices'];
    } | null>(null);
    useLayoutEffect(() => {
        const target = chordFocus.current;
        if (chordEditor || !target) return;
        chordFocus.current = null;
        const slot = chordSlotButtons.current.get(target.momentId);
        focusEvidenceElement(target.saved && slot ? slot : target.origin.isConnected ? target.origin : slot);
    }, [chordEditor]);
    const chordRequestSerial = useRef(0);
    const [chordRequest, setChordRequest] = useState<{
        document: TabDocument; rows: ReturnType<typeof resolveSuppliedHarmony>;
        id: string; request: number; origin: HTMLButtonElement;
    } | null>(null);
    const [evidence, setEvidence] = useState<{
        document: TabDocument; from: 'harmony' | 'written';
        source: object | null; references: TabWrittenPointReferences | undefined;
        target: NonNullable<ReturnType<typeof resolveTabEvidence>>; origin: HTMLElement;
    } | null>(null);
    const [evidenceNotice, setEvidenceNotice] = useState<string | null>(null);
    const [melodyPicker, setMelodyPicker] = useState<MelodyPicker | null>(null);
    const melodyReturn = useRef<HTMLButtonElement | null>(null);
    const errorId = useId();
    const current = useMemo(() => activeCell && document.moments.some(moment => moment.id === activeCell.momentId)
        && activeCell.string >= 0 && activeCell.string < 6 ? activeCell
        : document.moments[0] ? { momentId: document.moments[0].id, string: 0 } : null, [activeCell, document]);
    const writtenMeasure = document.moments.find(moment => moment.id === current?.momentId)?.measure ?? document.moments[0]?.measure ?? 1;
    const writtenCurrent = writtenReport?.snapshot.sourceDocument === document && writtenReport.snapshot.data.scope.measure === writtenMeasure;
    const lower = Math.min(selection.start, selection.end), upper = Math.max(selection.start, selection.end);
    const choosingMelody = melodyPicker?.document === document && melodyPicker.chords === harmony?.suppliedHarmony ? melodyPicker : null;
    const melodyCursor = choosingMelody?.cursor;
    const insertionStop = document.moments.some(moment => moment.id === insertionCursor) ? insertionCursor : current?.momentId;
    const notesById = useMemo(() =>
        new Map(document.moments.flatMap(moment => moment.notes.map(note => [note.id, note] as const))), [document]);
    const sustainedAt = (moment: TabMoment, string: number) => moment.sustains?.find(sustain => notesById.get(sustain.noteId)?.string === string);
    const { scoreId, originsRevision, suppliedHarmony } = harmony ?? {};
    const suppliedRows = useMemo(() => suppliedHarmony?.length && scoreId !== undefined && originsRevision !== undefined
        ? resolveSuppliedHarmony(document, scoreId, originsRevision, suppliedHarmony) : [],
    [document, scoreId, originsRevision, suppliedHarmony]);
    const currentEvidence = evidence?.document === document && evidence.references === readingReferences
        && (evidence.from === 'harmony' ? evidence.source === suppliedRows : writtenCurrent && evidence.source === writtenReport)
        ? evidence : null;
    const currentChordRequest = chordRequest?.document === document && chordRequest.rows === suppliedRows ? chordRequest : undefined;

    // Invalidate document-bound UI before rendering the new score. Undo must not
    // resurrect a stale inspector or an old melody selection.
    if (melodyPicker && !choosingMelody) {
        setMelodyPicker(null);
        setEvidenceNotice('Score changed. Select the melody again.');
    }
    if (chordRequest && !currentChordRequest) setChordRequest(null);
    if (evidence && !currentEvidence) setEvidence(null);
    if (timingReport && timingReport.document !== document) {
        setTimingReport(null);
        setTimingStale(true);
        setTimingNotice(null);
    }
    if (writtenReport && !writtenCurrent) {
        setWrittenStale(writtenReport.snapshot.sourceDocument !== document ? 'score' : 'bar');
        setWrittenReport(null);
    }
    useLayoutEffect(() => {
        if (timingReturn.current?.document !== document) timingReturn.current = null;
        if (melodyPicker) melodyReturn.current = melodyPicker.origin;
        else if (melodyReturn.current) {
            const origin = melodyReturn.current;
            melodyReturn.current = null;
            focusEvidenceElement(origin.isConnected ? origin : harmonyControls.current?.querySelector('button') ?? analyzeButton.current);
        }
    }, [document, harmony?.suppliedHarmony, melodyPicker]);
    useLayoutEffect(() => {
        if (melodyCursor) focusEvidenceElement(buttons.current.get(cellKey(melodyCursor)));
    }, [melodyCursor]);
    useLayoutEffect(() => {
        if (!currentEvidence) return;
        const first = currentEvidence.target.notes[0];
        const firstMomentId = currentEvidence.target.firstMomentId;
        focusEvidenceElement(first ? buttons.current.get(cellKey(first)) : firstMomentId ? headers.current.get(firstMomentId) : undefined);
    }, [currentEvidence, evidence]);

    useLayoutEffect(() => {
        const target = showDetails.current;
        showDetails.current = null;
        if (target === 'written') focusEvidenceElement(writtenDetails.current, 'start');
        if (target === 'timing') focusEvidenceElement(timingDetails.current, 'start');
    }, [writtenReport, timingReport]);
    const timingBlocked = () => {
        const edit = draftRef.current;
        const original = edit && document.moments.find(moment => moment.id === edit.cell.momentId);
        const originalText = original?.mutes?.some(mute => mute.string === edit?.cell.string) ? 'x'
            : original?.notes.find(note => note.string === edit?.cell.string)?.fret.toString() ?? '';
        return !!chordEditor || composing.current || notationDraft.current.composing || notationDraft.current.dirty
            || Boolean(edit && edit.text !== originalText);
    };
    React.useImperativeHandle(projectGuard, () => () => timingBlocked() || !!choosingMelody);
    const guardTiming = () => {
        if (!timingBlocked()) return true;
        setTimingNotice('Finish or cancel this input first.');
        return false;
    };
    const canOpenScoreReading = () => {
        if (!harmonyDetails.current?.querySelector('[data-project-draft]')) return guardTiming();
        setTimingNotice('Finish or cancel this input first.');
        return false;
    };
    const openChordEditor = (moment: TabMoment, index: number, origin: HTMLButtonElement, existing?: SuppliedChordRow, choices?: TabScoreAnnotation['chordChoices']) => {
        if (!harmony || choosingMelody || !canOpenScoreReading()) return;
        if (draftRef.current) setDraft(null);
        setPositionPopup(null); setMeterBar(null); setOpenAnnotation(null);
        setEvidence(null); setEvidenceNotice(null); setTimingNotice(null);
        setChordEditor({ document, entries: harmony.suppliedHarmony, moment, position: index + 1, origin, existing, choices });
    };
    const closeChordEditor = (saved = false) => {
        if (chordEditor) chordFocus.current = { momentId: chordEditor.moment.id, origin: chordEditor.origin, saved };
        setChordEditor(null);
    };
    const chooseMelodyOnScore = (origin: HTMLButtonElement, read: MelodyPicker['read'], currentIds: readonly string[]) => {
        if (!harmony || !canOpenScoreReading()) return;
        const cells = document.moments.slice(lower, upper + 1).flatMap((moment, index) => moment.rest ? [] : moment.notes
            .map(note => ({ momentId: moment.id, position: lower + index, noteId: note.id, string: note.string })));
        if (!cells.length) return;
        const singleNotes = cells.filter(cell => document.moments[cell.position].notes.length === 1);
        const currentIdsSet = new Set(currentIds);
        // The panel can select several voices at one position. Seed only an unambiguous prior choice.
        const picked = new Map<string, string>();
        const ambiguous = new Set<string>();
        for (const cell of cells) {
            if (!currentIdsSet.has(cell.noteId)) continue;
            if (picked.has(cell.momentId)) ambiguous.add(cell.momentId);
            picked.set(cell.momentId, cell.noteId);
        }
        for (const momentId of ambiguous) picked.delete(momentId);
        const byCell = new Map(cells.map(cell => [cellKey(cell), cell]));
        if (draftRef.current) setDraft(null);
        cancelHold(); drag.current = null; skipHeaderClick.current = false;
        setTouchActions(null); setPositionPopup(null); setMeterBar(null);
        setEvidence(null); setEvidenceNotice(null); setTimingNotice(null); timingReturn.current = null;
        setMelodyPicker({
            document, chords: harmony.suppliedHarmony, origin, read, cells, byCell,
            cursor: cells[0], picked, singleNotes,
        });
    };
    const cancelMelody = () => {
        if (!choosingMelody) return;
        melodyReturn.current = choosingMelody.origin;
        setMelodyPicker(null);
    };
    const submitMelody = () => {
        if (!choosingMelody?.picked.size) return;
        melodyReturn.current = null;
        setMelodyPicker(null);
        choosingMelody.read([...choosingMelody.picked.values()]);
    };
    const toggleMelodyCell = (choice: MelodyCell) => setMelodyPicker(picker => {
        if (!picker) return picker;
        const picked = new Map(picker.picked);
        if (picked.get(choice.momentId) === choice.noteId) picked.delete(choice.momentId);
        else picked.set(choice.momentId, choice.noteId);
        return { ...picker, cursor: choice, picked };
    });
    const onMelodyCellKey = (event: React.KeyboardEvent, choice: MelodyCell) => {
        if (!choosingMelody || event.nativeEvent.isComposing) return;
        if (event.ctrlKey || event.metaKey) {
            const key = event.key.toLowerCase();
            if (key === 'z' || key === 'y') {
                event.preventDefault();
                if (event.shiftKey || key === 'y') onRedo(); else onUndo();
            }
            return;
        }
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const next = adjacentMelodyCell(choosingMelody.cells, choice, event.key);
        if (next) setMelodyPicker(picker => picker && { ...picker, cursor: next });
    };
    const revealEvidence = (from: 'harmony' | 'written', target: TabEvidenceTarget, origin: HTMLElement) => {
        if (!guardTiming()) return;
        if (!origin.isConnected || (from === 'written' && !writtenCurrent)) return;
        const resolved = resolveTabEvidence(document, target);
        if (!resolved) {
            setEvidence(null);
            setEvidenceNotice('Source unavailable. Check the current score.');
            return;
        }
        if (draftRef.current) setDraft(null);
        setTimingNotice(null); setEvidenceNotice(null); timingReturn.current = null;
        setEvidence({
            document, from, source: from === 'harmony' ? suppliedRows : writtenReport,
            references: readingReferences, target: resolved, origin,
        });
    };
    const guardReadClick = (event: React.MouseEvent, from: 'harmony' | 'written' | 'annotation') => {
        if (!guardTiming()) {
            event.preventDefault(); event.stopPropagation();
            return;
        }
        const control = event.target instanceof Element ? event.target.closest('button, summary') : null;
        if (control && from !== 'annotation') setOpenAnnotation(null);
        if (control && !control.hasAttribute('data-evidence-action') && currentEvidence?.from === from) setEvidence(null);
    };
    const readControls = (from: 'harmony' | 'written' | 'annotation') => ({
        'data-timing-controls': true,
        onPointerDownCapture: (event: React.PointerEvent) => {
            if (!guardTiming()) { event.preventDefault(); if (from === 'harmony') event.stopPropagation(); }
        },
        onKeyDownCapture: (event: React.KeyboardEvent) => {
            const activation = from === 'harmony' ? event.key !== 'Tab' : event.key === 'Enter' || event.key === ' ';
            if (activation && !guardTiming()) { event.preventDefault(); event.stopPropagation(); }
        },
        onClickCapture: (event: React.MouseEvent) => guardReadClick(event, from),
    });
    const hasProjectionMeter = Boolean(document.meter && isValidTabMeter(document.meter));
    const clearTimeReadings = () => {
        setTimingReport(null); setWrittenReport(null);
        setTimingStale(false); setWrittenStale(null); setTimingNotice(null);
        timingReturn.current = null;
    };
    const openHarmonyView = () => {
        if (tool === 'timing') {
            clearTimeReadings();
            setEvidence(null);
            setDisclosure({ scoreId: harmony?.scoreId, tool: 'analysis' });
        }
    };
    const showWrittenTime = (kind: 'local' | 'across', focusDetails = false) => {
        if (!guardTiming() || (kind === 'across' && !hasProjectionMeter)) return;
        setPositionPopup(null); setMeterBar(null);
        // The shared guard permits closing only an unchanged fret draft.
        if (draftRef.current) setDraft(null);
        setTimingReport(null); setTimingStale(false); timingReturn.current = null;
        if (focusDetails) showDetails.current = 'written';
        const serial = ++writtenSerial.current;
        setWrittenReport(kind === 'local'
            ? { kind, snapshot: observeTabWrittenTime(document, writtenMeasure), serial }
            : { kind, snapshot: observeTabAcrossBarsWrittenTime(document, writtenMeasure, { model: 'regular-bar-origins' }), serial });
        setWrittenStale(null); setTimingNotice(null);
    };
    const closeWrittenTime = () => {
        if (!guardTiming()) return;
        setWrittenReport(null); setWrittenStale(null); focusEvidenceElement(writtenButton.current ?? timingButton.current ?? analyzeButton.current);
    };
    const closeTiming = () => {
        if (!guardTiming()) return;
        setTimingReport(null); timingReturn.current = null; focusEvidenceElement(checkButton.current ?? timingButton.current ?? analyzeButton.current);
    };
    const navigateTiming = (target: TabTimingTarget, origin: HTMLButtonElement) => {
        if (!guardTiming() || timingReport?.document !== document) return;
        const matches = document.moments.filter(moment => moment.id === target.momentId);
        if (matches.length !== 1 || (target.noteId && document.moments.flatMap(moment => moment.notes).filter(note => note.id === target.noteId).length !== 1)) return;
        const cell = { momentId: target.momentId, string: target.string ?? 0 };
        // A clean, unchanged fret input may be closed without writing the score.
        if (draftRef.current) setDraft(null);
        setEvidence(null); setEvidenceNotice(null);
        choose(cell, false, target.string === undefined);
        timingReturn.current = { document, origin };
        if (target.string === undefined) pendingHeader.current = target.momentId;
        else focusCell(cell);
        setTimingNotice(null);
    };

    useLayoutEffect(() => {
        if (meterBar === null) return;
        meterEditor.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        meterEditor.current?.querySelector<HTMLElement>('[role="spinbutton"]')?.focus({ preventScroll: true });
    }, [meterBar]);
    useLayoutEffect(() => {
        if (!positionPopup || !positionEditor.current || !positionTrigger.current) return;
        positionEditor.current.querySelector<HTMLElement>('button[aria-pressed]')?.focus({ preventScroll: true });
        return anchorScorePopup(positionTrigger.current, positionEditor.current, 'bottom-start');
    }, [positionPopup]);
    useLayoutEffect(() => {
        if (error && input.current && inputError.current) return anchorScorePopup(input.current, inputError.current, 'bottom-start');
    }, [error]);
    const closePositionEditor = () => {
        setPositionPopup(null);
        positionTrigger.current?.focus({ preventScroll: true });
    };

    const cancelHold = () => { if (hold.current) clearTimeout(hold.current.timer); hold.current = null; };
    useEffect(() => {
        const dismiss = () => { cancelHold(); setTouchActions(null); };
        const dismissPosition = () => {
            if (!notationDraft.current.dirty && !notationDraft.current.composing) setPositionPopup(null);
        };
        const dismissScroll = (event: Event) => {
            dismiss();
            if (event.target instanceof Element && event.target.getAttribute('aria-label')?.startsWith('Tab score — bars')) dismissPosition();
        };
        const dismissOutside = (event: PointerEvent) => {
            // These controls have their own guard, before blur can commit or unmount a draft.
            if (event.target instanceof Element && event.target.closest('[data-timing-controls]')) return;
            if (!(event.target instanceof Element) || !event.target.closest('[data-position-editor], [data-position-trigger]')) setPositionPopup(null);
            if (event.target instanceof Element && event.target.closest('[data-column-header], [data-column-actions]')) return;
            skipHeaderClick.current = false;
            dismiss();
        };
        window.addEventListener('scroll', dismissScroll, true);
        window.addEventListener('resize', dismissPosition);
        window.addEventListener('pointerdown', dismissOutside, true);
        return () => { cancelHold(); window.removeEventListener('scroll', dismissScroll, true); window.removeEventListener('resize', dismissPosition); window.removeEventListener('pointerdown', dismissOutside, true); };
    }, []);

    useLayoutEffect(() => {
        const emitted = emittedSelection.current;
        if (Math.min(emitted.start, emitted.end) !== lower || Math.max(emitted.start, emitted.end) !== upper) anchor.current = selection.start;
    }, [lower, upper, selection.start]);
    useLayoutEffect(() => {
        if (draft) {
            input.current?.focus({ preventScroll: true });
            input.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
            if (inputSelection.current === 'all') input.current?.select();
            else input.current?.setSelectionRange(input.current.value.length, input.current.value.length);
        }
        // Typing must preserve the native caret; only a newly opened editor requests focus.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [draft?.revision]);
    useLayoutEffect(() => {
        if (pendingHistory.current && pendingHistory.current.document !== document) {
            if (pendingHistory.current.columns) pendingHeader.current = '';
            else if (current) pendingFocus.current = cellKey(current);
            pendingHistory.current = null;
        }
        if (pendingBar.current && pendingBar.current !== document) {
            pendingBar.current = null;
            if (current) pendingFocus.current = cellKey(current);
        }
        if (!draft && pendingHeader.current !== null) {
            const header = headers.current.get(pendingHeader.current)
                ?? (current ? headers.current.get(current.momentId) : undefined);
            header?.focus({ preventScroll: true });
            header?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
            pendingHeader.current = null;
        }
        if (draft || pendingFocus.current === null) return;
        const button = buttons.current.get(pendingFocus.current);
        button?.focus({ preventScroll: true });
        button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        pendingFocus.current = null;
    });

    const setDraft = (value: Draft | null) => {
        draftRef.current = value; setDraftState(value);
        if (value === null) setTimingNotice(null);
        const fret = value && parseFret(value.text, !!onSetMute);
        onDraftStatusChange?.(!value || value.text === textAt(value.cell) ? null : fret === undefined ? 'invalid'
            : fret === null ? 'empty' : fret === 'x' ? 'mute' : 'note');
    };
    const fretAt = (cell: TabActiveCell) => document.moments.find(moment => moment.id === cell.momentId)?.notes.find(note => note.string === cell.string)?.fret ?? null;
    const textAt = (cell: TabActiveCell) => {
        const moment = document.moments.find(moment => moment.id === cell.momentId);
        return moment?.mutes?.some(mute => mute.string === cell.string) ? 'x' : fretAt(cell)?.toString() ?? '';
    };
    const writeFret = (cell: TabActiveCell, fret: number | null) => {
        const moment = document.moments.find(moment => moment.id === cell.momentId);
        if (fretAt(cell) !== fret || moment?.rest || moment?.mutes?.some(mute => mute.string === cell.string)
            || (moment && sustainedAt(moment, cell.string))) onSetFret({ ...cell, fret });
    };
    const commit = (keepInputUntilBlur = false) => {
        const edit = draftRef.current;
        if (!edit) return true;
        if (composing.current) return false;
        const fret = parseFret(edit.text, !!onSetMute);
        if (fret === undefined) {
            setError(`Enter a fret from 0–36${onSetMute ? ', x for mute' : ''}, or leave the cell empty.`);
            return false;
        }
        if (!keepInputUntilBlur) setDraft(null);
        setError(null); setTimingNotice(null);
        // Opening a rest/sustain cell for inspection must not erase its metadata on blur.
        // Delete explicitly clears it; typing a fret or x explicitly replaces it.
        if (edit.text === '' && textAt(edit.cell) === '') return true;
        if (fret === 'x') onSetMute?.({ ...edit.cell, enabled: true });
        else writeFret(edit.cell, fret);
        return true;
    };
    const focusCell = (cell: TabActiveCell) => {
        pendingFocus.current = cellKey(cell);
        if (!draftRef.current) {
            const button = buttons.current.get(cellKey(cell));
            button?.focus({ preventScroll: true });
            button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        }
    };
    const choose = (cell: TabActiveCell, extending: boolean, columns = false) => {
        const index = document.moments.findIndex(moment => moment.id === cell.momentId);
        if (index < 0) return;
        if (!extending) anchor.current = index;
        const next = { start: extending ? anchor.current : index, end: index };
        emittedSelection.current = next;
        setFeedback('');
        setTouchActions(null);
        setPositionPopup(null);
        setInsertionCursor(null);
        setColumnMode(columns);
        onActiveCellChange(cell);
        onSelect(next);
    };
    const begin = (cell: TabActiveCell, text: string, select: 'all' | 'end') => {
        inputSelection.current = select;
        pendingFocus.current = null;
        setError(null);
        setDraft({ cell, text, revision: ++revision.current });
    };
    const cancel = (cell: TabActiveCell) => { setDraft(null); setError(null); focusCell(cell); };
    const clear = (cell: TabActiveCell) => { setDraft(null); setError(null); writeFret(cell, null); focusCell(cell); };
    const insertAt = (cell: TabActiveCell) => {
        if (!onInsertMoment || document.moments.length >= MAX_EDITABLE_TAB_MOMENTS || composing.current) return;
        const index = document.moments.findIndex(moment => moment.id === cell.momentId);
        if (index < 0) return;
        const edit = draftRef.current;
        const fret = edit && parseFret(edit.text, !!onSetMute);
        const combine = onEdit && edit && edit.cell.momentId === cell.momentId
            && fret !== undefined && edit.text !== textAt(edit.cell);
        if (combine) {
            setDraft(null);
            setError(null);
        } else if (!commit()) {
            input.current?.focus();
            return;
        }
        setTouchActions(null);
        pendingInsertion.current = { document, afterId: cell.momentId, successorId: document.moments[index + 1]?.id, string: cell.string };
        if (combine) onEdit({ type: 'insert-moment', afterId: cell.momentId, input: { string: edit.cell.string, fret } });
        else onInsertMoment(cell.momentId);
    };
    const advanceAtBarEnd = (event: React.KeyboardEvent, cell: TabActiveCell) => {
        if (!onEdit || !onInsertMoment || !continuous || event.shiftKey || extend || document.moments.length >= MAX_EDITABLE_TAB_MOMENTS) return false;
        const index = document.moments.findIndex(moment => moment.id === cell.momentId);
        if (document.moments[index + 1]?.measure === document.moments[index]?.measure) return false;
        const text = draftRef.current?.text ?? textAt(cell);
        if (!text || parseFret(text, !!onSetMute) === undefined) return false;
        event.preventDefault();
        insertAt(cell);
        return true;
    };
    const onInsertionKey = (event: React.KeyboardEvent<HTMLButtonElement>, momentId: string) => {
        if (event.ctrlKey || event.metaKey) {
            if (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y') {
                event.preventDefault();
                pendingHistory.current = { document, columns: false };
                if (event.shiftKey || event.key.toLowerCase() === 'y') onRedo(); else onUndo();
            }
            return;
        }
        if (event.key === 'Escape' && current) { event.preventDefault(); focusCell(current); return; }
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            const cell = { momentId, string: current?.string ?? 0 };
            choose(cell, false); focusCell(cell); return;
        }
        const index = document.moments.findIndex(moment => moment.id === momentId);
        const nextIndex = event.key === 'ArrowLeft' ? Math.max(0, index - 1)
            : event.key === 'ArrowRight' ? Math.min(document.moments.length - 1, index + 1)
                : event.key === 'Home' ? 0 : event.key === 'End' ? document.moments.length - 1 : null;
        if (nextIndex === null) return;
        event.preventDefault();
        const button = insertionButtons.current.get(document.moments[nextIndex].id);
        button?.focus({ preventScroll: true });
        button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    };
    const focusHeader = (momentId: string) => {
        pendingFocus.current = null;
        pendingHeader.current = momentId;
        headers.current.get(momentId)?.focus({ preventScroll: true });
    };
    const chooseHeader = (momentId: string, extending: boolean) => {
        choose({ momentId, string: current?.string ?? 0 }, extending, true);
        focusHeader(momentId);
    };
    const deleteSelectedColumns = () => {
        if (!onDeleteMoments || !commit()) return;
        cancelHold(); setTouchActions(null);
        pendingHeader.current = '';
        onDeleteMoments(document.moments.slice(lower, upper + 1).map(moment => moment.id));
    };
    const activeMoment = document.moments.find(moment => moment.id === current?.momentId);
    const selectedRange = lower === upper ? undefined : document.moments.slice(lower, upper + 1);
    const activeChord = suppliedRows.find(({ placement }) => activeMoment && placement?.kind === 'positions'
        && placement.first <= activeMoment.index && placement.last >= activeMoment.index);
    const preview = previewFret(document, activeMoment, draft, !!onSetMute);
    const timedEvent = activeMoment && current ? activeMoment.rest ??
        activeMoment.notes.find(note => note.string === current.string) ?? sustainedAt(activeMoment, current.string) : undefined;
    const chooseDuration = (duration?: TabFraction) => {
        if (!onEdit || !current || composing.current || choosingMelody) return;
        const edit = draftRef.current;
        const fret = edit && parseFret(edit.text, !!onSetMute);
        if (edit && typeof fret === 'number') {
            setDraft(null);
            setError(null);
            onEdit({ type: 'choose-duration', duration, input: { ...edit.cell, fret } });
        } else {
            if (!commit() || !guardTiming()) return;
            onEdit({ type: 'choose-duration', duration });
        }
        if (!columnMode) focusCell(current);
    };
    const remaining = MAX_EDITABLE_TAB_MOMENTS - document.moments.length;
    const canDuplicate = upper - lower + 1 <= remaining;
    const canPaste = clipboard.length > 0 && clipboard.length <= remaining + (activeMoment && isEmptyTabMoment(activeMoment) ? 1 : 0);

    function runCommand(command: ScoreCommand, origin?: HTMLButtonElement) {
        if (!current || !onEdit || !activeMoment || choosingMelody || composing.current) return;
        if (draftRef.current) {
            // Read the new document, including the last fret, before naming or copying its grip.
            if (commit()) queued.current = { command, origin };
            else input.current?.focus();
            return;
        }
        if (!canOpenScoreReading()) return;
        setFeedback('');
        if (command === 'name' && origin) {
            const index = activeChord?.placement?.kind === 'positions' ? activeChord.placement.first : activeMoment.index;
            openChordEditor(document.moments[index], index, origin, activeChord);
        } else if (typeof command === 'object' && harmony && !activeChord) {
            const choice = scoreChordChoices(activeMoment, readingReferences?.frame ?? null).find(item => item.key === command.adopt);
            if (!choice) return;
            const result = prepareSuppliedChord(document, harmony.scoreId, harmony.originsRevision, harmony.suppliedHarmony, {
                id: '', scoreId: harmony.scoreId, chord: choice.chord,
                binding: { kind: 'positions', firstId: activeMoment.id, lastId: activeMoment.id },
            });
            if ('error' in result) { setFeedback('Check the chord placement.'); return; }
            onEdit({ type: 'save-supplied-chord', entry: result.entry, document });
            focusCell(current);
        } else if (command === 'copy') {
            setClipboard(document.moments.slice(lower, upper + 1));
            setFeedback(lower === upper ? 'Position copied' : `${upper - lower + 1} positions copied`);
            focusCell(current);
        } else if (command === 'delete') {
            deleteSelectedColumns();
        } else if (command === 'paste' || command === 'duplicate') {
            if (command === 'paste' ? !canPaste : !canDuplicate) {
                setFeedback('Not enough space for these positions.');
                return;
            }
            pendingHistory.current = { document, columns: columnMode };
            if (command === 'paste') onEdit({ type: 'paste-moments', afterId: activeMoment.id, moments: clipboard });
            else onEdit({ type: 'duplicate-moments', selection: { start: lower, end: upper } });
        }
    }

    useLayoutEffect(() => {
        const next = queued.current;
        if (!next || draft) return;
        queued.current = null;
        runCommand(next.command, next.origin);
    });

    const onHeaderKey = (event: React.KeyboardEvent<HTMLButtonElement>, momentId: string) => {
        if (choosingMelody || event.nativeEvent.isComposing || composing.current) return;
        if (event.ctrlKey || event.metaKey) {
            if (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y') {
                event.preventDefault();
                pendingHistory.current = { document, columns: true };
                if (event.shiftKey || event.key.toLowerCase() === 'y') onRedo(); else onUndo();
            }
            return;
        }
        const index = document.moments.findIndex(moment => moment.id === momentId);
        if (index < 0) return;
        if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault();
            deleteSelectedColumns();
            return;
        }
        if (event.key === 'Insert' && onInsertMoment) {
            event.preventDefault(); insertAt({ momentId, string: current?.string ?? 0 }); return;
        }
        if (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'Escape') {
            event.preventDefault();
            const cell = { momentId, string: current?.string ?? 0 };
            choose(cell, false); focusCell(cell); return;
        }
        const nextIndex = event.key === 'ArrowLeft' ? Math.max(0, index - 1)
            : event.key === 'ArrowRight' ? Math.min(document.moments.length - 1, index + 1)
                : event.key === 'Home' ? 0 : event.key === 'End' ? document.moments.length - 1 : null;
        if (nextIndex !== null) { event.preventDefault(); chooseHeader(document.moments[nextIndex].id, event.shiftKey); }
    };
    const startHeaderDrag = (event: React.PointerEvent<HTMLButtonElement>, momentId: string) => {
        if (choosingMelody || event.button !== 0 || composing.current) return;
        if (!commit()) { input.current?.focus(); return; }
        const index = document.moments.findIndex(moment => moment.id === momentId);
        // A long press inside a touch-selected range offers deletion of that whole range.
        if (event.pointerType === 'touch' && columnMode && lower < upper && index >= lower && index <= upper) {
            setTouchActions(null); anchor.current = index;
            onActiveCellChange({ momentId, string: current?.string ?? 0 }); focusHeader(momentId);
        } else chooseHeader(momentId, event.shiftKey);
        drag.current = { pointerId: event.pointerId, startId: momentId, moved: false };
        cancelHold();
        if (event.pointerType === 'touch' && onDeleteMoments) {
            const pointerId = event.pointerId;
            hold.current = { x: event.clientX, y: event.clientY, pointerId, timer: setTimeout(() => {
                hold.current = null;
                if (drag.current?.pointerId !== pointerId || drag.current.moved) return;
                drag.current.longPressed = true;
                skipHeaderClick.current = true;
                setTouchActions(momentId);
            }, 550) };
        }
        event.currentTarget.setPointerCapture?.(event.pointerId);
    };
    const moveHeaderDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
        const gesture = drag.current;
        if (!gesture || gesture.pointerId !== event.pointerId) return;
        if (hold.current && Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > 9) cancelHold();
        if (gesture.longPressed) return;
        let closest: { id: string; distance: number } | null = null;
        for (const [id, header] of headers.current) {
            const bounds = header.getBoundingClientRect();
            if (event.clientY < bounds.top || event.clientY > bounds.bottom || bounds.width === 0) continue;
            const distance = Math.abs(event.clientX - (bounds.left + bounds.right) / 2);
            if (!closest || distance < closest.distance) closest = { id, distance };
        }
        if (closest && closest.id !== gesture.startId) { gesture.moved = true; cancelHold(); }
        if (closest && closest.id !== current?.momentId) chooseHeader(closest.id, true);
    };
    const endHeaderDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        cancelHold();
        skipHeaderClick.current = drag.current.moved || Boolean(drag.current.longPressed);
        drag.current = null;
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    };
    const navigate = (event: React.KeyboardEvent, cell: TabActiveCell) => {
        const index = document.moments.findIndex(moment => moment.id === cell.momentId);
        if (event.key === 'ArrowRight' && (draftRef.current || index === document.moments.length - 1) && advanceAtBarEnd(event, cell)) return true;
        let nextIndex = index, nextString = cell.string;
        switch (event.key) {
            case 'ArrowLeft': nextIndex = Math.max(0, index - 1); break;
            case 'ArrowRight': nextIndex = Math.min(document.moments.length - 1, index + 1); break;
            case 'ArrowUp': nextString = Math.max(0, cell.string - 1); break;
            case 'ArrowDown': nextString = Math.min(5, cell.string + 1); break;
            case 'Home': nextIndex = 0; break;
            case 'End': nextIndex = document.moments.length - 1; break;
            default: return false;
        }
        event.preventDefault();
        if (!commit()) return true;
        const next = { momentId: document.moments[nextIndex].id, string: nextString };
        choose(next, event.shiftKey || extend);
        focusCell(next);
        return true;
    };
    const onCellKey = (event: React.KeyboardEvent<HTMLButtonElement>, cell: TabActiveCell) => {
        if (event.nativeEvent.isComposing || composing.current) return;
        if (event.ctrlKey || event.metaKey) {
            if (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y') {
                event.preventDefault();
                pendingHistory.current = { document, columns: false };
                if (event.shiftKey || event.key.toLowerCase() === 'y') onRedo(); else onUndo();
            }
            return;
        }
        if (event.key === 'ArrowUp' && cell.string === 0 && !event.shiftKey) {
            event.preventDefault(); chooseHeader(cell.momentId, false); return;
        }
        if (navigate(event, cell)) return;
        if (event.key === 'Insert' && onInsertMoment) { event.preventDefault(); insertAt(cell); return; }
        if (/^\d$/.test(event.key)) { event.preventDefault(); begin(cell, event.key, 'end'); }
        else if (onSetMute && /^[xX]$/.test(event.key)) { event.preventDefault(); begin(cell, 'x', 'end'); }
        else if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); begin(cell, textAt(cell), 'all'); }
        else if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault();
            if (lower < upper && onDeleteMoments) deleteSelectedColumns();
            else clear(cell);
        }
    };
    const onInputKey = (event: React.KeyboardEvent<HTMLInputElement>, cell: TabActiveCell) => {
        if (event.nativeEvent.isComposing || composing.current) return;
        if (event.ctrlKey || event.metaKey) {
            // Keep native text selection and editing shortcuts inside a nonempty draft.
            const empty = draftRef.current?.text === '' && textAt(cell) === '';
            const key = event.key.toLowerCase();
            if (onEdit && key === 'v' && clipboard.length && empty) {
                event.preventDefault();
                runCommand('paste');
            } else if (onEdit && key === 'c' && input.current?.selectionStart === input.current?.selectionEnd) {
                event.preventDefault();
                runCommand('copy');
            } else if (onEdit && key === 'd') {
                event.preventDefault();
                runCommand('duplicate');
            } else if (empty && key === 'z') {
                event.preventDefault();
                setDraft(null);
                pendingHistory.current = { document, columns: false };
                if (event.shiftKey) onRedo(); else onUndo();
            }
            return;
        }
        if (event.key === 'Enter' && advanceAtBarEnd(event, cell)) return;
        if (event.key === 'Insert' && onInsertMoment) { event.preventDefault(); insertAt(cell); return; }
        if (navigate(event, cell)) return;
        if (event.key === 'Enter') {
            event.preventDefault();
            if (commit()) {
                const index = document.moments.findIndex(moment => moment.id === cell.momentId);
                const next = { momentId: document.moments[Math.min(index + 1, document.moments.length - 1)].id, string: cell.string };
                choose(next, false); focusCell(next);
            }
        }
        else if (event.key === 'Escape') { event.preventDefault(); cancel(cell); }
        else if (event.key === 'Delete') { event.preventDefault(); clear(cell); }
        // Keep this DOM input until native focus has moved out of the grid.
        else if (event.key === 'Tab' && !commit(true)) event.preventDefault();
    };

    useLayoutEffect(() => {
        const pending = pendingInsertion.current;
        if (!pending || pending.document === document) return;
        const index = document.moments.findIndex(moment => moment.id === pending.afterId);
        const inserted = document.moments[index + 1];
        pendingInsertion.current = null;
        if (index < 0 || !inserted || inserted.id === pending.successorId || document.moments.length <= pending.document.moments.length) return;
        const cell = { momentId: inserted.id, string: pending.string };
        choose(cell, false);
        begin(cell, '', 'end');
    });

    const { scoreRef, systems } = useScoreLayout(document, !!draft || !!positionPopup);
    const revealResult = (annotation: TabScoreAnnotation, origin: HTMLButtonElement) => {
        const systemIndex = systems.findIndex(system =>
            system.measures.some(measure => measure.number === document.moments[annotation.start].measure));
        if (systemIndex < 0) return;
        setEvidence(null);
        setOpenAnnotation({ annotation, document, systemIndex, origin, fromResults: true });
    };
    const annotationDetail = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (!currentAnnotation?.fromResults) return;
        annotationDetail.current?.focus({ preventScroll: true });
        headers.current.get(currentAnnotation.annotation.startMomentId)?.scrollIntoView?.({ block: 'start', inline: 'nearest' });
    }, [currentAnnotation]);

    const timingTools = <div className={timingStyles.toolbar} {...readControls('written')}>
            {timingContext}
            <button type="button" ref={checkButton} className={timingStyles.action} aria-label="Check timing" aria-expanded={timingReport?.document === document}
                onClick={() => {
                    if (!guardTiming()) return;
                    setPositionPopup(null); setMeterBar(null);
                    setWrittenReport(null); setWrittenStale(null);
                    showDetails.current = 'timing';
                    setTimingReport({ document, result: inspectTabTiming(document), serial: ++timingSerial.current });
                    setTimingStale(false); setTimingNotice(null); timingReturn.current = null;
                }}>Check</button>
            <button type="button" ref={writtenButton} className={timingStyles.action} aria-label="View written time" aria-expanded={writtenCurrent}
                onClick={() => showWrittenTime('local', true)}>Written time</button>
        </div>;
    const timeReadings = <div className={timingStyles.detailsShelf} {...readControls('written')}>
            {writtenCurrent && writtenReport && <div ref={writtenDetails} tabIndex={-1} aria-label="Written time details" className={timingStyles.focusTarget}
                onKeyDown={event => {
                    if (event.key === 'Escape' && event.target === event.currentTarget && !event.nativeEvent.isComposing) closeWrittenTime();
                }}>
                <div className={timingStyles.toolbar} role="group" aria-label="Written time scope" onKeyDown={event => {
                    if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); closeWrittenTime(); }
                }}>
                    <button type="button" className={`${timingStyles.action} ${acrossStyles.scopeAction}`} aria-pressed={writtenReport.kind === 'local'}
                        onClick={() => showWrittenTime('local')}>This bar</button>
                    <button type="button" className={`${timingStyles.action} ${acrossStyles.scopeAction}`} aria-pressed={writtenReport.kind === 'across'} disabled={!hasProjectionMeter}
                        onClick={() => showWrittenTime('across')}>Across full bars{hasProjectionMeter && document.meter ? ` · ${document.meter.numerator}/${document.meter.denominator}` : ''}</button>
                    {!hasProjectionMeter && <p>Set meter to compare bars</p>}
                </div>
                {writtenReport.kind === 'local'
                    ? <WrittenTimePanel key={writtenReport.serial} snapshot={writtenReport.snapshot}
                        onAction={guardTiming} onClose={closeWrittenTime}
                        onRevealEvidence={(target, origin) => revealEvidence('written', target, origin)} />
                    : <AcrossBarsWrittenTimePanel key={writtenReport.serial} snapshot={writtenReport.snapshot}
                        readingReferences={readingReferences} onAction={guardTiming} onClose={closeWrittenTime}
                        onRevealEvidence={(target, origin) => revealEvidence('written', target, origin)} />}
            </div>}
            {timingReport?.document === document && <div ref={timingDetails} tabIndex={-1} aria-label="Timing check details" className={timingStyles.focusTarget}
                onKeyDown={event => {
                    if (event.key === 'Escape' && event.target === event.currentTarget && !event.nativeEvent.isComposing) closeTiming();
                }}>
                <TimingInspectionPanel key={timingReport.serial} document={document} report={timingReport.result} onNavigate={navigateTiming}
                    onClose={closeTiming} />
            </div>}
        </div>;
    const renderSystems = (layer: ScoreHarmonyLayer | null, panelDraftOpen: boolean) => systems.map(({ measures: system, sheetStyle }, systemIndex) => {
            const slots = system.flatMap<{ moment: TabMoment | null; index: number; measure: number }>(measure => measure.moments.length ? measure.moments.map(item => ({ ...item, measure: measure.number })) : [{ moment: null, index: -1, measure: measure.number }]);
            const firstIndex = slots.find(item => item.index >= 0)?.index ?? -1;
            const lastIndex = slots.findLast(item => item.index >= 0)?.index ?? -1;
            const visibleAnnotations = annotations.filter(annotation => firstIndex >= 0 && annotation.start <= lastIndex && annotation.end >= firstIndex);
            const selectedAnnotation = currentAnnotation?.systemIndex === systemIndex ? currentAnnotation.annotation : null;
            const annotationSteps = selectedSteps.size > 0;
            const visibleSteps = annotationSteps || layer?.motions.size ? slots.flatMap(({ moment, index }, column) => {
                const destination = moment && !annotationSteps ? moment.notes.find(note => layer?.motions.has(note.id)) : undefined;
                const step = destination ? layer?.motions.get(destination.id)?.semitones : selectedSteps.get(index);
                return step === undefined ? [] : [{ index, column, step }];
            }) : [];
            const visibleChords = suppliedRows.flatMap(row => {
                const { entry, chord, placement } = row;
                if (!chord || placement?.kind !== 'positions' || placement.first > lastIndex || placement.last < firstIndex) return [];
                const start = slots.findIndex(item => item.index >= placement.first && item.index <= placement.last);
                const end = slots.findLastIndex(item => item.index >= placement.first && item.index <= placement.last);
                return start < 0 ? [] : [{ id: entry.id, name: entry.chord.bass ? formatTabChordSymbol(entry.chord) : chord.name, start, end, row }];
            });
            const chordByColumn = new Map<number, (typeof visibleChords)[number]>();
            for (const chord of visibleChords) {
                for (let column = chord.start; column <= chord.end; column++) chordByColumn.set(column, chord);
            }
            // A range label is drawn once per system. Merge only a match at the
            // position where that label actually appears, never at another attack in its range.
            const suppliedLabels = new Map(visibleChords.map(item => [slots[item.start].moment!.id, item]));
            const matchedLabels = new Map<string, TabScoreAnnotation>();
            const remainingLabels = new Map<string, string>();
            for (const annotation of harmony && onEdit ? visibleAnnotations : []) {
                const choices = annotation.chordChoices;
                if (annotation.kind !== 'chord' || annotation.startMomentId !== annotation.endMomentId || !choices?.length) continue;
                const slot = suppliedLabels.get(annotation.startMomentId);
                if (!slot || slots[slot.start].index !== annotation.start || annotation.end !== annotation.start) continue;
                const supplied = slot.row.chord;
                if (!supplied) continue;
                const match = choices.find(choice => choice.match === 'exact' && choice.chord.root === supplied.root
                    && choice.chord.chordId === supplied.chordId && choice.chord.bass === supplied.bass);
                if (!match) continue;
                matchedLabels.set(annotation.startMomentId, annotation);
                remainingLabels.set(annotation.id, formatScoreAnnotationNames(choices.filter(choice => choice !== match).map(choice => choice.name)));
            }
            const annotationRows = (placement: 'above' | 'below') => {
                const placed: { annotation: TabScoreAnnotation; label: string; start: number; end: number; lane: number }[] = [];
                const laneEnds: number[] = [];
                // Pack in score order, independently of the engine's annotation-kind order.
                const ordered = visibleAnnotations.filter(item => item.placement === placement)
                    .sort((a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id));
                for (const annotation of ordered) {
                    const label = remainingLabels.get(annotation.id) ?? annotation.label;
                    if (!label) continue;
                    const start = Math.max(0, slots.findIndex(item => item.index >= Math.max(firstIndex, annotation.start)));
                    const lastSlot = slots.findLastIndex(item => item.index >= 0 && item.index <= Math.min(lastIndex, annotation.end));
                    const end = Math.max(start, lastSlot);
                    let lane = laneEnds.findIndex(value => value < start);
                    if (lane < 0) lane = laneEnds.length;
                    laneEnds[lane] = end;
                    placed.push({ annotation, label, start, end, lane });
                }
                return placed.length > 0 && <div className={styles.annotations} data-placement={placement} {...readControls('annotation')}>
                    {placed.map(({ annotation, label, start, end, lane }) => <button key={annotation.id} type="button"
                        disabled={!!choosingMelody}
                        className={styles.annotation} style={{ gridColumn: `${start + 2} / span ${end - start + 1}`, gridRow: lane + 1,
                            // Do not stretch a single-bar bracket across the empty remainder of the system.
                            maxWidth: slots[start].measure === slots[end].measure && end > start
                                ? `calc(var(--score-step) * ${end - start + 1})` : undefined }}
                        data-span={end > start} data-source={annotation.source} data-kind={annotation.kind}
                        aria-label={`${label}, ${annotation.kind} annotation`} title={remainingLabels.has(annotation.id) ? 'Alternative chord reading' : label} aria-expanded={annotation === selectedAnnotation}
                        aria-describedby={annotation === selectedAnnotation ? `${errorId}-annotation-detail` : undefined}
                        onKeyDown={event => {
                            if (event.key === 'Escape' && selectedAnnotation === annotation && !event.nativeEvent.isComposing) {
                                event.preventDefault(); setOpenAnnotation(null);
                            }
                        }}
                        onClick={event => {
                            setEvidence(null); setEvidenceNotice(null); setTimingNotice(null);
                            const slot = slots[start];
                            if (harmony && onEdit && !panelDraftOpen && annotation.chordChoices?.length && annotation.startMomentId === annotation.endMomentId
                                && slot.moment?.id === annotation.startMomentId && !chordByColumn.has(start)) {
                                openChordEditor(slot.moment, slot.index, event.currentTarget, undefined, annotation.chordChoices);
                                return;
                            }
                            setOpenAnnotation(annotation === selectedAnnotation ? null : { annotation, document, systemIndex, origin: event.currentTarget });
                        }}>
                        <span>{annotation.source === 'candidate' ? label.replace(/\s*\?$/, '') : label}</span>{annotation.source === 'candidate' && <small aria-label="Candidate">?</small>}
                    </button>)}
                </div>;
            };
            return <section className={styles.system} key={system[0].number} aria-label={`Bars ${system[0].number}–${system.at(-1)!.number}`}>
                <div className={styles.viewport} role="region" tabIndex={onEdit && !choosingMelody ? 0 : undefined} aria-label={`Tab score — bars ${system[0].number}–${system.at(-1)!.number}`}>
                    <div className={styles.sheet} style={sheetStyle}>
                        {onEdit && <div className={styles.measureLane}>
                            <span aria-hidden="true" />
                            {system.map(measure => <button key={measure.number} type="button" className={styles.measureControl}
                                disabled={!!choosingMelody}
                                style={{ gridColumn: `span ${Math.max(1, measure.moments.length)}` }}
                                aria-label={`Bar ${measure.number} meter: ${document.meter ? `${document.meter.numerator}/${document.meter.denominator}` : 'unspecified'}`}
                                title={`Bar ${measure.number} · Edit score meter`}
                                aria-expanded={meterBar === measure.number}
                                onClick={() => { if (commit()) setMeterBar(previous => previous === measure.number ? null : measure.number); }}>
                                {measure.number}{measure.number === 1 && document.meter && <span>{document.meter.numerator}/{document.meter.denominator}</span>}
                            </button>)}
                        </div>}
                        {harmony && onEdit && visibleChords.length > 0 && <div className={harmonyStyles.scoreLabels} role="group" aria-label="Score chord names"
                            onPointerDownCapture={event => { if (!commit()) event.preventDefault(); }}>
                            <span className={styles.yours} aria-hidden="true">Yours</span>
                            {visibleChords.map(chord => {
                                const { moment, index } = slots[chord.start];
                                if (!moment) return null;
                                const matched = matchedLabels.get(moment.id);
                                return <button key={moment.id} type="button"
                                    ref={button => { if (button) chordSlotButtons.current.set(moment.id, button); else chordSlotButtons.current.delete(moment.id); }}
                                    className={`${harmonyStyles.scoreLabel} ${styles.suppliedLabel}`}
                                    disabled={!!choosingMelody || panelDraftOpen} data-current={current?.momentId === moment.id}
                                    aria-label={`${chord.name}, supplied chord`}
                                    title={matched ? 'Matches the fretted notes at this position' : `Edit ${chord.name}`}
                                    style={{ gridColumn: `${chord.start + 2} / span ${chord.end - chord.start + 1}` }}
                                    onClick={event => openChordEditor(moment, index, event.currentTarget, chord.row, matched?.chordChoices)}>
                                    {chord.name}
                                </button>;
                            })}
                        </div>}
                        {annotationRows('above')}
                        <div className={styles.headers}>
                            <span className={styles.corner} aria-hidden="true" />
                            {system.map(measure => <div key={measure.number} className={styles.measureHeader} data-measure={measure.number}
                                style={{ gridColumn: `span ${Math.max(1, measure.moments.length)}` }}>
                                {!onEdit && <span className={styles.measureNumber} aria-hidden="true">{measure.number}</span>}
                                {measure.moments.map(({ moment, index }) => {
                                    const length = commonDuration([moment]);
                                    const description = [
                                        moment.rest ? ['rest', durationDetail(moment.rest.duration)].filter(Boolean).join(', ') : '',
                                        ...moment.notes.map(note => `string ${note.string + 1}, fret ${note.fret}${note.duration ? `, ${durationDetail(note.duration)}` : ''}`),
                                        ...(moment.mutes ?? []).map(mute => `string ${mute.string + 1}, muted x`),
                                        ...(moment.sustains ?? []).map(sustain => { const note = notesById.get(sustain.noteId); return [note ? `string ${note.string + 1}, tied fret ${note.fret}` : 'sustain', durationDetail(sustain.duration)].filter(Boolean).join(', '); }),
                                    ].filter(Boolean).join('; ') || 'empty';
                                    return <button key={moment.id} ref={element => { if (element) headers.current.set(moment.id, element); else headers.current.delete(moment.id); }}
                                        type="button" tabIndex={columnMode && current?.momentId === moment.id ? 0 : -1} className={styles.header}
                                        disabled={!!choosingMelody}
                                        data-column-header="true"
                                        data-evidence={currentEvidence?.target.momentIds.has(moment.id) || undefined}
                                        aria-label={`Onset ${index + 1}, bar ${moment.measure}: ${description}`} aria-pressed={index >= lower && index <= upper}
                                        title="Select column · drag to select · Delete to remove"
                                        onPointerDown={event => startHeaderDrag(event, moment.id)} onPointerMove={moveHeaderDrag}
                                        onContextMenu={event => { if (touchActions || hold.current) event.preventDefault(); }}
                                        onPointerUp={endHeaderDrag} onPointerCancel={() => { cancelHold(); drag.current = null; skipHeaderClick.current = false; setTouchActions(null); }}
                                        onKeyDown={event => onHeaderKey(event, moment.id)}
                                        onClick={event => {
                                            if (skipHeaderClick.current) { skipHeaderClick.current = false; return; }
                                            if (!commit()) { input.current?.focus(); return; }
                                            chooseHeader(moment.id, event.shiftKey || extend);
                                        }}>
                                        {length !== undefined && <span className={styles.duration} aria-hidden="true">{durationLabel(length)}</span>}
                                        <span className={styles.onsetDot} aria-hidden="true" />
                                    </button>;
                                })}
                                {touchActions && measure.moments.some(item => item.moment.id === touchActions) && <div role="group" aria-label="Column actions" data-column-actions="true"
                                    className={styles.touchActions} style={{ left: `clamp(0px, calc(${(measure.moments.findIndex(item => item.moment.id === touchActions) + .5)} * var(--score-step) - 26px), calc(100% - 52px))` }}
                                    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setTouchActions(null); focusHeader(touchActions); } }}>
                                    <button type="button" aria-label="Delete selected columns" onClick={deleteSelectedColumns}><Trash2 size={19} aria-hidden="true" /></button>
                                </div>}
                            </div>)}
                        </div>
                        <div className={styles.scoreBody}>
                        <div role="grid" aria-label={`${choosingMelody ? 'Choose melody notes on tab' : 'Editable tab'}${systemIndex === 0 ? '' : `, bars ${system[0].number}–${system.at(-1)!.number}`}`}
                            aria-rowcount={6} aria-colcount={slots.length + 1} className={styles.grid}>
                            <div className={styles.barlines} aria-hidden="true">
                                <span />
                                {system.map(measure => <span key={measure.number} className={styles.measureRule}
                                    style={{ gridColumn: `span ${Math.max(1, measure.moments.length)}` }} />)}
                            </div>
                            {document.tuningMidi.map((midi, string) => <div role="row" aria-rowindex={string + 1} className={styles.row} key={string}>
                                <span role="rowheader" aria-colindex={1} className={styles.stringLabel} aria-label={`String ${string + 1}, ${getKeyName(midi % 12)}`}>{string === 0 && midi === 64 ? 'e' : getKeyName(midi % 12)}</span>
                                {slots.map(({ moment, index, measure }, slotIndex) => {
                                    const startsBar = slotIndex === 0 || slots[slotIndex - 1].measure !== measure;
                                    if (!moment) return <div key={`empty-${measure}`} role="gridcell" aria-colindex={slotIndex + 2}
                                        aria-label={`Empty bar ${measure}`} className={styles.cell} data-bar-start={startsBar} />;
                            const cell = { momentId: moment.id, string }, key = cellKey(cell);
                            const note = moment.notes.find(item => item.string === string);
                            const melodyChoice = choosingMelody?.byCell.get(key);
                            const isMelodyNote = !!melodyChoice && choosingMelody?.picked.get(moment.id) === melodyChoice.noteId;
                            const mute = moment.mutes?.some(item => item.string === string);
                            const sustain = sustainedAt(moment, string);
                            const tiedNote = sustain && notesById.get(sustain.noteId);
                            const techniques = note ? techniquePresentation(note, notesById) : [];
                            const duration = note?.duration ?? sustain?.duration ?? moment.rest?.duration;
                            const detail = [durationDetail(duration), ...techniques.map(technique => technique.detail)].filter(Boolean).join('; ');
                            const isActive = current !== null && cellKey(current) === key;
                            const isEditing = draft !== null && cellKey(draft.cell) === key;
                            const barEnd = slots[slotIndex + 1]?.measure !== measure;
                            const extendBar = barEnd && !isEmptyTabMoment(preview?.id === moment.id ? preview : moment);
                            const valueLabel = note ? `fret ${note.fret}` : mute ? 'muted x' : tiedNote ? `tied fret ${tiedNote.fret}` : moment.rest ? 'rest' : 'empty';
                            const relationship = note && layer?.notes.get(note.id);
                            const evidencePitch = note && (annotationNotes?.has(note.id) || (chordEditor?.choices && chordEditor.moment === moment))
                                ? analyzedPitches?.get(note.id) : undefined;
                            const degree = relationship?.degree ? formatAccidentals(relationship.degree) : null;
                            const carryIn = relationship?.writtenRelation === 'carry-in';
                            const writtenLabel = carryIn ? 'started before this chord'
                                : relationship?.writtenRelation === 'starts-within' ? 'starts within this chord' : null;
                            const roleLabel = relationship && `${relationship.name}, ${degree ? `${relationship.chordName} degree ${degree}` : `outside ${relationship.chordName} formula`}`;
                            const movement = !annotationSteps && note ? layer?.motions.get(note.id) : undefined;
                            const label = [`String ${string + 1}, onset ${index + 1}, ${valueLabel}`, evidencePitch, detail, roleLabel, writtenLabel,
                                movement && describeMovement(movement.semitones)].filter(Boolean).join('; ');
                            return <div role="gridcell" aria-colindex={slotIndex + 2} aria-selected={isActive} className={styles.cell} key={key}
                                data-bar-end={barEnd || undefined}
                                data-active={isActive} data-selected={index >= lower && index <= upper} data-bar-start={startsBar}
                                data-melody-picked={isMelodyNote || undefined} data-harmony-role={!!relationship || undefined}
                                data-evidence={Boolean(note && (currentEvidence?.target.noteIds.has(note.id) || annotationNotes?.has(note.id) || comparedNotes?.has(note.id))) || !!evidencePitch || undefined}>
                                <button ref={element => { if (element) buttons.current.set(key, element); else buttons.current.delete(key); }} type="button"
                                    className={styles.cellButton}
                                    aria-describedby={note && annotationNotes?.has(note.id) ? `${errorId}-annotation-detail` : undefined}
                                    tabIndex={(choosingMelody ? melodyChoice === melodyCursor : isActive && !isEditing && !columnMode) ? 0 : -1}
                                    disabled={!!choosingMelody && !melodyChoice} aria-pressed={melodyChoice ? isMelodyNote : undefined}
                                    aria-label={label} title={detail || undefined}
                                    aria-hidden={isEditing || undefined} data-editing={isEditing}
                                    onClick={event => {
                                        if (choosingMelody) {
                                            if (melodyChoice) toggleMelodyCell(melodyChoice);
                                            return;
                                        }
                                        if (!commit()) { input.current?.focus(); return; }
                                        choose(cell, event.shiftKey || extend);
                                        begin(cell, textAt(cell), 'all');
                                    }} onKeyDown={event => {
                                        if (melodyChoice) onMelodyCellKey(event, melodyChoice);
                                        else if (!choosingMelody) onCellKey(event, cell);
                                    }}
                                    onPaste={event => {
                                        event.preventDefault();
                                        if (!choosingMelody) begin(cell, event.clipboardData.getData('text/plain'), 'all');
                                    }}>
                                    {note ? <span className={styles.fret} data-focused={note.id === focusedNoteId}>{note.fret}
                                        {techniques.length > 0 && <sup className={styles.technique} aria-hidden="true">{techniques.map(technique => technique.mark).join('')}</sup>}</span>
                                        : mute ? <span className={styles.fret}>x</span>
                                            : tiedNote ? <span className={`${styles.fret} ${styles.sustain}`} aria-hidden="true">⌒{tiedNote.fret}</span>
                                                : moment.rest && string === 0 ? <span className={`${styles.fret} ${styles.rest}`} aria-hidden="true">R</span>
                                                    : <span className={styles.empty} aria-hidden="true">·</span>}
                                    {evidencePitch ? <span aria-hidden="true" className={styles.pitch}>{evidencePitch}</span>
                                        : relationship && <span aria-hidden="true" className={styles.chordDegree}>{carryIn && '↳'}{degree ?? '○'}</span>}
                                </button>
                                {barEnd && onEdit && onInsertMoment && !choosingMelody && remaining > 0 &&
                                    <button type="button" className={styles.barTail} tabIndex={-1}
                                        aria-label={`${extendBar ? 'Add next note' : 'Enter fret'} on string ${string + 1} in bar ${measure}`}
                                        onPointerDown={event => event.preventDefault()}
                                        onClick={() => {
                                            if (extendBar) insertAt(cell);
                                            else if (commit()) {
                                                choose(cell, false);
                                                begin(cell, '', 'end');
                                            }
                                        }} />}
                                {isEditing && <input ref={input} type="text" inputMode="numeric" autoComplete="off" spellCheck={false}
                                    className={styles.editor} value={draft.text} data-empty={draft.text === ''} aria-label={`Fret for string ${string + 1}, onset ${index + 1}`}
                                    aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
                                    onChange={event => { setDraft({ ...draft, text: event.target.value }); setError(null); }}
                                    onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
                                    onKeyDown={event => onInputKey(event, cell)}
                                    onBlur={event => {
                                        if (event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-timing-controls]') && timingBlocked()) return;
                                        if (!composing.current && !commit()) input.current?.focus({ preventScroll: true });
                                    }} />}
                            </div>;
                                })}
                            </div>)}
                        </div>
                        </div>
                        {visibleSteps.length > 0 && <div className={styles.melodicSteps} role="group" aria-label="Melodic intervals in semitones">
                            <small className={styles.insertionLabel} aria-hidden="true">Half steps</small>
                            {visibleSteps.map(({ index, column, step }) => {
                                return <span key={index} style={{ gridColumn: column + 2 }} role="img"
                                    aria-label={`Position ${index + 1}, ${describeMovement(step)}`}>
                                    {step > 0 ? '↑' : step < 0 ? '↓' : annotationSteps ? '=' : ''}{Math.abs(step)}
                                </span>;
                            })}
                        </div>}
                        {onInsertMoment && <div className={styles.insertions} role="group" aria-label="Insert positions">
                            <span aria-hidden="true" />
                            {slots.map(({ moment, index }, slotIndex) => <div key={moment?.id ?? `empty-insert-${slotIndex}`}
                                className={styles.insertionSlot} data-current={moment?.id === current?.momentId}>
                                {moment && <button type="button" tabIndex={insertionStop === moment.id ? 0 : -1} className={styles.insertPosition}
                                    ref={element => { if (element) insertionButtons.current.set(moment.id, element); else insertionButtons.current.delete(moment.id); }}
                                    aria-label={`Insert position after onset ${index + 1}`} title={`Insert position in bar ${moment.measure}`}
                                    aria-describedby={`${errorId}-insert-bar-${moment.measure}`}
                                    disabled={!!choosingMelody || document.moments.length >= 1024}
                                    onFocus={() => setInsertionCursor(moment.id)} onKeyDown={event => onInsertionKey(event, moment.id)}
                                    onClick={() => insertAt({ momentId: moment.id, string: current?.string ?? 0 })}><span aria-hidden="true">+</span></button>}
                            </div>)}
                            {system.map(measure => <span key={measure.number} hidden id={`${errorId}-insert-bar-${measure.number}`}>Adds an empty position in bar {measure.number}.</span>)}
                        </div>}
                        {annotationRows('below')}
                    </div>
                </div>
                {onEdit && meterBar !== null && system.some(measure => measure.number === meterBar) &&
                    <div ref={meterEditor}><TabMeasureEditor document={document} measure={meterBar} dispatch={onEdit} /></div>}
                {onEdit && current && positionPopup === cellKey(current) && system.some(measure => measure.moments.some(item => item.moment.id === current.momentId)) &&
                    <div ref={positionEditor} id={`${errorId}-position-editor`} data-position-editor="true" className={styles.positionPopup} tabIndex={-1}
                        onBlur={event => {
                            if (event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-timing-controls]')) return;
                            // Tab may pass through other controls before reaching Check timing.
                            // Keep unapplied text mounted until explicit cancel/apply or score selection.
                            if (notationDraft.current.dirty || notationDraft.current.composing) return;
                            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPositionPopup(null);
                        }}
                        onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing && !notationDraft.current.composing) { event.preventDefault(); closePositionEditor(); } }}>
                        <TabNotationEditor document={document} cell={current} range={selectedRange} dispatch={action => {
                            // Setting or clearing a start remounts the fraction fields. Keep Escape in the editor.
                            if (action.type === 'set-beat-offset') positionEditor.current?.focus({ preventScroll: true });
                            onEdit(action);
                        }} onClose={closePositionEditor} onDraftStateChange={reportNotationDraft} />
                    </div>}
                {onEdit && systemIndex === systems.length - 1 && <button type="button" className={styles.addBar}
                    disabled={!!choosingMelody || document.moments.length >= 1024 || document.measureCount >= 1024}
                    onClick={() => { if (commit()) { setColumnMode(false); pendingBar.current = document; onEdit({ type: 'add-measures', count: 1 }); } }}>+ Add bar</button>}
                {selectedAnnotation && <div className={styles.annotationDetail} role="note" aria-label="Annotation detail"
                    ref={annotationDetail} tabIndex={-1} {...readControls('annotation')}
                    onKeyDown={event => {
                        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            setOpenAnnotation(null);
                            focusEvidenceElement(currentAnnotation?.origin);
                        }
                    }}>
                    <div><strong>{selectedAnnotation.label}</strong> · {annotationLocation(document, selectedAnnotation)}
                        <p id={`${errorId}-annotation-detail`}>{selectedAnnotation.detail}</p></div>
                    <button type="button" onClick={() => {
                        setOpenAnnotation(null);
                        focusEvidenceElement(currentAnnotation?.origin);
                    }} aria-label="Close annotation detail">×</button>
                </div>}
            </section>;
        });
    const layout = (chordTrigger?: React.ReactNode, chordBody?: React.ReactNode, selectionActions?: React.ReactNode,
        suppliedLayer: ScoreHarmonyLayer | null = null, layerControl?: React.ReactNode, panelDraftOpen = false) => {
        const layer = choosingMelody || tool === 'timing' ? null : suppliedLayer;
        const canAnalyze = Boolean((patternActions || chordTrigger) && (notesById.size || suppliedRows.length));
        const canInspect = canAnalyze || notesById.size > 0 || Boolean(document.meter)
            || document.moments.some(moment => moment.beatOffset || moment.rest || moment.mutes?.length || moment.sustains?.length);
        const analysisExpanded = canAnalyze && !!tool;
        const timingExpanded = tool === 'timing';
        const closeTool = (name: 'analysis' | 'timing') => {
            if (!guardTiming()) return false;
            if (name === 'analysis' && dismissProgression.current?.() === false) {
                setTimingNotice('Finish or cancel this input first.');
                return false;
            }
            setDisclosure(name === 'timing' && canAnalyze ? { scoreId: harmony?.scoreId, tool: 'analysis' } : null);
            clearTimeReadings();
            if (evidence?.from === 'written' || name === 'analysis') setEvidence(null);
            return true;
        };
        const rangeEndpoint = current?.momentId === document.moments[lower]?.id ? lower : upper;
        const rangeMeasure = document.moments[rangeEndpoint]?.measure;
        const tools = <React.Fragment key="tools">
            {canInspect && <div className={timingStyles.readingTools} role="group" aria-label="TAB analysis tools" inert={!!choosingMelody}
                onKeyDown={event => {
                    if (event.key !== 'Escape' || event.nativeEvent.isComposing || !tool || panelDraftOpen) return;
                    event.preventDefault(); event.stopPropagation();
                    if (closeTool(tool)) focusEvidenceElement(tool === 'timing' ? timingButton.current : analyzeButton.current);
                }}>
                {canAnalyze && <button type="button" ref={analyzeButton}
                    className={timingStyles.disclosure} aria-expanded={analysisExpanded} disabled={panelDraftOpen}
                    onPointerDown={event => { if (draftRef.current) event.preventDefault(); }}
                    onClick={() => {
                        if (!commit() || !guardTiming()) return;
                        if (analysisExpanded) closeTool('analysis');
                        else setDisclosure({ scoreId: harmony?.scoreId, tool: 'analysis' });
                    }}>More tools</button>}
                {analysisExpanded && <>
                    {chordTrigger && <div ref={harmonyControls} {...readControls('harmony')}>{chordTrigger}</div>}
                </>}
                {(!canAnalyze || analysisExpanded) && <span {...readControls('written')}><button type="button" ref={timingButton}
                    className={timingStyles.disclosure} aria-expanded={timingExpanded} disabled={panelDraftOpen}
                    onClick={() => {
                        if (timingExpanded) closeTool('timing');
                        else if (dismissProgression.current?.() === false) setTimingNotice('Finish or cancel this input first.');
                        else {
                            setEvidence(null);
                            setDisclosure({ scoreId: harmony?.scoreId, tool: 'timing' });
                        }
                    }}>Timing</button></span>}
                {timingExpanded && timingTools}
            </div>}
            {choosingMelody && <div className={timingStyles.melodyTools} role="group" aria-label="Melody selection">
                <span>One note per position</span>
                <span role="status">{choosingMelody.picked.size} selected</span>
                {choosingMelody.singleNotes.length > 0 && <button type="button" className={timingStyles.action}
                    disabled={choosingMelody.singleNotes.every(cell => choosingMelody.picked.has(cell.momentId))}
                    onClick={() => setMelodyPicker(picker => {
                        if (!picker) return picker;
                        const picked = new Map(picker.picked);
                        for (const cell of picker.singleNotes) picked.set(cell.momentId, cell.noteId);
                        return { ...picker, picked };
                    })}>Select single notes</button>}
                <button type="button" className={timingStyles.action} aria-label="Cancel melody selection" onClick={cancelMelody}>Cancel</button>
                <button type="button" className={timingStyles.action} disabled={!choosingMelody.picked.size} onClick={submitMelody}>Read melody</button>
            </div>}
            {(timingNotice || evidenceNotice || timingStale || writtenStale) && <div className={timingStyles.notices}>
                {timingNotice && <p role="status">{timingNotice}</p>}
                {evidenceNotice && <p role="status">{evidenceNotice}</p>}
                {timingStale && <p role="status">Score changed · Check again</p>}
                {writtenStale && <p role="status">{writtenStale === 'score' ? 'Score changed · View again' : 'Bar changed · View again'}</p>}
            </div>}
        </React.Fragment>;
        return <>
            {patternActions && !choosingMelody && <div className={styles.analysisBar} data-timing-controls
                onPointerDownCapture={event => {
                    if (draftRef.current || notationDraft.current.dirty || notationDraft.current.composing) event.preventDefault();
                }}>
                <div className={workspaceStyles.analysisActions}>
                    <button className={workspaceStyles.primary} type="button" disabled={!patternActions.enabled || panelDraftOpen}
                        onClick={() => {
                            if (!commit() || !canOpenScoreReading()) return;
                            setPositionPopup(null);
                            setOpenAnnotation(null);
                            patternActions.onAnalyze();
                        }}>
                        {patternActions.stale ? 'Reanalyze TAB' : 'Analyze TAB'}
                    </button>
                    {patternActions.controls}
                </div>
                {patternActions.status}
                {annotations.length > 0 && <div className={styles.summary} {...readControls('annotation')}>
                    <ScoreResults document={document} annotations={annotations} selected={currentAnnotation?.annotation} onReveal={revealResult} />
                </div>}
            </div>}
            {layerControl && !choosingMelody && !timingExpanded && <div className={styles.layerTools} role="group" aria-label="Score harmony layer" {...readControls('harmony')}>
                {layerControl}
                {layer && <span>{layer.accessibleLabel
                    ? <><span aria-hidden="true">{layer.label}</span><span className="sr-only">{layer.accessibleLabel}</span></>
                    : layer.label}</span>}
                {layer && Array.from(layer.notes.values()).some(note => note.writtenRelation === 'carry-in') &&
                    <span><span className={styles.carrySign} aria-hidden="true">↳</span> Started before this chord</span>}
                {layer && Array.from(layer.notes.values()).some(note => note.degree === null) &&
                    <span><span aria-hidden="true">○ </span>Outside formula</span>}
            </div>}
            {onEdit && current && preview && !choosingMelody && <div className={editStyles.dock}>
                <ScoreEditTools
                    moment={preview} string={current.string} count={upper - lower + 1}
                    continuous={continuous} toggleContinuous={() => setContinuous(value => !value)}
                    onInsert={onInsertMoment && remaining > 0 ? () => insertAt(current) : undefined}
                    canPaste={canPaste} canDuplicate={canDuplicate} onCommand={runCommand}
                    chord={activeChord} frame={readingReferences?.frame ?? null} allowChords={!!harmony && !panelDraftOpen}
                    editorId={`${errorId}-position-editor`} editing={positionPopup === cellKey(current)}
                    trigger={positionTrigger} message={feedback}
                    onPointerDown={event => {
                        if (draftRef.current || notationDraft.current.dirty || notationDraft.current.composing) event.preventDefault();
                    }}
                    onNotation={() => {
                        if (commit()) setPositionPopup(previous => previous === cellKey(current) ? null : cellKey(current));
                        else input.current?.focus();
                    }} />
                <ScoreRhythm event={timedEvent} range={selectedRange}
                    entryDuration={entryDuration} onChoose={chooseDuration} />
            </div>}
            <ScoreSystems renderSystems={renderSystems} layer={layer} tools={tools} scoreFirst={scoreFirst} panelDraftOpen={panelDraftOpen}
                rangeSystem={systems.findIndex(({ measures }) => measures.some(measure => measure.number === rangeMeasure))}
                rangeTools={selectionActions && <div key="selection" className={timingStyles.selectionTools} hidden={!!choosingMelody}
                    {...readControls('harmony')}>{selectionActions}</div>} />
            {scoreFooter}
            <div inert={!!choosingMelody}>
                {chordBody && <div ref={harmonyDetails} {...readControls('harmony')}>{chordBody}</div>}
                {canInspect && timingExpanded && timeReadings}
            </div>
        </>;
    };
    return <div ref={scoreRef} className={styles.score} role="region" aria-label="Tab score — onsets in order" data-melody-mode={!!choosingMelody || undefined}
        onKeyDownCapture={event => {
            if (onEdit && !choosingMelody && !event.nativeEvent.isComposing && !composing.current
                && !event.ctrlKey && !event.metaKey && !event.altKey && event.target instanceof Element
                && event.target.closest('[role="gridcell"] button, [role="gridcell"] input, [data-column-header]')) {
                const duration = durationShortcut(event.key);
                if (duration !== undefined) {
                    event.preventDefault();
                    event.stopPropagation();
                    chooseDuration(duration ?? undefined);
                    return;
                }
            }
            if (event.nativeEvent.isComposing || draftRef.current || timingBlocked()) return;
            if (onEdit && !choosingMelody && (event.ctrlKey || event.metaKey) && !event.altKey
                && event.target instanceof Element && event.target.closest('[role="gridcell"] button, [data-column-header]')) {
                const key = event.key.toLowerCase();
                if (key === 'd' || key === 'c' || (key === 'v' && clipboard.length)) {
                    event.preventDefault();
                    event.stopPropagation();
                    runCommand(key === 'd' ? 'duplicate' : key === 'c' ? 'copy' : 'paste');
                    return;
                }
            }
            if (event.key !== 'Escape') return;
            if (choosingMelody) {
                event.preventDefault(); event.stopPropagation(); cancelMelody();
                return;
            }
            // Editors and contextual controls retain their own Escape behavior.
            if (!(event.target instanceof Element) || !event.target.closest('[role="gridcell"] button, [data-column-header], [data-position-trigger]')) return;
            if (currentAnnotation) {
                event.preventDefault(); event.stopPropagation();
                focusEvidenceElement(currentAnnotation.origin);
                setOpenAnnotation(null);
                return;
            }
            if (currentEvidence) {
                event.preventDefault(); event.stopPropagation();
                const origin = currentEvidence.origin;
                focusEvidenceElement(origin.isConnected ? origin : currentEvidence.from === 'written'
                    ? writtenButton.current ?? timingButton.current ?? analyzeButton.current : harmonyControls.current?.querySelector('button') ?? analyzeButton.current);
                setEvidence(null);
                return;
            }
            const destination = timingReturn.current;
            if (destination?.document !== document || !destination.origin.isConnected) return;
            event.preventDefault(); event.stopPropagation();
            focusEvidenceElement(destination.origin);
            timingReturn.current = null;
        }}>
        {harmony && onEdit
            ? <SuppliedHarmonyPanel key={harmony.scoreId} document={document} selection={selection} harmony={harmony} onEdit={onEdit}
                initialReading={harmony.reading} onReadingChange={onReadingChange}
                rows={suppliedRows} references={readingReferences} requestedChord={currentChordRequest} renderLayout={layout}
                dismissRef={dismissProgression} onOpen={openHarmonyView} onReturnToScore={() => focusEvidenceElement(analyzeButton.current ?? (current && buttons.current.get(cellKey(current))))}
                onChooseMelody={chooseMelodyOnScore}
                onSetKeyReference={frame => onEdit({ type: 'set-frame', frame })}
                onRevealEvidence={(target, origin) => revealEvidence('harmony', target, origin)} />
            : layout()}
        {chordEditor && harmony && onEdit && <ScoreChordEditor moment={chordEditor.moment} position={chordEditor.position}
            range={chordEditor.existing?.placement?.kind === 'positions' && chordEditor.existing.placement.first !== chordEditor.existing.placement.last
                ? `Positions ${chordEditor.existing.placement.first + 1}–${chordEditor.existing.placement.last + 1}` : undefined}
            choices={chordEditor.choices} existing={chordEditor.existing?.entry.chord} origin={chordEditor.origin} frame={readingReferences?.frame ?? null}
            stale={chordEditor.document !== document || chordEditor.entries !== harmony.suppliedHarmony}
            onHighlight={setComparedNotes} onClose={closeChordEditor}
            onRead={chordEditor.existing ? () => {
                openHarmonyView();
                setChordRequest({ document, rows: suppliedRows, id: chordEditor.existing!.entry.id,
                    request: ++chordRequestSerial.current, origin: chordEditor.origin });
                setChordEditor(null);
            } : undefined}
            onSave={chord => {
                if (chordEditor.document !== document || chordEditor.entries !== harmony.suppliedHarmony) return 'Score changed. Reopen this position.';
                const existing = chordEditor.existing?.entry;
                const binding = existing?.binding ?? { kind: 'positions', firstId: chordEditor.moment.id, lastId: chordEditor.moment.id };
                const result = prepareSuppliedChord(document, harmony.scoreId, harmony.originsRevision, harmony.suppliedHarmony,
                    { id: existing?.id ?? '', scoreId: harmony.scoreId, chord, binding });
                if ('error' in result) return result.error === 'overlap' ? 'A chord already covers this position.' : 'Check this chord and position.';
                closeChordEditor(true);
                onEdit({ type: 'save-supplied-chord', entry: result.entry, document });
                return null;
            }} />}
        {error && draft && <div className={editStyles.inputError} ref={inputError} role="alert">
            <span id={errorId}>{error}</span>
            <button type="button" onPointerDown={event => event.preventDefault()} onClick={() => cancel(draft.cell)}>Cancel</button>
        </div>}
    </div>;
}
