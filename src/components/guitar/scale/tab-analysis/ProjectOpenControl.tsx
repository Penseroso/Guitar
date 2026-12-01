"use client";

import { useState, type Dispatch } from 'react';
import type { LibraryEntry } from '@/features/tab-analysis/library';
import type { TabProject } from '@/features/tab-analysis/project';
import type { TabAnalysisAction } from '@/features/tab-analysis/state';
import { ProjectPicker } from './ProjectPicker';

export type OpenTabProject = (project: TabProject, name: string, entry: LibraryEntry | null) => void;

export function ProjectOpenControl({ className, canUseProject, onOpen, dispatch }: {
    className: string;
    canUseProject: () => boolean;
    onOpen: OpenTabProject;
    dispatch: Dispatch<TabAnalysisAction>;
}) {
    const [open, setOpen] = useState(false);
    return <>
        <button type="button" className={className} aria-haspopup="dialog" aria-expanded={open}
            onPointerDown={event => { if (!canUseProject()) event.preventDefault(); }}
            onClick={() => { if (canUseProject()) setOpen(true); }}>Open project</button>
        {open && <ProjectPicker onClose={() => setOpen(false)} canUseProject={canUseProject}
            onOpen={(project, name, entry) => { setOpen(false); onOpen(project, name, entry); }}
            onRename={(previous, entry) => dispatch({ type: 'library-renamed', previous, entry })}
            onDelete={entry => dispatch({ type: 'library-deleted', id: entry.id })} />}
    </>;
}
