"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, FileInput, PenLine, Redo2, Undo2 } from 'lucide-react';
import { parseAsciiTab, MAX_TAB_SOURCE_LENGTH } from '@/domain/tab/ascii';
import { buildTabScoreAnnotations } from '@/domain/tab/annotations';
import type { ProjectReading } from '@/features/tab-analysis/project';
import { TAB_TUNINGS, type TabDocument } from '@/domain/tab/types';
import type { TabAnalysisAction, TabAnalysisState } from '@/features/tab-analysis/state';
import { createScaleRef, resolveScaleRef, type ScaleRef } from '@/domain/scale/scale-ref';
import { SCALE_REGISTRY } from '@/domain/scale/scales';
import { getScalePresentationName } from '@/domain/scale/scaleSelector';
import { getKeyName, getMinorKeyName } from '@/domain/shared/keys';
import { parseNoteName } from '@/domain/shared/spelling';
import { RootDial } from '../../chord/RootDial';
import { SwipePicker } from '../../harmony/SwipePicker';
import { ProjectOpenControl, type OpenTabProject } from './ProjectOpenControl';
import { LibrarySaveControl } from './LibrarySaveControl';
import { TabScoreView, type TabDraftStatus } from './TabScoreView';
import styles from './tab-analysis.module.css';
import pickerStyles from './project-picker.module.css';

const SCALE_OPTIONS = Object.entries(SCALE_REGISTRY).flatMap(([group, scales]) => Object.keys(scales).map(name => ({
    value: `${group}::${name}`, label: getScalePresentationName(name), accessibleLabel: `${getScalePresentationName(name)}, ${group}`,
})));
// Explicit barlines, variable onset counts. Spacing never claims a measured duration.
const EXAMPLE_BARS: (number | null)[][][] = [
    [[null, 1], [null, 3], [0], [3]],
    [[null, 1], [null, 3], [0], [3], [0], [null, 1]],
    [[0, 1], [1, 3], [3, 5]],
    [[5, 6], [3, 5], [1, 3], [0, 1], [0, 1]],
    [[1, 3, 2, 0], [1, 0, 0, 0, null, 3], [0, 1, 0, 2, 3]],
    [[null, 1], [0], [3], [0], [null, 1]],
    [[null, 3], [1], [null, null, 2], [null, 3], [1], [null, null, 2]],
    [[0, 1, 0, 2, 3], [0], [3], [null, 1]],
];
const MIXED_EXAMPLE = ['e', 'B', 'G', 'D', 'A', 'E'].map((label, string) =>
    `${label}|${EXAMPLE_BARS.map(bar => bar.map(notes => notes[string] == null ? '---' : `${String(notes[string]).padStart(2, '-')}-`).join('')).join('|')}|`,
).join('\n');

function scaleTitle(ref: ScaleRef | null) {
    const scale = ref && resolveScaleRef(ref);
    return scale ? `${getKeyName(scale.tonic)} ${getScalePresentationName(scale.name)}` : 'No reference scale';
}

type Replacement = Extract<TabAnalysisAction, { type: 'parsed' | 'load-example' }>;

