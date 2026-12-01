"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Undo2, Redo2 } from 'lucide-react';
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

export function TabAnalysisWorkspace({ state, dispatch, exploredScale, projectReader }: {
    state: TabAnalysisState;
    dispatch: React.Dispatch<TabAnalysisAction>;
    exploredScale: ScaleRef;
    projectReader?: React.Ref<OpenTabProject>;
}) {
    const [contextOpen, setContextOpen] = useState(false);
    const [annotationsVisible, setAnnotationsVisible] = useState(true);
    const [draftStatus, setDraftStatus] = useState<TabDraftStatus>(null);
    const [readingFile, setReadingFile] = useState(false);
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
    const contextElement = useRef<HTMLDetailsElement>(null);
    const keyControls = useRef<HTMLDivElement>(null);
    const scoreHeading = useRef<HTMLHeadingElement>(null);
    const tuning = TAB_TUNINGS.find(item => item.id === state.tuningId) ?? TAB_TUNINGS[0];
    const scale = state.context.scale && resolveScaleRef(state.context.scale);
    const readingReferences = useMemo(() => ({ scale: state.context.scale, frame: state.context.frame }), [state.context.scale, state.context.frame]);
    const annotations = useMemo(() => state.analysisStatus === 'fresh' && state.analysis
        ? buildTabScoreAnnotations(state.analysis.result, state.analysis.context) : [],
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
    const contextSummary = [tuning.label, state.capo ? `Capo ${state.capo}` : null,
        keyTitle && `Key ${keyTitle}`, scale && scaleTitle(state.context.scale)].filter(Boolean).join(' · ');
    const showPatternKey = !!keyTitle || annotations.some(item => item.kind === 'chord' || item.kind === 'arpeggio');
    const openKeyContext = () => {
        setContextOpen(true);
        requestAnimationFrame(() => {
            keyControls.current?.scrollIntoView?.({ block: 'nearest' });
            const target = keyControls.current?.querySelector<HTMLButtonElement>(state.context.frame ? 'button[aria-label^="Key tonic"]' : 'button');
            target?.focus({ preventScroll: true });
        });
    };

    useEffect(() => () => { readRevision.current += 1; }, []);
    const cancelRead = () => { readRevision.current += 1; setReadingFile(false); setFileError(null); };
    const canUseProject = (message = 'Finish or cancel the current input before opening or saving a project.') => {
        if (!composing.current && !projectGuard.current?.() && !workspace.current?.querySelector('[data-project-draft]')) {
            if (fileError === message) setFileError(null);
            return true;
        }
        setFileError(message);
        return false;
    };
    const guardPointer = (event: React.PointerEvent | React.MouseEvent) => { if (!canUseProject()) event.preventDefault(); };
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
    const importTab = () => {
        if (!canReplaceScore()) return;
        cancelRead();
        const result = parseAsciiTab(state.source, { tuningMidi: tuning.midi, capo: state.capo });
        dispatch({ type: 'parsed', result });
        if (result.ok) requestAnimationFrame(() => scoreHeading.current?.focus({ preventScroll: true }));
    };
    const example = () => {
        if (!canReplaceScore()) return;
        cancelRead();
        const source = MIXED_EXAMPLE.split('\n').map((line, index) => `${getKeyName(tuning.midi[index] % 12)}${line.slice(1)}`).join('\n');
        const result = parseAsciiTab(source, { tuningMidi: tuning.midi, capo: state.capo });
        dispatch({ type: 'load-example', result, name: 'Melody & harmony study' });
    };
    let status = 'Ready to read TAB patterns across the score.';
    let visibleStatus = true;
    if (!hasNotes) status = hasUnpitchedEvents ? 'No pitched notes.' : 'Select a string and enter a fret.';
    else if (state.analysisStatus === 'stale') status = 'Score changed. Read TAB patterns again.';
    else if (state.analysisStatus === 'fresh' && !annotations.length) status = 'No patterns found.';
    else {
        visibleStatus = false;
        if (state.analysisStatus === 'fresh') status = 'Analyzed whole score. Select a score annotation for its evidence.';
    }
    return <section ref={workspace} className={styles.workspace} aria-label="Tab analysis workspace"
        onCompositionStartCapture={() => { composing.current = true; }} onCompositionEndCapture={() => { composing.current = false; }}>
        <div className={styles.headingRow}>
            <div className={styles.actions}>
                <div className={styles.actions} role="group" aria-label="Project files" data-timing-controls
                    onPointerDownCapture={guardPointer} onMouseDownCapture={guardPointer}>
                    <ProjectOpenControl className={styles.textAction} dispatch={dispatch} canUseProject={canUseProject} onOpen={replaceProject} />
                    <LibrarySaveControl key={state.scoreId} state={state} entry={state.libraryEntry} defaultName={projectName}
                        canUseProject={canUseProject} onSaved={entry => dispatch({ type: 'library-saved', scoreId: state.scoreId, previous: state.libraryEntry, entry })} />
                    <button type="button" className={styles.textAction} onClick={() => void downloadProject()}>Download file</button>
                </div>
                <button type="button" className={styles.textAction} onClick={() => dispatch({ type: 'set-editor-open', open: !state.editorOpen })} aria-expanded={state.editorOpen}>Import TAB…</button>
            </div>
        </div>
        {downloadStatus?.scoreId === state.scoreId && <p role="status" className={styles.meta}>Download started · {downloadStatus.filename}</p>}
        <input ref={fileInput} type="file" accept=".txt,.tab,text/plain" aria-label="Open a text tab file" className={styles.fileInput}
            onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void loadFile(file); }} />
        {readingFile && <div className={styles.fileStatus} role="status">Reading file… <button className={styles.textAction} type="button" onClick={cancelRead}>Cancel</button></div>}
        {fileError && <p className={styles.error} role="alert">{fileError}</p>}
        {state.editorOpen && <div className={styles.inputArea}>
            <div className={styles.actions}>
                <button type="button" className={styles.textAction} onClick={() => fileInput.current?.click()}>Import TAB file</button>
                <button className={styles.textAction} type="button" data-timing-controls onPointerDown={guardImportPointer} onClick={example}>Try an example</button>
            </div>
            <label className={styles.inputLabel} htmlFor="tab-source">Paste TAB</label>
            <textarea ref={sourceInput} id="tab-source" className={styles.sourceInput} value={state.source} spellCheck={false} autoCapitalize="off" autoCorrect="off"
                aria-describedby="tab-input-hint" placeholder={'      G7\ne|1---1|\nB|x---0|\nG|x---0|\nD|x---0|\nA|x---2|\nE|x---3|'}
                onChange={event => { cancelRead(); dispatch({ type: 'edit-source', source: event.target.value }); }} />
            <div className={styles.inputFooter}>
                <p id="tab-input-hint" className={styles.meta}>Six aligned lines, frets 0–36. h/p, slides, ~ and numeric bends (5b7r5) are retained. Spacing does not encode rhythm.</p>
                <div className={styles.actions}>
                    <button className={styles.primary} type="button" data-timing-controls disabled={!state.source.trim() || readingFile} onPointerDown={guardImportPointer} onClick={importTab}>Import tab</button>
                </div>
            </div>
        </div>}
        {state.diagnostics.length > 0 && <ul className={styles.messages} role={state.diagnostics.some(item => item.severity === 'error') ? 'alert' : 'status'}>
            {state.diagnostics.map((item, index) => <li key={index}>
                {item.line !== undefined && <span className={styles.diagnosticLocation}>Line {item.line}{item.column !== undefined ? `, column ${item.column}` : ''}: </span>}{item.message}
            </li>)}
        </ul>}
        <details ref={contextElement} className={styles.context} open={contextOpen} onToggle={event => setContextOpen(event.currentTarget.open)}>
            <summary><span>Context</span><span className={styles.contextSummary}>{contextSummary}</span></summary>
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
                    <p className={styles.meta}>For comparing scale degrees.</p>
                </div>
                <div ref={keyControls} className={styles.contextGroup}>
                    <div className={styles.sectionHeading}><h2>Supplied key</h2>{state.context.frame && <button type="button" className={styles.textAction} onClick={() => dispatch({ type: 'set-frame', frame: null })}>Clear key</button>}</div>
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
                <div className={styles.sectionHeading}><h2 ref={scoreHeading} tabIndex={-1}>Your tab</h2><span className={styles.meta}>{state.libraryEntry?.name || state.documentName || state.projectFileName || 'Untitled'} · {state.document.measureCount} {state.document.measureCount === 1 ? 'bar' : 'bars'} · {state.document.moments.length} {state.document.moments.length === 1 ? 'position' : 'positions'}</span></div>
                <p className={visibleStatus ? `${styles.meta} ${styles.analysisStatus}` : 'sr-only'} role="status" aria-label="Analysis status">{status}</p>
                <TabScoreView scoreFirst={scoreFirst} key={projectGeneration} projectGuard={projectGuard} onReadingChange={reportReading} document={state.document} selection={state.selection} extend={false} focusedNoteId={null}
                    readingReferences={readingReferences}
                    harmony={state}
                    timingContext={!state.document.meter && <p className={styles.meta}>Positions show order. Starts and lengths use quarter notes.</p>}
                    patternActions={<div className={styles.actions}>
                        <button className={styles.textAction} type="button" aria-label="Read TAB patterns"
                            disabled={draftStatus === 'invalid' || (!hasNotes && draftStatus !== 'note')}
                            onClick={() => { cancelRead(); dispatch({ type: 'analyze', scope: 'all' }); setAnnotationsVisible(true); }}>Patterns</button>
                        {showPatternKey && <button type="button" className={styles.textAction} onClick={openKeyContext} aria-expanded={contextOpen}
                            aria-label={keyTitle ? `Key: ${keyTitle}` : 'Add key for Roman / progression'}>{keyTitle ? `Key · ${keyTitle}` : 'Key'}</button>}
                        {annotations.length > 0 && <button className={styles.textAction} type="button" aria-pressed={annotationsVisible}
                            onClick={() => setAnnotationsVisible(visible => !visible)}>Annotations <span aria-hidden="true">{annotationsVisible ? '●' : '○'}</span></button>}
                    </div>}
                    scoreFooter={<div className={styles.scoreTools}>
                        <button className={styles.textAction} type="button" aria-label="Undo" title="Undo" disabled={state.past.length === 0}
                            onClick={() => dispatch({ type: 'undo' })}><Undo2 aria-hidden="true" size={16} /></button>
                        <button className={styles.textAction} type="button" aria-label="Redo" title="Redo" disabled={state.future.length === 0}
                            onClick={() => dispatch({ type: 'redo' })}><Redo2 aria-hidden="true" size={16} /></button>
                        <details className={styles.disclosure}>
                            <summary>Controls</summary>
                            <p data-tab-edit-hint className={`${styles.meta} ${styles.desktopHint}`}>Click a string to type · Insert adds a position · Drag column headers, then Delete · Arrow keys move.</p>
                            <p data-tab-edit-hint className={`${styles.meta} ${styles.touchHint}`}>Tap a string to type · Tap + to add · Hold a column header dot to delete.</p>
                        </details>
                    </div>}
                    onEdit={action => { cancelRead(); dispatch(action); }}
                    onDraftStatusChange={setDraftStatus}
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
