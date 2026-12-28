import type { LibraryEntry } from './library';
import type { ProjectReading, TabProject } from './project';
import {
    TAB_TUNINGS,
    type TabAnalysisContext, type TabDiagnostic, type TabDocument, type TabMoment, type TabParseResult, type TabSelection, type TabFraction, type TabMeter,
} from '@/domain/tab/types';
import { normalizeTabFraction, setTabBeatOffset, setTabDuration, setTabMeter, setTabMute, setTabRangeDuration, setTabRest, setTabSustain } from '@/domain/tab/input-capabilities';
import { appendTabMeasures, createEmptyTabDocument, deleteTabMoment, deleteTabMoments, insertTabMoment, joinTabMeasure, pasteTabMoments, retuneTabDocument, setTabFret, splitTabMeasure } from '@/domain/tab/editing';
import { analyzeTabSelection, type TabSelectionAnalysis } from '@/domain/tab/analysis';
import { prepareSuppliedChord, type SuppliedTabChord } from '@/domain/tab/supplied-harmony';

export interface TabAnalysisSnapshot {
    document: TabDocument;
    context: TabAnalysisContext;
    selection: TabSelection;
    scope: 'all' | 'selection';
    result: TabSelectionAnalysis;
}

export interface TabActiveCell { momentId: string; string: number }
export interface TabEditSnapshot {
    document: TabDocument | null;
    scoreId: number;
    originsRevision: number;
    suppliedHarmony: readonly SuppliedTabChord[];
    documentName: string;
    tuningId: string;
    capo: number;
    selection: TabSelection | null;
    activeCell: TabActiveCell | null;
    analyzedSource: string | null;
}
type TabSourceDraft = { source: string; sourceName: string };
type ExampleDraftChange = { before: TabSourceDraft; after: TabSourceDraft };
type TabHistoryEntry = TabEditSnapshot & { draftChange?: ExampleDraftChange };

export interface TabAnalysisState extends TabEditSnapshot {
    /** Session-only input preference, independent of score history and project files. */
    entryDuration?: TabFraction;
    libraryEntry: LibraryEntry | null;
    projectFileName: string;
    source: string;
    sourceName: string;
    reading: ProjectReading;
    diagnostics: TabDiagnostic[];
    context: TabAnalysisContext;
    editorOpen: boolean;
    nextId: number;
    past: TabHistoryEntry[];
    future: TabHistoryEntry[];
    analysis: TabAnalysisSnapshot | null;
    analysisStatus: 'idle' | 'fresh' | 'stale';
}

export type TabAnalysisAction =
    | { type: 'open-project'; project: TabProject; entry?: LibraryEntry | null; fileName?: string }
    | { type: 'library-saved'; scoreId: number; previous: LibraryEntry | null; entry: LibraryEntry }
    | { type: 'library-renamed'; previous: LibraryEntry; entry: LibraryEntry }
    | { type: 'library-deleted'; id: string }
    | { type: 'set-project-reading'; document: TabDocument; reading: ProjectReading }
    | { type: 'edit-source'; source: string }
    | { type: 'set-source'; source: string; name: string }
    | { type: 'set-tuning'; id: string }
    | { type: 'set-capo'; capo: number }
    | { type: 'parsed'; result: TabParseResult }
    | { type: 'load-example'; result: TabParseResult; name: string }
    | { type: 'select'; selection: TabSelection | null }
    | { type: 'set-active-cell'; cell: TabActiveCell }
    | { type: 'set-fret'; momentId: string; string: number; fret: number | null }
    | { type: 'set-meter'; meter: TabMeter | undefined }
    | { type: 'set-beat-offset'; momentId: string; offset: TabFraction | undefined }
    | { type: 'set-duration'; momentId: string; string: number; duration: TabFraction | undefined }
    | { type: 'choose-duration'; duration?: TabFraction; input?: TabActiveCell & { fret: number } }
    | { type: 'set-rest'; momentId: string; enabled: boolean }
    | { type: 'set-mute' | 'set-sustain'; momentId: string; string: number; enabled: boolean }
    | { type: 'insert-moment'; afterId: string; input?: { string: number; fret: number | 'x' | null } }
    | { type: 'duplicate-moments'; selection: TabSelection }
    | { type: 'paste-moments'; afterId: string; moments: readonly TabMoment[] }
    | { type: 'delete-moment'; momentId: string }
    | { type: 'delete-moments'; momentIds: string[] }
    | { type: 'add-measures'; count: number }
    | { type: 'split-measure'; afterId: string }
    | { type: 'join-measure'; afterId: string }
    | { type: 'save-supplied-chord'; entry: SuppliedTabChord; document: TabDocument }
    | { type: 'remove-supplied-chord'; id: string; scoreId: number }
    | { type: 'analyze'; scope?: 'all' | 'selection' }
    | { type: 'undo' | 'redo' }
    | { type: 'set-scale'; scale: TabAnalysisContext['scale'] }
    | { type: 'set-chord'; chord: TabAnalysisContext['chord'] }
    | { type: 'set-frame'; frame: TabAnalysisContext['frame'] }
    | { type: 'set-editor-open'; open: boolean }
    | { type: 'reset' };

