// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ClientApp from './ClientApp';
import { createScaleRef } from '@/domain/scale/scale-ref';
import { getScalePresentationName } from '@/domain/scale/scaleSelector';
import { createTabAnalysisState } from '@/features/tab-analysis/state';
import { encodeTabProject } from '@/features/tab-analysis/project';
import { TAB_EXAMPLE } from '@/domain/tab/types';
import type { ScaleModeWorkspace } from './scale/ScaleModeWorkspace';
import type { ChordModeWorkspace } from './chord/ChordModeWorkspace';
import type { HarmonyModeWorkspace } from './harmony/HarmonyModeWorkspace';

// Exercise the real ClientApp ownership, tab reducer, input, parser, and analysis UI.
// Only unrelated exploration/voicing workspaces are replaced with small prop probes.
vi.mock('./chord/useChordExploration', () => ({ useChordExploration: () => ({ selected: null, selectionStale: false }) }));
vi.mock('./chord/ChordExplorationPanel', () => ({ ChordExplorationPanel: () => null }));
vi.mock('./chord/reverse/ReverseChordPanel', () => ({ ReverseChordPanel: () => null }));
vi.mock('./scale/ScaleModeWorkspace', () => ({
    ScaleModeWorkspace: (props: React.ComponentProps<typeof ScaleModeWorkspace>) => <section aria-label="Scale explorer probe">
        <output data-testid="explored-scale">{JSON.stringify(props.scaleRef)}</output>
        <button onClick={() => props.onScaleChange('Diatonic Modes', 'Dorian')}>Explore Dorian</button>
        <button onClick={() => props.onKeyChange(2)}>Explore tonic D</button>
    </section>,
}));
vi.mock('./chord/ChordModeWorkspace', () => ({
    ChordModeWorkspace: (props: React.ComponentProps<typeof ChordModeWorkspace>) => <section>
        <output data-testid="chord-root">{props.root}</output>
        <button onClick={() => props.onRootChange(4)}>Chord root E</button>
    </section>,
}));
vi.mock('./harmony/HarmonyModeWorkspace', () => ({
    HarmonyModeWorkspace: (props: React.ComponentProps<typeof HarmonyModeWorkspace>) => <section>
        <output data-testid="harmony-query">{JSON.stringify(props.query)}</output>
        <button onClick={() => props.onQueryChange({ ...props.query, frame: { ...props.query.frame, tonic: 'G', mode: 'minor' } })}>Harmony G minor</button>
        <button onClick={() => props.onOpenScale(createScaleRef('Diatonic Modes', 'Aeolian', 9))}>Open local collection in Scale</button>
    </section>,
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const tab = () => within(screen.getByRole('region', { name: 'Tab analysis workspace' }));
const contextSummary = () => tab().getByText('Context').closest('summary')!;
const snapshot = (id: string) => JSON.parse(screen.getByTestId(id).textContent!);
async function openContext() {
    const summary = contextSummary();
    if (!summary.parentElement!.hasAttribute('open')) fireEvent.click(summary);
    await waitFor(() => expect(summary.parentElement!.hasAttribute('open')).toBe(true));
}
function enterSource(source = TAB_EXAMPLE) {
    click('Import TAB…');
    fireEvent.change(tab().getByRole('textbox', { name: 'Paste TAB' }), { target: { value: source } });
    click('Import tab');
    expect(tab().getByRole('heading', { name: 'Your tab' })).toBeTruthy();
}

describe('ClientApp tab analysis ownership boundary', () => {
    it('keeps an unfinished fret on the score until the player corrects or cancels it', () => {
        render(<ClientApp />);
        click('TAB');
        click('Write TAB');
        const input = tab().getByRole('textbox', { name: 'Fret for string 1, onset 1' });
        fireEvent.change(input, { target: { value: '37' } });
        click('Scale');
        expect(tab().getByDisplayValue('37')).toBe(input);
        fireEvent.keyDown(input, { key: 'Escape' });
        click('Scale');
        expect(screen.getByTestId('explored-scale')).toBeTruthy();
    });

    it('offers direct fret entry, protects replacements and restores a score after trying an analyzed example', () => {
        render(<ClientApp />);
        const navigation = within(screen.getByRole('navigation', { name: 'Workspace mode' }));
        fireEvent.click(navigation.getByRole('button', { name: 'TAB' }));
        expect(document.title).toBe('TAB — THE MODUS');
        click('Write TAB');
        const input = tab().getByRole('textbox', { name: 'Fret for string 1, onset 1' });
        fireEvent.change(input, { target: { value: '12' } });
        fireEvent.blur(input);
        click('Try an example');
        expect(screen.getByRole('dialog', { name: /Replace your TAB/ })).toBeTruthy();
        click('Cancel');
        expect(tab().getByRole('button', { name: 'String 1, onset 1, fret 12' })).toBeTruthy();
        click('Try an example');
        click('Replace TAB');
        expect(tab().getByRole('status', { name: 'Analysis status' }).textContent).toContain('Analyzed whole score');
        click('Undo');
        expect(tab().getByRole('button', { name: 'String 1, onset 1, fret 12' })).toBeTruthy();
        click('Scale');
        expect(document.title).toBe('THE MODUS');
    });

    it('opens a project from each explorer and replaces the score only after confirmation', async () => {
        render(<ClientApp />);
        const choose = () => screen.getByLabelText('Open a THE MODUS project file');
        click('Open project');
        fireEvent.change(choose(), { target: { files: [] } });
        click('Close');
        expect(screen.getByTestId('explored-scale')).toBeTruthy();
        click('Harmony');
        expect(screen.getByRole('button', { name: 'Open project' })).toBeTruthy();
        click('Chord');
        click('Open project');
        const file = new File(['project'], 'exercise.modus.json');
        Object.defineProperty(file, 'text', { value: async () => encodeTabProject({ ...createTabAnalysisState(), documentName: 'Exercise' }) });
        fireEvent.change(choose(), { target: { files: [file] } });
        const replace = await screen.findByRole('button', { name: 'Replace current project' });
        expect(screen.getByTestId('chord-root')).toBeTruthy();
        expect(screen.queryByRole('region', { name: 'Tab analysis workspace' })).toBeNull();
        fireEvent.click(replace);
        expect(tab().getByText(/Exercise · 1 bar · 1 position/)).toBeTruthy();
    });

    it('retains the parsed tab, selected onset, source, and analysis context across Chord and Harmony', async () => {
        render(<ClientApp />);
        click('Explore Dorian');
        click('Explore tonic D');
        click('TAB');
        await openContext();
        click(`Use explored D ${getScalePresentationName('Dorian')}`);
        fireEvent.change(tab().getByRole('slider', { name: 'Capo fret' }), { target: { value: '2' } });
        const source = `Retained excerpt\n${TAB_EXAMPLE}`;
        enterSource(source);
        fireEvent.click(tab().getByRole('button', { name: /^Onset 2, bar 1:/ }));
        click('Set a key');
        click('Analyze');
        click('Read TAB patterns');
        const beforeSummary = contextSummary().textContent;
        const beforeStatus = tab().getByRole('status', { name: 'Analysis status' }).textContent;

        click('Chord');
        expect(screen.getByTestId('chord-root').textContent).toBe('0');
        click('Chord root E');
        click('Harmony');
        click('Harmony G minor');
        const harmonyBefore = snapshot('harmony-query');
        click('TAB');

        expect(screen.getByRole('button', { name: 'TAB', pressed: true })).toBeTruthy();
        expect(contextSummary().textContent).toBe(beforeSummary);
        expect(tab().getByRole('button', { name: /^Onset 2, bar 1:/ }).getAttribute('aria-pressed')).toBe('true');
        expect(tab().getByRole('status', { name: 'Analysis status' }).textContent).toBe(beforeStatus);
        expect(tab().queryByRole('region', { name: 'Selected passage analysis' })).toBeNull();
        await openContext();
        expect(tab().getByRole('button', { name: 'Clear key' })).toBeTruthy();
        click('Import TAB…');
        expect((tab().getByRole('textbox', { name: 'Paste TAB' }) as HTMLTextAreaElement).value).toBe(source);

        click('Chord');
        expect(screen.getByTestId('chord-root').textContent).toBe('4');
        click('Harmony');
        expect(snapshot('harmony-query')).toEqual(harmonyBefore);
    });

    it('copies the explored scale only when explicitly adopted and keeps later exploration independent', async () => {
        render(<ClientApp />);
        const original = snapshot('explored-scale');
        click('TAB');
        expect(contextSummary().textContent).toContain('StandardCapo 0');
        await openContext();
        click(`Use explored C ${getScalePresentationName('Ionian')}`);
        enterSource();
        click('Analyze');
        click('Read TAB patterns');
        const adoptedSummary = contextSummary().textContent;
        const adoptedStatus = tab().getByRole('status', { name: 'Analysis status' }).textContent;
        click('Scale');
        expect(snapshot('explored-scale')).toEqual(original);
        click('Explore Dorian');
        click('Explore tonic D');
        const laterExploration = snapshot('explored-scale');
        expect(laterExploration).not.toEqual(original);
        click('TAB');
        expect(contextSummary().textContent).toBe(adoptedSummary);
        expect(tab().getByRole('status', { name: 'Analysis status' }).textContent).toBe(adoptedStatus);
        await openContext();
        click(`Use explored D ${getScalePresentationName('Dorian')}`);
        expect(contextSummary().textContent).toContain(`D ${getScalePresentationName('Dorian')}`);
        click('Clear scale');
        click('Scale');
        expect(snapshot('explored-scale')).toEqual(laterExploration);
    });

    it('opens an explicit Harmony collection in Explore even when Analyze was last active', async () => {
        render(<ClientApp />);
        click('TAB');
        await openContext();
        click(`Use explored C ${getScalePresentationName('Ionian')}`);
        enterSource();
        fireEvent.click(tab().getByRole('button', { name: /^Onset 3, bar 1:/ }));
        const summaryBefore = contextSummary().textContent;
        click('Harmony');
        click('Open local collection in Scale');
        expect(screen.getByRole('button', { name: 'Scale', pressed: true })).toBeTruthy();
        expect(snapshot('explored-scale')).toEqual(createScaleRef('Diatonic Modes', 'Aeolian', 9));
        expect(screen.queryByRole('region', { name: 'Tab analysis workspace' })).toBeNull();
        click('TAB');
        expect(contextSummary().textContent).toBe(summaryBefore);
        expect(tab().getByRole('button', { name: /^Onset 3, bar 1:/ }).getAttribute('aria-pressed')).toBe('true');
        click('Import TAB…');
        expect((tab().getByRole('textbox', { name: 'Paste TAB' }) as HTMLTextAreaElement).value).toBe(TAB_EXAMPLE);
    });
});
