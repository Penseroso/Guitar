// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryConflictError, saveLibraryProject, type LibraryEntry } from '@/features/tab-analysis/library';
import { decodeTabProject } from '@/features/tab-analysis/project';
import { createTabAnalysisState, reduceTabAnalysis } from '@/features/tab-analysis/state';
import { LibrarySaveControl } from './LibrarySaveControl';

vi.mock('@/features/tab-analysis/library', async importOriginal => ({
    ...await importOriginal<typeof import('@/features/tab-analysis/library')>(),
    saveLibraryProject: vi.fn(),
}));

const save = vi.mocked(saveLibraryProject);
const study: LibraryEntry = { id: 'one', revision: 1, updatedAt: 100, name: 'Study' };

function props() {
    return { state: createTabAnalysisState(), defaultName: 'Study', entry: null,
        canUseProject: vi.fn(() => true), onSaved: vi.fn() };
}

function click(label: string) { fireEvent.click(screen.getByRole('button', { name: label })); }

afterEach(() => { cleanup(); save.mockReset(); });

describe('saving a score to the library', () => {
    it('saves once after explicit naming and updates the associated revision on the next save', async () => {
        let finish!: (entry: LibraryEntry) => void;
        save.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const config = props();
        const view = render(<LibrarySaveControl {...config}/>);
        click('Save to library');
        const name = screen.getByRole('textbox', { name: 'Project name' });
        expect(document.activeElement).toBe(name);
        expect((name as HTMLInputElement).value).toBe('Study');
        expect(save).not.toHaveBeenCalled();
        fireEvent.keyDown(name, { key: 'Enter' });
        click('Save');
        await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
        expect(config.onSaved).not.toHaveBeenCalled();
        expect(screen.queryByRole('status')).toBeNull();
        expect(decodeTabProject(save.mock.calls[0][1]).document).toEqual(config.state.document);
        await act(async () => finish(study));
        expect(config.onSaved).toHaveBeenCalledWith(study);
        view.rerender(<LibrarySaveControl {...config} entry={study}/>);
        expect(screen.getByRole('status').textContent).toContain('Saved “Study”');
        save.mockResolvedValueOnce({ ...study, revision: 2 });
        click('Save to library');
        await waitFor(() => expect(save).toHaveBeenLastCalledWith('Study', expect.any(String), study));
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('shows confirmation only while the working score and analysis match the committed snapshot', async () => {
        const config = props();
        const view = render(<LibrarySaveControl {...config} entry={study}/>);
        const updated = { ...study, revision: 2 };
        save.mockResolvedValueOnce(updated);
        click('Save to library');
        await waitFor(() => expect(config.onSaved).toHaveBeenCalledWith(updated));
        const show = (state: typeof config.state) => view.rerender(<LibrarySaveControl {...config} state={state} entry={updated}/>);
        show({ ...config.state, editorOpen: true });
        expect(screen.getByRole('status').textContent).toContain('Saved');
        show(reduceTabAnalysis(config.state, { type: 'set-frame', frame: { tonic: 'D', mode: 'minor', lens: 'jazz-pop' } }));
        expect(screen.queryByRole('status')).toBeNull();
        show(reduceTabAnalysis(config.state, { type: 'set-fret', ...config.state.activeCell!, fret: 5 }));
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('keeps a mid-save edit visibly unsaved after the original snapshot commits', async () => {
        let finish!: (entry: LibraryEntry) => void;
        save.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const config = props();
        const view = render(<LibrarySaveControl {...config} entry={study}/>);
        click('Save to library');
        await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
        const edited = reduceTabAnalysis(config.state, { type: 'set-fret', ...config.state.activeCell!, fret: 5 });
        view.rerender(<LibrarySaveControl {...config} state={edited} entry={study}/>);
        const updated = { ...study, revision: 2 };
        await act(async () => finish(updated));
        expect(config.onSaved).toHaveBeenCalledWith(updated);
        view.rerender(<LibrarySaveControl {...config} state={edited} entry={updated}/>);
        expect(screen.queryByRole('status')).toBeNull();
        expect(decodeTabProject(save.mock.calls[0][1]).document).toEqual(config.state.document);
    });

    it('finishes the requested snapshot if the user switches workspaces during storage', async () => {
        let finish!: (entry: LibraryEntry) => void;
        save.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const config = props();
        const view = render(<LibrarySaveControl {...config} entry={study}/>);
        click('Save to library');
        await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
        view.unmount();
        const updated = { ...study, revision: 2 };
        await act(async () => finish(updated));
        expect(config.onSaved).toHaveBeenCalledWith(updated);
    });

    it('offers a separately named copy of the current working score after a conflict', async () => {
        save.mockRejectedValueOnce(new LibraryConflictError());
        const config = props();
        const view = render(<LibrarySaveControl {...config} entry={study}/>);
        click('Save to library');
        await screen.findByRole('button', { name: 'Save as copy' });
        expect(config.onSaved).not.toHaveBeenCalled();
        view.rerender(<LibrarySaveControl {...config} state={{ ...config.state, documentName: 'Further edits' }} entry={study}/>);
        click('Save as copy');
        expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Study copy');
        const copy = { ...study, id: 'two', name: 'Study copy' };
        save.mockResolvedValueOnce(copy);
        click('Save');
        await waitFor(() => expect(config.onSaved).toHaveBeenCalledWith(copy));
        const [name, text, expected] = save.mock.calls[1];
        expect(name).toBe('Study copy');
        expect(expected).toBeUndefined();
        expect(decodeTabProject(text).documentName).toBe('Further edits');
    });

    it('preserves pending editor inputs and composition, including pointer and keyboard activation', () => {
        const config = props();
        config.canUseProject.mockReturnValue(false);
        render(<LibrarySaveControl {...config}/>);
        const open = screen.getByRole('button', { name: 'Save to library' });
        expect(fireEvent.pointerDown(open)).toBe(false);
        expect(fireEvent.mouseDown(open)).toBe(false);
        click('Save to library');
        expect(screen.queryByRole('textbox')).toBeNull();
        config.canUseProject.mockReturnValue(true);
        click('Save to library');
        const name = screen.getByRole('textbox');
        fireEvent.compositionStart(name);
        fireEvent.keyDown(name, { key: 'Enter', isComposing: true });
        const button = screen.getByRole('button', { name: 'Save' });
        expect(fireEvent.pointerDown(button)).toBe(false);
        fireEvent.click(button);
        fireEvent.keyDown(name, { key: 'Escape' });
        expect(screen.getByRole('textbox')).toBe(name);
        expect(save).not.toHaveBeenCalled();
        fireEvent.compositionEnd(name);
        fireEvent.keyDown(name, { key: 'Escape' });
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save to library' }));
    });

    it('retains the typed name and offers file backup when persistence fails', async () => {
        save.mockRejectedValueOnce(new Error('Browser storage is full.'));
        const config = props();
        render(<LibrarySaveControl {...config}/>);
        click('Save to library');
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My part' } });
        click('Save');
        const alert = (await screen.findByRole('alert')).textContent;
        expect(alert).toContain('Browser storage is full.');
        expect(alert?.match(/download/gi)).toHaveLength(1);
        expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('My part');
        expect(config.onSaved).not.toHaveBeenCalled();
        expect(screen.queryByRole('status')).toBeNull();
    });
});