export function createTabAnalysisState(scoreId = 0): TabAnalysisState {
    const document = createEmptyTabDocument();
    return {
        libraryEntry: null, projectFileName: '',
        source: '', sourceName: '', reading: { mode: 'positions', ids: [] }, documentName: '', tuningId: 'standard', capo: 0,
        document, diagnostics: [], selection: { start: 0, end: 0 },
        scoreId, originsRevision: scoreId, suppliedHarmony: [],
        activeCell: { momentId: document.moments[0].id, string: 0 },
        context: { scale: null, chord: null, frame: null },
        analyzedSource: null, editorOpen: false, nextId: Math.max(scoreId + 1, document.moments.length),
        past: [], future: [], analysis: null, analysisStatus: 'idle',
    };
}

function snapshot(state: TabAnalysisState, draftChange?: ExampleDraftChange): TabHistoryEntry {
    const { document, documentName, tuningId, capo, selection, activeCell, analyzedSource } = state;
    const { scoreId, originsRevision, suppliedHarmony } = state;
    return { document, documentName, tuningId, capo, selection, activeCell, analyzedSource, scoreId, originsRevision, suppliedHarmony, ...(draftChange && { draftChange }) };
}

function commit(state: TabAnalysisState, patch: Partial<TabAnalysisState>, draftChange?: ExampleDraftChange): TabAnalysisState {
    return {
        ...state, ...patch, reading: { ...state.reading, ids: [] }, diagnostics: [], context: { ...state.context, chord: null },
        past: [...state.past, snapshot(state, draftChange)].slice(-100), future: [],
        analysisStatus: state.analysis ? 'stale' : 'idle',
    };
}

function commitHarmony(state: TabAnalysisState, suppliedHarmony: readonly SuppliedTabChord[], nextId = state.nextId): TabAnalysisState {
    return { ...state, suppliedHarmony, nextId, past: [...state.past, snapshot(state)].slice(-100), future: [] };
}

/** Keep surviving selected events; deleting an endpoint must not select a previously unselected neighbor. */
function mapSelection(state: TabAnalysisState, document: TabDocument): TabSelection | null {
    if (!state.selection || !state.document) return null;
    const selectedIds = new Set(state.document.moments.slice(state.selection.start, state.selection.end + 1).map(moment => moment.id));
    const retained = document.moments.filter(moment => selectedIds.has(moment.id)).map(moment => moment.index);
    if (retained.length) return { start: Math.min(...retained), end: Math.max(...retained) };
    const nearest = Math.min(state.selection.start, document.moments.length - 1);
    return { start: nearest, end: nearest };
}

function mapCell(state: TabAnalysisState, document: TabDocument): TabActiveCell {
    const current = state.activeCell;
    if (current && document.moments.some(moment => moment.id === current.momentId)) return current;
    const oldIndex = state.document?.moments.findIndex(moment => moment.id === current?.momentId) ?? 0;
    const index = Math.max(0, Math.min(oldIndex, document.moments.length - 1));
    return { momentId: document.moments[index].id, string: current?.string ?? 0 };
}

