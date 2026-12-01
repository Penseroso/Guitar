import React, { useEffect, useRef, useState } from 'react';
import type { LibraryEntry } from '@/features/tab-analysis/library';
import type { tabProjectSnapshot } from '@/features/tab-analysis/project';
import type { TabAnalysisState } from '@/features/tab-analysis/state';
import styles from './tab-analysis.module.css';

interface Props {
    state: TabAnalysisState;
    entry: LibraryEntry | null;
    defaultName: string;
    canUseProject: () => boolean;
    onSaved: (entry: LibraryEntry) => void;
}

export function LibrarySaveControl({ state, entry, defaultName, canUseProject, onSaved }: Props) {
    const [naming, setNaming] = useState(false);
    const [conflictedEntry, setConflictedEntry] = useState<LibraryEntry>();
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState<{ entry: LibraryEntry; snapshot: ReturnType<typeof tabProjectSnapshot> } | null>(null);
    const group = useRef<HTMLSpanElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const input = useRef<HTMLInputElement>(null);
    const writing = useRef(false);
    const composing = useRef(false);
    const restoreFocus = useRef(false);
    const mounted = useRef(false);
    const conflicted = !!conflictedEntry && conflictedEntry.id === entry?.id && conflictedEntry.revision === entry.revision;

    // The reducer replaces edited fields. Compare the codec's own snapshot without serializing on every edit.
    const savedIsCurrent = saved && saved.entry.id === entry?.id && saved.entry.revision === entry.revision
        && Object.entries(saved.snapshot).every(([key, value]) => value === state[key as keyof typeof saved.snapshot]);

    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    useEffect(() => {
        if (naming) {
            input.current?.focus();
            input.current?.select();
        } else if (restoreFocus.current) {
            trigger.current?.focus({ preventScroll: true });
            restoreFocus.current = false;
        }
    }, [naming, conflicted]);

    function allowed() {
        return !writing.current && !composing.current && canUseProject();
    }

    function askName(copy: boolean) {
        if (!allowed()) return;
        const base = entry?.name || defaultName.trim() || 'Untitled';
        setName(copy ? base + ' copy' : base);
        setError('');
        setSaved(null);
        setNaming(true);
    }

    function cancel() {
        if (!allowed()) return;
        restoreFocus.current = true;
        setError('');
        setNaming(false);
    }

    async function save(title: string, expected?: LibraryEntry) {
        if (!title.trim() || !allowed()) return;
        writing.current = true;
        setBusy(true);
        setError('');
        setSaved(null);
        try {
            const [{ encodeTabProject, decodeTabProject, tabProjectSnapshot }, { saveLibraryProject, LibraryConflictError }] = await Promise.all([
                import('@/features/tab-analysis/project'), import('@/features/tab-analysis/library'),
            ]);
            const snapshot = tabProjectSnapshot(state);
            const text = encodeTabProject(state);
            decodeTabProject(text);
            let result: LibraryEntry;
            try {
                result = await saveLibraryProject(title.trim(), text, expected);
            } catch (cause) {
                if (cause instanceof LibraryConflictError) {
                    if (mounted.current) {
                        restoreFocus.current = !!group.current?.contains(document.activeElement);
                        setConflictedEntry(expected);
                    }
                    return;
                }
                throw cause;
            }
            onSaved(result);
            if (mounted.current) {
                restoreFocus.current = naming && !!group.current?.contains(document.activeElement);
                setConflictedEntry(undefined);
                setNaming(false);
                setSaved({ entry: result, snapshot });
            }
        } catch (cause) {
            if (mounted.current) {
                const detail = cause instanceof Error ? cause.message : '';
                setError(['Library save failed.', detail, 'Use Download file to keep a copy.'].filter(Boolean).join(' '));
            }
        } finally {
            writing.current = false;
            if (mounted.current) setBusy(false);
        }
    }

    function guardPointer(event: React.PointerEvent | React.MouseEvent) {
        if (composing.current || !canUseProject()) event.preventDefault();
    }

    return <span ref={group} className={styles.fileStatus} onPointerDownCapture={guardPointer} onMouseDownCapture={guardPointer}>
        {naming ? <>
            <label className={styles.libraryName}>Project name
                <input ref={input} value={name} readOnly={busy} onChange={event => setName(event.target.value)}
                    onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
                    onKeyDown={event => {
                        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing.current) return;
                        if (event.key === 'Enter') { event.preventDefault(); void save(name); }
                        if (event.key === 'Escape') { event.preventDefault(); cancel(); }
                    }}/>
            </label>
            <button type="button" className={styles.textAction} disabled={busy || !name.trim()} onClick={() => void save(name)}>Save</button>
            <button type="button" className={styles.textAction} disabled={busy} onClick={cancel}>Cancel</button>
        </> : conflicted ? <>
            <span role="alert" className={styles.meta}>The library copy changed or was deleted in another tab.</span>
            <button ref={trigger} type="button" className={styles.textAction} onClick={() => askName(true)}>Save as copy</button>
        </> : <button ref={trigger} type="button" className={styles.textAction} disabled={busy}
            onClick={() => entry ? void save(entry.name, entry) : askName(false)}>Save to library</button>}
        {savedIsCurrent && <span role="status" className={styles.meta}>Saved “{saved.entry.name}” to library.</span>}
        {error && <span role="alert" className={styles.error}>{error}</span>}
    </span>;
}
