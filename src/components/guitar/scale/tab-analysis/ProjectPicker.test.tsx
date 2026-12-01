// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
    LibraryConflictError, listLibraryProjects, readLibraryProject, renameLibraryProject, type LibraryEntry,
} from '@/features/tab-analysis/library';
import { encodeTabProject } from '@/features/tab-analysis/project';
import { createTabAnalysisState } from '@/features/tab-analysis/state';
import { ProjectPicker } from './ProjectPicker';

vi.mock('@/features/tab-analysis/library', async importOriginal => ({
    ...await importOriginal<typeof import('@/features/tab-analysis/library')>(),
    listLibraryProjects: vi.fn(), readLibraryProject: vi.fn(), renameLibraryProject: vi.fn(),
}));

const first: LibraryEntry = { id: 'first', name: 'First score', updatedAt: 100, revision: 1 };
const second: LibraryEntry = { ...first, id: 'second', name: 'Second score' };

function setup() {
    const props = { onClose: vi.fn(), onOpen: vi.fn(), onRename: vi.fn(), onDelete: vi.fn(), canUseProject: vi.fn(() => true) };
    vi.mocked(listLibraryProjects).mockResolvedValue([first, second]);
    render(<ProjectPicker {...props} />);
    return props;
}

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('opens only the latest validated choice, even if a previous read returns late or the guard changes', async () => {
    const props = setup();
    let finish!: (value: { entry: LibraryEntry; text: string }) => void;
    vi.mocked(readLibraryProject)
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockResolvedValueOnce({ entry: second, text: encodeTabProject(createTabAnalysisState()) });

    fireEvent.click(await screen.findByRole('button', { name: 'Open First score' }));
    await waitFor(() => expect(readLibraryProject).toHaveBeenCalledWith(first.id));
    fireEvent.click(screen.getByRole('button', { name: 'Open Second score' }));
    const confirm = await screen.findByRole('button', { name: 'Replace current project' });
    await act(async () => finish({ entry: first, text: '{}' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Second score' })).toBeTruthy();
    expect(props.onOpen).not.toHaveBeenCalled();
    props.canUseProject.mockReturnValue(false);
    fireEvent.click(confirm);
    expect(props.onOpen).not.toHaveBeenCalled();
    props.canUseProject.mockReturnValue(true);
    fireEvent.click(confirm);
    expect(props.onOpen).toHaveBeenCalledWith(expect.anything(), second.name, second);
});

it('protects name composition and refreshes options after a concurrent rename', async () => {
    const props = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Options for First score' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const input = screen.getByRole('textbox', { name: 'Project name' });
    fireEvent.compositionStart(input);
    const save = screen.getByRole('button', { name: 'Save name' });
    expect(fireEvent.pointerDown(save)).toBe(false);
    fireEvent.click(save);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(props.onClose).not.toHaveBeenCalled();
    expect(renameLibraryProject).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    const newer = { ...first, revision: 2, name: 'Other name' };
    vi.mocked(renameLibraryProject).mockRejectedValueOnce(new LibraryConflictError());
    vi.mocked(listLibraryProjects).mockResolvedValueOnce([newer, second]);
    fireEvent.change(input, { target: { value: 'My edit' } });
    fireEvent.click(save);
    expect(await screen.findByRole('button', { name: 'Open Other name' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('another tab');
    expect(renameLibraryProject).toHaveBeenCalledWith(first, 'My edit');
    expect(props.onRename).not.toHaveBeenCalled();
});