/** Imported empty measures are editable order positions, never invented rests. */
function normalizeImportedMeasures(document: TabDocument, nextId: number): { document: TabDocument; nextId: number } | null {
    if (!Number.isInteger(document.measureCount) || document.measureCount < 1 || document.measureCount > 1_024
        || document.moments.some(moment => !Number.isInteger(moment.measure) || moment.measure < 1 || moment.measure > document.measureCount)) return null;
    const grouped = new Map<number, TabDocument['moments']>();
    for (const moment of document.moments) {
        const entries = grouped.get(moment.measure) ?? [];
        entries.push(moment);
        grouped.set(moment.measure, entries);
    }
    const missing = document.measureCount - grouped.size;
    if (document.moments.length + missing > 1_024) return null;
    if (!missing) return { document, nextId };
    const ids = new Set(document.moments.map(moment => moment.id));
    const moments: TabDocument['moments'] = [];
    for (let measure = 1; measure <= document.measureCount; measure++) {
        const entries = grouped.get(measure);
        if (entries) moments.push(...entries);
        else {
            let id: string;
            do { id = `edit-moment-${nextId++}`; } while (ids.has(id));
            ids.add(id);
            moments.push({ id, index: moments.length, measure, column: 1, notes: [] });
        }
    }
    return { document: { ...document, moments: moments.map((moment, index) => moment.index === index ? moment : { ...moment, index }) }, nextId };
}