function ReplaceTabDialog({ replacement, onCancel, onReplace }: {
    replacement: Replacement;
    onCancel: () => void;
    onReplace: () => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const titleId = React.useId();
    React.useLayoutEffect(() => {
        const node = dialog.current!;
        if (node.showModal) node.showModal();
        else node.open = true;
        return () => node.close?.();
    }, []);
    const example = replacement.type === 'load-example';
    return <dialog ref={dialog} className={pickerStyles.dialog} aria-labelledby={titleId}
        onCancel={event => { event.preventDefault(); onCancel(); }}>
        <h2 id={titleId}>Replace your TAB with {example ? 'the example' : 'this import'}?</h2>
        <p className={styles.confirmMessage}>This replaces the current score{example && ' and import text'}. Use Undo to restore your work.</p>
        <div className={pickerStyles.buttons}>
            <button type="button" className={styles.textAction} onClick={onCancel}>Cancel</button>
            <button type="button" className={styles.primary} onClick={onReplace}>Replace TAB</button>
        </div>
    </dialog>;
}

export function TabAnalysisWorkspace({ state, dispatch, exploredScale, projectReader, canLeaveRef }: {
    state: TabAnalysisState;
    dispatch: React.Dispatch<TabAnalysisAction>;
    exploredScale: ScaleRef;
    projectReader?: React.Ref<OpenTabProject>;
    canLeaveRef?: React.Ref<() => boolean>;
}) {
    const [contextOpen, setContextOpen] = useState(false);
    const [annotationsVisible, setAnnotationsVisible] = useState(true);
    const [draftStatus, setDraftStatus] = useState<TabDraftStatus>(null);
    const [readingFile, setReadingFile] = useState(false);
    const [replacement, setReplacement] = useState<Replacement | null>(null);
    const [blockedMessage, setBlockedMessage] = useState<string | null>(null);
    const [fileError, setFileError] = useState<string | null>(null);
    const readRevision = useRef(0);
    const workspace = useRef<HTMLElement>(null);
    const projectGuard = useRef<() => boolean>(null);
    const composing = useRef(false);
    const projectName = state.libraryEntry?.name || state.projectFileName || state.documentName.replace(/\.(txt|tab)$/i, '') || 'Untitled';
    const [downloadStatus, setDownloadStatus] = useState<{ scoreId: number; filename: string } | null>(null);
    const [projectGeneration, setProjectGeneration] = useState(0);
    const reportReading = useCallback((document: TabDocument, reading: ProjectReading) =>
        dispatch({ type: 'set-project-reading', document, reading }), [dispatch]);
    const fileInput = useRef<HTMLInputElement>(null);
    const sourceInput = useRef<HTMLTextAreaElement>(null);
    const keyControls = useRef<HTMLDivElement>(null);
    const scoreHeading = useRef<HTMLHeadingElement>(null);
    const tuning = TAB_TUNINGS.find(item => item.id === state.tuningId) ?? TAB_TUNINGS[0];
    const scale = state.context.scale && resolveScaleRef(state.context.scale);
    const readingReferences = useMemo(() => ({ scale: state.context.scale, frame: state.context.frame }), [state.context.scale, state.context.frame]);
    const annotations = useMemo(() => state.analysisStatus === 'fresh' && state.analysis
        ? buildTabScoreAnnotations(state.analysis.result, state.analysis.context) : [],
    [state.analysisStatus, state.analysis]);
    const analyzedPitches = useMemo(() => state.analysisStatus === 'fresh' && state.analysis
        ? new Map(state.analysis.result.notes.map(note => [note.id, note.name])) : undefined,
    [state.analysisStatus, state.analysis]);
    const hasNotes = !!state.document?.moments.some(moment => moment.notes.length);
    const hasUnpitchedEvents = !!state.document?.moments.some(moment => moment.rest || moment.mutes?.length || moment.sustains?.length);
    const hasNotation = !!state.document?.meter || !!state.document?.moments.some(moment => moment.beatOffset || moment.rest || moment.mutes?.length || moment.sustains?.length
        || moment.notes.some(note => note.duration || note.techniques?.length));
    // Keep grid and actions in place while a fret commits on pointer-down or blur.
    const startsEmpty = !hasNotes && !hasNotation && !state.suppliedHarmony.length;
    const [entryLayout, setEntryLayout] = useState({ scoreId: state.scoreId, scoreFirst: startsEmpty });
    const scoreFirst = entryLayout.scoreId === state.scoreId ? entryLayout.scoreFirst : startsEmpty;
    if (entryLayout.scoreId !== state.scoreId) setEntryLayout({ scoreId: state.scoreId, scoreFirst });
    const keyTitle = state.context.frame && `${state.context.frame.tonic} ${state.context.frame.mode}`;
    const showPatternKey = !!keyTitle || hasNotes || draftStatus === 'note';
    const openKeyContext = () => {
        setContextOpen(true);
        requestAnimationFrame(() => {
            keyControls.current?.scrollIntoView?.({ block: 'nearest' });
            const target = keyControls.current?.querySelector<HTMLButtonElement>(state.context.frame ? 'button[aria-label^="Key tonic"]' : 'button');
            target?.focus({ preventScroll: true });
        });
    };

    useEffect(() => () => { readRevision.current += 1; }, []);
    const cancelRead = () => { readRevision.current += 1; setReadingFile(false); setFileError(null); setBlockedMessage(null); };
    const canUseProject = (message = 'Finish or cancel the current input before opening or saving a project.') => {
        const ready = !composing.current && !projectGuard.current?.() && !workspace.current?.querySelector('[data-project-draft]');
        setBlockedMessage(ready ? null : message);
        return ready;
    };
    const guardPointer = (event: React.PointerEvent | React.MouseEvent) => { if (!canUseProject()) event.preventDefault(); };
    React.useImperativeHandle(canLeaveRef, () => () => canUseProject('Finish or cancel the current input or melody selection before switching workspaces.'));
    const canReplaceScore = () => canUseProject('Finish or cancel the current input before replacing the TAB.');
    const guardImportPointer = (event: React.PointerEvent) => { if (!canReplaceScore()) event.preventDefault(); };
    const downloadProject = async () => {
        if (!canUseProject()) return;
        setFileError(null);
        try {
            const { encodeTabProject, PROJECT_EXTENSION } = await import('@/features/tab-analysis/project');
            const blob = new Blob([encodeTabProject(state)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = projectName.replace(/[\/\\:*?"<>|]/g, '_') + PROJECT_EXTENSION;
            try { link.click(); } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
            setDownloadStatus({ scoreId: state.scoreId, filename: link.download });
        } catch (error) { setFileError(error instanceof Error ? error.message : 'The project could not be saved.'); }
    };
    const replaceProject: OpenTabProject = (project, name, entry) => {
        dispatch({ type: 'open-project', project, entry, fileName: entry ? '' : name.replace(/(?:\.modus)?\.json$/i, '') });
        setProjectGeneration(generation => generation + 1);
        setDraftStatus(null);
        setAnnotationsVisible(true);
        cancelRead();
        requestAnimationFrame(() => scoreHeading.current?.focus({ preventScroll: true }));
    };
    React.useImperativeHandle(projectReader, () => replaceProject);
    const loadFile = async (file: File | undefined) => {
        if (!file) return;
        const revision = ++readRevision.current;
        setFileError(null);
        if (!/\.(txt|tab)$/i.test(file.name)) { setFileError('Open a plain-text .txt or .tab file. Guitar Pro, MusicXML and images are not supported yet.'); setReadingFile(false); return; }
        if (file.size > MAX_TAB_SOURCE_LENGTH) { setFileError('This file is too large. Open a text excerpt smaller than 64 KB.'); setReadingFile(false); return; }
        setReadingFile(true);
        try {
            const source = await file.text();
            if (revision !== readRevision.current) return;
            dispatch({ type: 'set-source', source, name: file.name });
            sourceInput.current?.focus();
        } catch {
            if (revision === readRevision.current) setFileError('The file could not be read. Try opening it again or paste the tab.');
        } finally {
            if (revision === readRevision.current) setReadingFile(false);
        }
    };
    const applyReplacement = (action: Replacement) => {
        setReplacement(null);
        dispatch(action);
        if (!action.result.ok) return;
        setAnnotationsVisible(true);
        if (action.type === 'load-example') dispatch({ type: 'analyze', scope: 'all' });
        requestAnimationFrame(() => scoreHeading.current?.focus());
    };
    const loadTab = (kind: 'example' | 'import') => {
        if (!canReplaceScore()) return;
        cancelRead();
        const source = kind === 'example'
            ? MIXED_EXAMPLE.split('\n').map((line, index) => `${getKeyName(tuning.midi[index] % 12)}${line.slice(1)}`).join('\n')
            : state.source;
        const result = parseAsciiTab(source, { tuningMidi: tuning.midi, capo: state.capo });
        const action: Replacement = kind === 'example'
            ? { type: 'load-example', result, name: 'Melody & harmony study' }
            : { type: 'parsed', result };
        const hasWork = !startsEmpty || (state.document?.moments.length ?? 0) > 1
            || (kind === 'example' && !!state.source.trim());
        if (result.ok && hasWork) setReplacement(action);
        else applyReplacement(action);
    };
    const writeTab = () => {
        if (!canUseProject('Finish or cancel the current input or melody selection first.')) return;
        cancelRead();
        if (state.editorOpen) dispatch({ type: 'set-editor-open', open: false });
        const cell = workspace.current?.querySelector<HTMLButtonElement>('[role="gridcell"][aria-selected="true"] button');
        cell?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        cell?.click();
    };
    const removingPitch = (draftStatus === 'empty' || draftStatus === 'mute') && state.activeCell;
    const canAnalyze = draftStatus === 'note' || (draftStatus !== 'invalid' && hasNotes && (!removingPitch ||
        state.document?.moments.some(moment => moment.notes.some(note =>
            moment.id !== removingPitch.momentId || note.string !== removingPitch.string))));
    let status = 'Ready to analyze the whole TAB.';
    if (draftStatus === 'invalid') status = 'Enter a fret from 0–36 or cancel the edit.';
    else if (!canAnalyze) status = hasUnpitchedEvents ? 'No pitched notes.' : 'Type a fret (0–36) to explore chords, intervals and patterns.';
    else if (state.analysisStatus === 'stale') status = 'TAB or context changed. Analyze again.';
    else if (state.analysisStatus === 'fresh' && draftStatus) status = 'Analyze to include this edit, or press Esc to cancel.';
    else if (state.analysisStatus === 'fresh' && !annotations.length) status = 'No patterns found.';
    else if (state.analysisStatus === 'fresh') status = annotationsVisible
        ? 'Analyzed whole score. Choose a label to see its notes.'
        : 'Analysis hidden. Turn on annotations to see results.';
    return <section ref={workspace} className={styles.workspace} aria-label="Tab analysis workspace"
        onCompositionStartCapture={() => { composing.current = true; }} onCompositionEndCapture={() => { composing.current = false; }}>
        {replacement && <ReplaceTabDialog replacement={replacement} onCancel={() => setReplacement(null)}
            onReplace={() => applyReplacement(replacement)} />}
        <div className={styles.headingRow}>
            <div className={styles.entryActions}>
                <button type="button" className={styles.textAction} onClick={writeTab}>
                    <PenLine size={16} aria-hidden="true" />Write TAB
                </button>
                <button type="button" className={styles.textAction}
                    onClick={() => dispatch({ type: 'set-editor-open', open: !state.editorOpen })} aria-expanded={state.editorOpen}>
                    <FileInput size={16} aria-hidden="true" />Import TAB…
                </button>
                <button className={styles.textAction} type="button" data-timing-controls
                    onPointerDown={guardImportPointer} onClick={() => loadTab('example')}>Try an example</button>
            </div>
            <div className={styles.actions} role="group" aria-label="Project files" data-timing-controls
                onPointerDownCapture={guardPointer} onMouseDownCapture={guardPointer}>
                <ProjectOpenControl className={styles.textAction} dispatch={dispatch} canUseProject={canUseProject} onOpen={replaceProject} />
                <LibrarySaveControl key={state.scoreId} state={state} entry={state.libraryEntry} defaultName={projectName}
                    canUseProject={canUseProject} onSaved={entry => dispatch({ type: 'library-saved', scoreId: state.scoreId, previous: state.libraryEntry, entry })} />
                <button type="button" className={styles.textAction} onClick={() => void downloadProject()}>Download file</button>
            </div>
        </div>
        {downloadStatus?.scoreId === state.scoreId && <p role="status" className={styles.meta}>Download started · {downloadStatus.filename}</p>}
        <input ref={fileInput} type="file" accept=".txt,.tab,text/plain" aria-label="Open a text tab file" className={styles.fileInput}
            onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void loadFile(file); }} />
        {readingFile && <div className={styles.fileStatus} role="status">Reading file… <button className={styles.textAction} type="button" onClick={cancelRead}>Cancel</button></div>}
        {(blockedMessage || fileError) && <p className={styles.error} role="alert">{blockedMessage || fileError}</p>}
        {state.editorOpen && <div className={styles.inputArea}>
            <div className={styles.actions}>
                <button type="button" className={styles.textAction} onClick={() => fileInput.current?.click()}>Import TAB file</button>
            </div>
            <label className={styles.inputLabel} htmlFor="tab-source">Paste TAB</label>
            <textarea ref={sourceInput} id="tab-source" className={styles.sourceInput} value={state.source} spellCheck={false} autoCapitalize="off" autoCorrect="off"
                aria-describedby="tab-input-hint" placeholder={'      G7\ne|1---1|\nB|x---0|\nG|x---0|\nD|x---0|\nA|x---2|\nE|x---3|'}
                onChange={event => { cancelRead(); dispatch({ type: 'edit-source', source: event.target.value }); }} />
            <div className={styles.inputFooter}>
                <p id="tab-input-hint" className={styles.meta}>Paste or open a .txt or .tab file up to 64 KB. Six aligned lines, frets 0–36. h/p, slides, ~ and numeric bends (5b7r5) are retained. Spacing does not encode rhythm.</p>
                <div className={styles.actions}>
                    <button className={styles.primary} type="button" data-timing-controls disabled={!state.source.trim() || readingFile} onPointerDown={guardImportPointer} onClick={() => loadTab('import')}>Import tab</button>
                </div>
            </div>
        </div>}
        {state.diagnostics.length > 0 && <ul className={styles.messages} role={state.diagnostics.some(item => item.severity === 'error') ? 'alert' : 'status'}>
            {state.diagnostics.map((item, index) => <li key={index}>
                {item.line !== undefined && <span className={styles.diagnosticLocation}>Line {item.line}{item.column !== undefined ? `, column ${item.column}` : ''}: </span>}{item.message}
            </li>)}
        </ul>}
        <details className={styles.context} open={contextOpen} onToggle={event => setContextOpen(event.currentTarget.open)}>
            <summary>
                <span className={styles.contextLabel}>Context</span>
                <span>{tuning.label}</span>
                <span>Capo {state.capo}</span>
                <span>Key {keyTitle ?? '—'}</span>
                <span>Scale {scale ? scaleTitle(state.context.scale) : '—'}</span>
                <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className={styles.contextBody}>
                <div className={styles.contextGroup}>
                    <h2>Instrument</h2>
                    <SwipePicker label="Tuning" value={state.tuningId} options={TAB_TUNINGS.map(item => ({ value: item.id, label: item.label }))}
                        onChange={id => { cancelRead(); dispatch({ type: 'set-tuning', id }); }} />
                    <label className={styles.capoControl}>Capo <output>{state.capo}</output>
                        <input type="range" min={0} max={12} step={1} value={state.capo} aria-label="Capo fret"
                            onChange={event => { cancelRead(); dispatch({ type: 'set-capo', capo: Number(event.target.value) }); }} />
                    </label>
                    <p className={styles.meta}>Frets are relative to the capo. Pitches update with the instrument.</p>
                </div>
                <div className={styles.contextGroup}>
                    <div className={styles.sectionHeading}><h2>Reference scale</h2>{scale && <button type="button" className={styles.textAction} onClick={() => dispatch({ type: 'set-scale', scale: null })}>Clear scale</button>}</div>
                    <button type="button" className={styles.textAction} onClick={() => dispatch({ type: 'set-scale', scale: { ...exploredScale } })}>Use explored {scaleTitle(exploredScale)}</button>
                    {scale && state.context.scale && <div className={styles.pitchControls}>
                        <RootDial label="Reference tonic" value={scale.tonic} onChange={tonic => dispatch({ type: 'set-scale', scale: { ...state.context.scale!, tonic } })} />
                        <SwipePicker label="Reference scale" value={`${scale.group}::${scale.name}`} options={SCALE_OPTIONS} onChange={value => {
                            const [group, name] = value.split('::'); dispatch({ type: 'set-scale', scale: createScaleRef(group, name, scale.tonic) });
                        }} />
                    </div>}
                    <p className={styles.meta}>Compare notes with this scale. Set a key separately for Roman numerals.</p>
                </div>
                <div ref={keyControls} className={styles.contextGroup}>
                    <div className={styles.sectionHeading}><h2>Supplied key</h2>{state.context.frame && <button type="button" className={styles.textAction} onClick={() => dispatch({ type: 'set-frame', frame: null })}>Clear key</button>}</div>
                    <p className={styles.meta}>Optional. Read chords and progressions relative to your chosen key.</p>
                    {state.context.frame ? <div className={styles.pitchControls}>
                        <RootDial label="Key tonic" displayName={state.context.frame.tonic} value={parseNoteName(state.context.frame.tonic)?.pitchClass ?? 0} onChange={tonic => dispatch({ type: 'set-frame', frame: { ...state.context.frame!, tonic: (state.context.frame!.mode === 'minor' ? getMinorKeyName : getKeyName)(tonic) } })} />
                        <SwipePicker label="Key mode" value={state.context.frame.mode} options={[{ value: 'major', label: 'Major' }, { value: 'minor', label: 'Minor' }]}
                            onChange={mode => {
                                const tonic = parseNoteName(state.context.frame!.tonic);
                                if (tonic) dispatch({ type: 'set-frame', frame: { ...state.context.frame!, mode: mode as 'major' | 'minor',
                                    tonic: (mode === 'minor' ? getMinorKeyName : getKeyName)(tonic.pitchClass) } });
                            }} />
                    </div> : <button className={styles.textAction} type="button" onClick={() => dispatch({ type: 'set-frame', frame: { tonic: 'C', mode: 'major', lens: 'jazz-pop' } })}>Set a key</button>}
                    <details className={styles.disclosure}>
                        <summary>Roman numerals &amp; patterns</summary>
                        <p className={styles.meta}>Major · ii–V–I, V–I, IV–I</p>
                        <p className={styles.meta}>Minor · V–i, iv–i</p>
                        <p className={styles.meta}>Numerals use your key. Accidentals follow the major scale in both modes.</p>
                    </details>
                </div>
            </div>
        </details>
        {state.document && state.selection && <div className={styles.resultLayout}>
            <div className={styles.scoreSection}>
                <div className={styles.scoreHeading}>
                    <h2 ref={scoreHeading} tabIndex={-1}>Your tab</h2>
                    <span className={styles.meta}>{state.libraryEntry?.name || state.documentName || state.projectFileName || 'Untitled'} · {state.document.measureCount} {state.document.measureCount === 1 ? 'bar' : 'bars'} · {state.document.moments.length} {state.document.moments.length === 1 ? 'position' : 'positions'}</span>
                </div>
                <TabScoreView scoreFirst={scoreFirst} key={projectGeneration} projectGuard={projectGuard} onReadingChange={reportReading} document={state.document} selection={state.selection} extend={false} focusedNoteId={null}
                    readingReferences={readingReferences}
                    harmony={state}
                    timingContext={!state.document.meter && <p className={styles.meta}>Positions show order. Starts and lengths use quarter notes.</p>}
                    entryDuration={state.entryDuration} analyzedPitches={analyzedPitches}
                    patternActions={{
                        enabled: !!canAnalyze,
                        stale: hasNotes && state.analysisStatus === 'stale',
                        onAnalyze: () => { cancelRead(); dispatch({ type: 'analyze', scope: 'all' }); setAnnotationsVisible(true); },
                        controls: <>
                            {showPatternKey && <button type="button" className={styles.textAction} onClick={openKeyContext} aria-expanded={contextOpen}
                                aria-label={keyTitle ? `Key: ${keyTitle}` : 'Add key for Roman / progression'}>{keyTitle ? `Key · ${keyTitle}` : 'Set key'}</button>}
                            {annotations.length > 0 && <button className={styles.textAction} type="button" aria-pressed={annotationsVisible}
                                onClick={() => setAnnotationsVisible(visible => !visible)}>Annotations <span aria-hidden="true">{annotationsVisible ? '●' : '○'}</span></button>}
                        </>,
                        status: <div className={`${styles.meta} ${styles.analysisStatus}`}>
                            <p role="status" aria-label="Analysis status">{status}</p>
                            <p className={styles.desktopHint}>↑ ↓ String · ← → Position · Stack frets to play together</p>
                            <p className={styles.touchHint}>Tap a string. Stack frets to play together.</p>
                        </div>,
                    }}
                    scoreFooter={<div className={styles.scoreTools}>
                        <button className={styles.textAction} type="button" title="Undo (Ctrl+Z)" disabled={state.past.length === 0}
                            onClick={() => dispatch({ type: 'undo' })}><Undo2 aria-hidden="true" size={17} />Undo</button>
                        <button className={styles.textAction} type="button" title="Redo (Ctrl+Shift+Z)" disabled={state.future.length === 0}
                            onClick={() => dispatch({ type: 'redo' })}><Redo2 aria-hidden="true" size={17} />Redo</button>
                        <details className={styles.disclosure}>
                            <summary>Controls</summary>
                            <p data-tab-edit-hint className={`${styles.meta} ${styles.desktopHint}`}>↑ ↓ change string · ← → move position · Insert adds a position. With Continuous on, → or Enter after a fret extends the bar.</p>
                            <p className={`${styles.meta} ${styles.desktopHint}`}>Shift + ← → selects a range · Ctrl+D duplicates · Ctrl+C / Ctrl+V copies and pastes · Delete clears · Esc cancels.</p>
                            <p className={`${styles.meta} ${styles.desktopHint}`}>W whole · H half · Q quarter · E eighth · S sixteenth · T thirty-second · D dotted quarter · R triplet eighth · U unknown</p>
                            <p className={styles.meta}>A duration applies to the current note or all selected positions, then to new notes. Accept a suggested start in Note &amp; rhythm or leave it unknown.</p>
                            <p data-tab-edit-hint className={`${styles.meta} ${styles.touchHint}`}>Tap a string to enter a fret. Stack frets in one column for a chord. Hold a column header to delete it.</p>
                        </details>
                    </div>}
                    onEdit={action => { cancelRead(); dispatch(action); }}
                    onDraftStatusChange={status => { setDraftStatus(status); setBlockedMessage(null); }}
                    annotations={annotationsVisible ? annotations : []}
                    activeCell={state.activeCell ?? { momentId: state.document.moments[0].id, string: 0 }}
                    onActiveCellChange={cell => dispatch({ type: 'set-active-cell', cell })}
                    onSetFret={edit => { cancelRead(); dispatch({ type: 'set-fret', ...edit }); }}
                    onSetMute={edit => { cancelRead(); dispatch({ type: 'set-mute', ...edit }); }}
                    onUndo={() => dispatch({ type: 'undo' })} onRedo={() => dispatch({ type: 'redo' })}
                    onInsertMoment={afterId => dispatch({ type: 'insert-moment', afterId })}
                    onDeleteMoments={momentIds => dispatch({ type: 'delete-moments', momentIds })}
                    onSelect={selection => dispatch({ type: 'select', selection })} />
            </div>
        </div>}
    </section>;
}
