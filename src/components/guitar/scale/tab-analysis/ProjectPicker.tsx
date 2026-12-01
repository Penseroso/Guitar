"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
    deleteLibraryProject, LibraryConflictError, listLibraryProjects, readLibraryProject, renameLibraryProject,
    type LibraryEntry,
} from '@/features/tab-analysis/library';
import type { TabProject } from '@/features/tab-analysis/project';
import styles from './project-picker.module.css';

type Props = {
    onClose: () => void;
    onOpen: (project: TabProject, name: string, entry: LibraryEntry | null) => void;
    onRename: (previous: LibraryEntry, next: LibraryEntry) => void;
    onDelete: (entry: LibraryEntry) => void;
    canUseProject: () => boolean;
};

type Page =
    | { kind: 'list' }
    | { kind: 'rename' | 'delete'; entry: LibraryEntry }
    | { kind: 'replace'; entry: LibraryEntry | null; name: string; project: TabProject };

const savedDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const message = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;

export function ProjectPicker({ onClose, onOpen, onRename, onDelete, canUseProject }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const fileButton = useRef<HTMLButtonElement>(null);
    const fileInput = useRef<HTMLInputElement>(null);
    const nameInput = useRef<HTMLInputElement>(null);
    const cancelButton = useRef<HTMLButtonElement>(null);
    const titleId = useId();
    const alive = useRef(false);
    const readRevision = useRef(0);
    const writing = useRef(false);
    const composing = useRef(false);
    const returnToEntry = useRef<string | null>(null);

    const [entries, setEntries] = useState<LibraryEntry[] | null>(null);
    const [listError, setListError] = useState('');
    const [page, setPage] = useState<Page>({ kind: 'list' });
    const [options, setOptions] = useState<string | null>(null);
    const [name, setName] = useState('');
    const [reading, setReading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useLayoutEffect(() => {
        const element = dialog.current!;
        const opener = document.activeElement;
        if (typeof element.showModal === 'function') element.showModal();
        else element.open = true;
        return () => {
            element.close?.();
            if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
        };
    }, []);

    useEffect(() => {
        alive.current = true;
        let cancelled = false;
        listLibraryProjects().then(result => {
            if (!cancelled) setEntries(result);
        }).catch(error => {
            if (!cancelled) setListError(message(error, 'The project library could not be opened.'));
        });
        return () => { cancelled = true; alive.current = false; };
    }, []);

    useLayoutEffect(() => {
        if (page.kind === 'rename') {
            nameInput.current?.focus();
            nameInput.current?.select();
        } else if (page.kind === 'list') {
            const row = Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>('[data-project-options]') ?? [])
                .find(button => button.dataset.projectOptions === returnToEntry.current);
            (row ?? fileButton.current)?.focus();
        } else cancelButton.current?.focus();
    }, [page]);

    function close() {
        if (writing.current || composing.current) return;
        readRevision.current++;
        onClose();
    }

    function cancelRead() {
        readRevision.current++;
        setReading(false);
        setError('');
    }

    function edit(kind: 'rename' | 'delete', entry: LibraryEntry) {
        cancelRead();
        setName(entry.name);
        setOptions(null);
        returnToEntry.current = entry.id;
        setPage({ kind, entry });
    }

    async function open(source: File | { id: string }) {
        if (writing.current || !canUseProject()) return;
        const revision = ++readRevision.current;
        setError('');
        setReading(true);
        setOptions(null);
        try {
            const { decodeTabProject, MAX_PROJECT_BYTES } = await import('@/features/tab-analysis/project');
            let entry: LibraryEntry | null = null;
            let name: string, text: string;
            if ('id' in source) {
                const saved = await readLibraryProject(source.id);
                entry = saved.entry;
                name = entry.name;
                text = saved.text;
            } else {
                if (source.size > MAX_PROJECT_BYTES) throw new Error('The project exceeds the 8 MB file limit.');
                name = source.name;
                text = await source.text();
            }
            if (!alive.current || revision !== readRevision.current) return;
            setPage({ kind: 'replace', name, entry, project: decodeTabProject(text) });
        } catch (error) {
            if (alive.current && revision === readRevision.current) setError(message(error, 'The project could not be opened.'));
        } finally {
            if (alive.current && revision === readRevision.current) setReading(false);
        }
    }

    async function applyEdit() {
        if ((page.kind !== 'rename' && page.kind !== 'delete') || writing.current || composing.current) return;
        const { entry } = page;
        if (!canUseProject()) return;
        writing.current = true;
        setSaving(true);
        setError('');
        try {
            if (page.kind === 'rename') {
                const next = await renameLibraryProject(entry, name.trim());
                onRename(entry, next);
            } else {
                await deleteLibraryProject(entry);
                onDelete(entry);
            }
        } catch (error) {
            if (!alive.current) return;
            setError(message(error, 'The library change could not be saved.'));
            if (!(error instanceof LibraryConflictError)) {
                writing.current = false;
                setSaving(false);
                return;
            }
        }
        try {
            const latest = await listLibraryProjects();
            if (alive.current) {
                setEntries(latest);
                setListError('');
            }
        } catch (error) {
            if (alive.current) {
                setEntries(null);
                setListError(message(error, 'The project list could not be read.'));
            }
        } finally {
            writing.current = false;
            if (alive.current) {
                setSaving(false);
                setPage({ kind: 'list' });
            }
        }
    }

    function cancelPage() {
        if (writing.current || composing.current) return;
        if (page.kind === 'rename' || page.kind === 'delete') {
            setError('');
            setPage({ kind: 'list' });
        } else close();
    }

    function keepCompositionFocus(event: React.MouseEvent | React.PointerEvent) {
        if (composing.current && event.target instanceof Element && event.target.closest('button')) event.preventDefault();
    }

    return <dialog ref={dialog} aria-labelledby={titleId} className={styles.dialog}
        onPointerDownCapture={keepCompositionFocus} onMouseDownCapture={keepCompositionFocus}
        onCancel={event => { event.preventDefault(); cancelPage(); }}>
        <div className={styles.header}>
            <h2 id={titleId}>{page.kind === 'rename' ? 'Rename project' : page.kind === 'delete' ? 'Delete project' : 'Open project'}</h2>
            <button type="button" className={styles.action} disabled={saving} onClick={close}>Close</button>
        </div>
        <input ref={fileInput} type="file" accept=".modus.json,.json,application/json" hidden aria-label="Open a THE MODUS project file"
            onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void open(file);
            }} />
        {page.kind === 'list' && <>
            <div className={styles.sectionHeading}><h3>In this browser</h3>
                <button type="button" ref={fileButton} className={styles.action} onClick={() => {
                    if (!canUseProject()) return;
                    cancelRead();
                    setOptions(null);
                    fileInput.current?.click();
                }}>Open file…</button>
            </div>
            {listError ? <p role="alert" className={styles.error}>{listError}</p>
                : !entries ? <p role="status" className={styles.meta}>Loading projects…</p>
                : entries.length === 0 ? <p className={styles.meta}>No saved projects yet.</p>
                : <ul className={styles.list} aria-label="Saved projects">{entries.map(entry => <li key={entry.id}>
                    <div className={styles.row}>
                        <button type="button" className={styles.project} aria-label={`Open ${entry.name}`} onClick={() => void open({ id: entry.id })}>
                            <span>{entry.name}</span>
                            <time dateTime={new Date(entry.updatedAt).toISOString()}>{savedDate.format(entry.updatedAt)}</time>
                        </button>
                        <button type="button" className={styles.more} aria-label={`Options for ${entry.name}`} data-project-options={entry.id}
                            aria-expanded={options === entry.id} onClick={() => {
                                cancelRead();
                                setOptions(options === entry.id ? null : entry.id);
                            }}><span aria-hidden="true">•••</span></button>
                    </div>
                    {options === entry.id && <div className={styles.rowActions}>
                        <button type="button" className={styles.action} onClick={() => edit('rename', entry)}>Rename</button>
                        <button type="button" className={styles.action} onClick={() => edit('delete', entry)}>Delete</button>
                    </div>}
                </li>)}</ul>}
            {reading && <p className={styles.meta} role="status">Reading project…</p>}
        </>}
        {page.kind === 'replace' && <>
            <h3 className={styles.name}>{page.name}</h3>
            <p className={styles.meta}>Opening this project replaces the current score and its undo history.</p>
            <div className={styles.buttons}>
                <button type="button" className={styles.action} onClick={() => {
                    if (canUseProject()) onOpen(page.project, page.name, page.entry);
                }}>Replace current project</button>
                <button type="button" className={styles.action} ref={cancelButton} onClick={close}>Cancel</button>
            </div>
        </>}
        {page.kind === 'rename' && <form onSubmit={event => { event.preventDefault(); void applyEdit(); }}>
            <label className={styles.field}>Project name
                <input ref={nameInput} value={name} disabled={saving} required onChange={event => setName(event.target.value)}
                    onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
                    onKeyDown={event => { if ((composing.current || event.nativeEvent.isComposing) && event.key === 'Enter') event.preventDefault(); }} />
            </label>
            <div className={styles.buttons}>
                <button type="submit" className={styles.action} disabled={saving || !name.trim()}>Save name</button>
                <button type="button" className={styles.action} disabled={saving} onClick={cancelPage}>Cancel</button>
            </div>
        </form>}
        {page.kind === 'delete' && <>
            <p className={styles.name}>Delete “{page.entry.name}” from this browser?</p>
            <div className={styles.buttons}>
                <button type="button" className={styles.action} disabled={saving} onClick={() => void applyEdit()}>Delete project</button>
                <button type="button" className={styles.action} ref={cancelButton} disabled={saving} onClick={cancelPage}>Cancel</button>
            </div>
        </>}
        {error && <p role="alert" className={styles.error}>{error}</p>}
    </dialog>;
}