export function reduceTabAnalysis(state: TabAnalysisState, action: TabAnalysisAction): TabAnalysisState {
    switch (action.type) {
        case 'open-project': {
            const p = action.project;
            const scoreId = Math.max(state.nextId, p.nextId);
            const activeCell = p.activeCell ?? { momentId: p.document.moments[p.selection?.start ?? 0].id, string: 0 };
            const cursor = p.document.moments.findIndex(moment => moment.id === activeCell.momentId);
            const selection = p.selection ?? { start: cursor, end: cursor };
            return { ...createTabAnalysisState(scoreId), ...p, libraryEntry: action.entry ?? null, projectFileName: action.fileName ?? '',
                scoreId, activeCell, selection, capo: p.document.capo,
                suppliedHarmony: p.suppliedHarmony.map(entry => ({ ...entry, scoreId })), nextId: scoreId + 1 };
        }
        case 'library-saved':
        case 'library-renamed':
            if (action.type === 'library-saved' && state.scoreId !== action.scoreId) return state;
            if (state.libraryEntry?.id !== action.previous?.id || state.libraryEntry?.revision !== action.previous?.revision) return state;
            return { ...state, libraryEntry: action.entry };
        case 'library-deleted':
            return state.libraryEntry?.id === action.id ? { ...state, libraryEntry: null, projectFileName: state.libraryEntry.name } : state;
        case 'set-project-reading':
            if (state.document !== action.document || (action.reading.mode === state.reading.mode
                && (action.reading.ids === state.reading.ids || (!action.reading.ids.length && !state.reading.ids.length)))) return state;
            return { ...state, reading: action.reading };
        case 'edit-source':
            return action.source === state.source ? state : { ...state, source: action.source, diagnostics: [], editorOpen: true };
        case 'set-source':
            return { ...state, source: action.source, sourceName: action.name, diagnostics: [], editorOpen: true };
        case 'set-tuning': {
            const tuning = TAB_TUNINGS.find(item => item.id === action.id);
            if (!tuning || action.id === state.tuningId || !state.document) return state;
            const document = retuneTabDocument(state.document, tuning.midi, state.capo);
            return document === state.document ? state : commit(state, { document, tuningId: action.id, analyzedSource: null });
        }
        case 'set-capo': {
            if (!state.document || action.capo === state.capo) return state;
            const document = retuneTabDocument(state.document, state.document.tuningMidi, action.capo);
            return document === state.document ? state : commit(state, { document, capo: action.capo, analyzedSource: null });
        }
        case 'parsed':
        case 'load-example': {
            if (!action.result.ok) return { ...state, diagnostics: action.result.diagnostics, editorOpen: true };
            const { document: imported, diagnostics, chords = [] } = action.result;
            const tuning = TAB_TUNINGS.find(candidate => candidate.id === state.tuningId)!;
            if ((action.type === 'parsed' && imported.source !== state.source) || imported.capo !== state.capo
                || imported.tuningMidi.length !== tuning.midi.length
                || imported.tuningMidi.some((pitch, index) => pitch !== tuning.midi[index])
                || imported.moments.length === 0 || imported.moments.length > 1_024) return state;
            const normalized = normalizeImportedMeasures(imported, state.nextId);
            if (!normalized) return state;
            const { document, nextId } = normalized;
            const first = document.moments[0];
            const suppliedHarmony: SuppliedTabChord[] = chords.map(({ chord, momentId }, index) => ({
                id: `supplied-chord-${nextId + 1 + index}`, scoreId: nextId, chord,
                binding: { kind: 'positions', firstId: momentId, lastId: momentId },
            }));
            const draft = { source: imported.source, sourceName: action.type === 'load-example' ? action.name : state.sourceName };
            const change = action.type === 'load-example' ? { before: { source: state.source, sourceName: state.sourceName }, after: draft } : undefined;
            return {
                ...commit(state, { document, documentName: draft.sourceName, ...draft, libraryEntry: null, projectFileName: '',
                    scoreId: nextId, originsRevision: nextId, suppliedHarmony, entryDuration: undefined,
                    selection: { start: 0, end: 0 }, activeCell: { momentId: first.id, string: 0 },
                    analyzedSource: imported.source, editorOpen: false, nextId: nextId + 1 + suppliedHarmony.length }, change), diagnostics,
            };
        }
        case 'set-fret': {
            if (!state.document) return state;
            const document = setTabFret(state.document, action.momentId, action.string, action.fret, `edit-note-${state.nextId}`, state.entryDuration);
            return document === state.document ? state : commit(state, { document, analyzedSource: null, nextId: state.nextId + 1 });
        }
        case 'choose-duration': {
            const { document, selection } = state;
            const entryDuration = action.duration && normalizeTabFraction(action.duration);
            if (!document || entryDuration === null) return state;
            let score = document;
            let nextId = state.nextId;
            if (action.input) {
                const { momentId, string, fret } = action.input;
                if (!Number.isInteger(fret) || fret < 0 || fret > 36) return state;
                score = setTabFret(document, momentId, string, fret, `edit-note-${nextId}`, entryDuration);
                if (score !== document) nextId++;
                else if (!document.moments.find(m => m.id === momentId)?.notes.some(n => n.string === string && n.fret === fret)) return state;
            }
            const cell = action.input ?? state.activeCell;
            const edited = selection && selection.start !== selection.end
                ? setTabRangeDuration(score, selection, entryDuration)
                : cell ? setTabDuration(score, cell.momentId, cell.string, entryDuration) : score;
            if (edited !== document) return commit(state, { document: edited, analyzedSource: null, entryDuration, nextId });
            if (entryDuration?.numerator === state.entryDuration?.numerator && entryDuration?.denominator === state.entryDuration?.denominator) return state;
            return { ...state, entryDuration };
        }
        case 'set-meter':
        case 'set-beat-offset':
        case 'set-duration':
        case 'set-rest':
        case 'set-mute':
        case 'set-sustain': {
            if (!state.document) return state;
            const document = action.type === 'set-meter' ? setTabMeter(state.document, action.meter)
                : action.type === 'set-beat-offset' ? setTabBeatOffset(state.document, action.momentId, action.offset)
                    : action.type === 'set-duration' ? setTabDuration(state.document, action.momentId, action.string, action.duration)
                        : action.type === 'set-rest' ? setTabRest(state.document, action.momentId, action.enabled)
                            : action.type === 'set-mute' ? setTabMute(state.document, action.momentId, action.string, action.enabled)
                                : setTabSustain(state.document, action.momentId, action.string, action.enabled);
            if (document === state.document) return state;
            return commit(state, { document, analyzedSource: null, ...(action.type === 'set-meter'
                ? { originsRevision: state.nextId, nextId: state.nextId + 1 } : {}) });
        }
        case 'insert-moment': {
            if (!state.document) return state;
            let edited = state.document;
            let nextId = state.nextId;
            if (action.input) {
                const { string, fret } = action.input;
                if (!Number.isInteger(string) || string < 0 || string >= 6) return state;
                edited = fret === 'x' ? setTabMute(edited, action.afterId, string, true)
                    : setTabFret(edited, action.afterId, string, fret, `edit-note-${nextId++}`, state.entryDuration);
                if (edited === state.document && typeof fret === 'number') {
                    const current = edited.moments.find(moment => moment.id === action.afterId);
                    if (!current?.notes.some(note => note.string === string && note.fret === fret)) return state;
                }
            }
            const document = insertTabMoment(edited, action.afterId, `edit-moment-${nextId}`);
            return document === edited ? state : commit(state, {
                document, selection: mapSelection(state, document), activeCell: mapCell(state, document),
                analyzedSource: null, nextId: nextId + 1,
            });
        }
        case 'paste-moments':
        case 'duplicate-moments': {
            if (!state.document) return state;
            const { moments } = state.document;
            let result;
            if (action.type === 'duplicate-moments') {
                const start = Math.min(action.selection.start, action.selection.end);
                const end = Math.max(action.selection.start, action.selection.end);
                if (!moments[start] || !moments[end]) return state;
                result = pasteTabMoments(state.document, moments[end].id, moments.slice(start, end + 1), state.nextId, 'duplicate');
            } else {
                result = pasteTabMoments(state.document, action.afterId, action.moments, state.nextId, 'paste');
            }
            if (!result) return state;
            const last = result.document.moments[result.selection.end];
            return commit(state, {
                ...result, analyzedSource: null,
                activeCell: { momentId: last.id, string: state.activeCell?.string ?? 0 },
            });
        }
        case 'delete-moment': {
            if (!state.document) return state;
            const document = deleteTabMoment(state.document, action.momentId);
            return document === state.document ? state : commit(state, {
                document, selection: mapSelection(state, document), activeCell: mapCell(state, document), analyzedSource: null,
            });
        }
        case 'delete-moments': {
            if (!state.document) return state;
            const document = deleteTabMoments(state.document, action.momentIds);
            if (document === state.document) return state;
            const selection = mapSelection(state, document);
            const mappedCell = mapCell(state, document);
            const activeIndex = document.moments.findIndex(moment => moment.id === mappedCell.momentId);
            const activeCell = selection && (activeIndex < selection.start || activeIndex > selection.end)
                ? { ...mappedCell, momentId: document.moments[selection.end].id } : mappedCell;
            return commit(state, {
                document, selection, activeCell, analyzedSource: null,
            });
        }
        case 'add-measures': {
            if (!state.document || !Number.isInteger(action.count) || action.count < 1 || action.count > 256) return state;
            const ids = Array.from({ length: action.count }, (_, offset) => `edit-moment-${state.nextId + offset}`);
            const document = appendTabMeasures(state.document, action.count, ids);
            const index = state.document.moments.length;
            return document === state.document ? state : commit(state, { document, analyzedSource: null, nextId: state.nextId + ids.length,
                selection: { start: index, end: index }, activeCell: { momentId: ids[0], string: state.activeCell?.string ?? 0 } });
        }
        case 'join-measure':
        case 'split-measure': {
            if (!state.document) return state;
            const document = action.type === 'join-measure' ? joinTabMeasure(state.document, action.afterId)
                : splitTabMeasure(state.document, action.afterId, `edit-moment-${state.nextId}`);
            return document === state.document ? state : commit(state, {
                document, selection: mapSelection(state, document), activeCell: mapCell(state, document),
                analyzedSource: null, originsRevision: state.nextId, nextId: state.nextId + 1,
            });
        }
        case 'save-supplied-chord': {
            if (!state.document || action.document !== state.document || action.entry.scoreId !== state.scoreId) return state;
            const existing = state.suppliedHarmony.find(entry => entry.id === action.entry.id);
            if (action.entry.id && !existing) return state;
            const id = existing?.id ?? `supplied-chord-${state.nextId}`;
            const result = prepareSuppliedChord(state.document, state.scoreId, state.originsRevision, state.suppliedHarmony, { ...action.entry, id });
            if ('error' in result || (existing && JSON.stringify(existing) === JSON.stringify(result.entry))) return state;
            const suppliedHarmony = existing ? state.suppliedHarmony.map(entry => entry.id === id ? result.entry : entry)
                : [...state.suppliedHarmony, result.entry];
            return commitHarmony(state, suppliedHarmony, state.nextId + (existing ? 0 : 1));
        }
        case 'remove-supplied-chord': {
            if (action.scoreId !== state.scoreId || !state.suppliedHarmony.some(entry => entry.id === action.id)) return state;
            return commitHarmony(state, state.suppliedHarmony.filter(entry => entry.id !== action.id));
        }
        case 'analyze': {
            if (!state.document) return state;
            const scope = action.scope ?? 'all';
            const selection = scope === 'selection' ? state.selection : { start: 0, end: state.document.moments.length - 1 };
            if (!selection) return state;
            // A selection-scoped reference chord cannot be silently applied to the whole score.
            const context = { ...state.context, chord: scope === 'all' ? null : state.context.chord };
            return { ...state, analysis: { document: state.document, context, selection: { ...selection }, scope,
                result: analyzeTabSelection(state.document, selection, context) }, analysisStatus: 'fresh' };
        }
        case 'set-active-cell':
            if (!state.document || !Number.isInteger(action.cell.string) || action.cell.string < 0 || action.cell.string >= 6
                || !state.document.moments.some(moment => moment.id === action.cell.momentId)) return state;
            return { ...state, activeCell: { ...action.cell } };
        case 'undo':
        case 'redo': {
            const undo = action.type === 'undo';
            const entry = undo ? state.past.at(-1) : state.future[0];
            if (!entry) return state;
            const { draftChange, ...score } = entry;
            // Only the example changes both score and draft. Keep any newer pasted or opened text.
            const expected = undo ? draftChange?.after : draftChange?.before;
            const restoreDraft = expected?.source === state.source && expected.sourceName === state.sourceName;
            const draft = restoreDraft ? (undo ? draftChange?.before : draftChange?.after) : undefined;
            const inverse = snapshot(state, restoreDraft ? draftChange : undefined);
            return { ...state, ...score, ...draft, ...(score.scoreId !== state.scoreId && { libraryEntry: null, projectFileName: '', entryDuration: undefined }),
                reading: score.document === state.document ? state.reading : { ...state.reading, ids: [] },
                diagnostics: [], context: { ...state.context, chord: null }, analysisStatus: state.analysis ? 'stale' : 'idle',
                past: undo ? state.past.slice(0, -1) : [...state.past, inverse].slice(-100),
                future: undo ? [inverse, ...state.future].slice(0, 100) : state.future.slice(1) };
        }
        case 'select': {
            const analysisStatus = state.analysis?.scope === 'selection' && state.context.chord
                ? 'stale' : state.analysisStatus;
            if (action.selection === null) return { ...state, selection: null, analysisStatus, context: { ...state.context, chord: null } };
            if (!state.document || !Number.isInteger(action.selection.start) || !Number.isInteger(action.selection.end)) return state;
            const start = Math.min(action.selection.start, action.selection.end), end = Math.max(action.selection.start, action.selection.end);
            if (start < 0 || end >= state.document.moments.length) return state;
            if (state.selection?.start === start && state.selection.end === end) return state;
            return { ...state, selection: { start, end }, analysisStatus, context: { ...state.context, chord: null } };
        }
        case 'set-scale':
            if (JSON.stringify(state.context.scale) === JSON.stringify(action.scale)) return state;
            return { ...state, analysisStatus: state.analysis ? 'stale' : 'idle', context: { ...state.context, scale: action.scale ? { ...action.scale } : null } };
        case 'set-chord':
            if (action.chord !== null && (!state.document || !state.selection)) return state;
            if (JSON.stringify(state.context.chord) === JSON.stringify(action.chord)) return state;
            return { ...state, analysisStatus: state.analysis ? 'stale' : 'idle', context: { ...state.context, chord: action.chord ? { ...action.chord } : null } };
        case 'set-frame':
            if (JSON.stringify(state.context.frame) === JSON.stringify(action.frame)) return state;
            return { ...state, analysisStatus: state.analysis ? 'stale' : 'idle', context: { ...state.context, frame: action.frame ? { ...action.frame } : null } };
        case 'set-editor-open':
            return { ...state, editorOpen: action.open };
        case 'reset':
            return createTabAnalysisState(state.nextId);
    }
}
