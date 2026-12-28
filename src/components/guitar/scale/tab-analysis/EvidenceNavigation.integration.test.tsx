// @vitest-environment jsdom
import React, { useReducer } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createScaleRef } from '@/domain/scale/scale-ref';
import { createEmptyTabDocument, setTabBeatOffset, setTabDuration, setTabFret, setTabMeter } from '@/domain/tab/editing';
import type { SuppliedTabChord } from '@/domain/tab/supplied-harmony';
import type { TabDocument } from '@/domain/tab/types';
import { createTabAnalysisState, reduceTabAnalysis, type TabAnalysisState } from '@/features/tab-analysis/state';
import { TabAnalysisWorkspace } from './TabAnalysisWorkspace';

afterEach(cleanup);
const scale = createScaleRef('Diatonic Modes', 'Ionian', 0);
const f = (numerator: number) => ({ numerator, denominator: 1 });
function repeatedPitchFixture() {
    let document = createEmptyTabDocument(4);
    // The repeated concert pitches are on other strings and outside the supplied progression.
    for (const [index, string, fret, id] of [[0, 1, 0, 'source-B'], [1, 1, 1, 'source-C'],
        [2, 2, 4, 'duplicate-B'], [3, 2, 5, 'duplicate-C']] as const) {
        document = setTabFret(document, document.moments[index].id, string, fret, id);
    }
    return document;
}
function carryInFixture() {
    let document = setTabMeter(createEmptyTabDocument(2, 2), { numerator: 4, denominator: 4 });
    for (const [index, string, fret, duration, id] of [[0, 1, 0, 6, 'earlier-B'], [1, 2, 4, 1, 'later-B']] as const) {
        const momentId = document.moments[index].id;
        document = setTabFret(document, momentId, string, fret, id);
        document = setTabBeatOffset(document, momentId, f(0));
        document = setTabDuration(document, momentId, string, f(duration));
    }
    return document;
}
function initialState(document: TabDocument, withHarmony: boolean): TabAnalysisState {
    const base = createTabAnalysisState();
    const suppliedHarmony: SuppliedTabChord[] = withHarmony ? [
        { id: 'provided-G7', scoreId: base.scoreId, chord: { root: 'G', chordId: 'dominant-7' },
            binding: { kind: 'positions', firstId: document.moments[0].id, lastId: document.moments[0].id } },
        { id: 'provided-C', scoreId: base.scoreId, chord: { root: 'C', chordId: 'major' },
            binding: { kind: 'positions', firstId: document.moments[1].id, lastId: document.moments[1].id } },
    ] : [];
    return { ...base, document, suppliedHarmony, nextId: 100,
        selection: withHarmony ? { start: 0, end: 1 } : { start: 1, end: 1 },
        activeCell: { momentId: document.moments.at(-1)!.id, string: 2 },
        context: { scale: null, chord: null, frame: { tonic: 'C', mode: 'major', lens: 'jazz-pop' } } };
}
function Harness({ initial = repeatedPitchFixture(), withHarmony = true, fresh = false, withoutFrame = false, suppliedChords }: {
    initial?: TabDocument; withHarmony?: boolean; fresh?: boolean; withoutFrame?: boolean; suppliedChords?: SuppliedTabChord[];
}) {
    const [state, dispatch] = useReducer(reduceTabAnalysis, undefined, () => {
        const state = fresh ? createTabAnalysisState() : initialState(initial, withHarmony);
        return { ...state, suppliedHarmony: suppliedChords ?? state.suppliedHarmony,
            context: withoutFrame ? { ...state.context, frame: null } : state.context };
    });
    return <>
        <TabAnalysisWorkspace state={state} dispatch={dispatch} exploredScale={scale}/>
        <button onClick={() => dispatch({ type: 'delete-moment', momentId: initial.moments[0].id })}>Delete evidence source</button>
        <button onClick={() => dispatch({ type: 'remove-supplied-chord', id: 'provided-G7', scoreId: state.scoreId })}>Delete evidence chord</button>
        <button onClick={() => dispatch({ type: 'undo' })}>Undo fixture</button>
        <button onClick={() => dispatch({ type: 'redo' })}>Redo fixture</button>
        <output data-testid="evidence-state">{JSON.stringify({ document: state.document, selection: state.selection,
            activeCell: state.activeCell, past: state.past, future: state.future, suppliedHarmony: state.suppliedHarmony,
            scoreId: state.scoreId, originsRevision: state.originsRevision, context: state.context, analysisStatus: state.analysisStatus })}</output>
    </>;
}
const state = () => JSON.parse(screen.getByTestId('evidence-state').textContent!);
const cell = (position: number, string: number) => screen.getByRole('button', { name: new RegExp(`^String ${string}, onset ${position},`) });
const evidenceCells = () => [...document.querySelectorAll('[role="gridcell"][data-evidence="true"]')];
const evidenceHeaders = () => [...document.querySelectorAll('[data-column-header][data-evidence="true"]')];
const revealIn = (element: HTMLElement) => within(element).getByRole('button', { name: /^Show on tab/ });
const movement = () => screen.getByRole('button', { name: 'Show on tab: B3 to C4' });
const melodyNotes = () => within(screen.getByRole('list', { name: 'Selected melody notes' }))
    .getAllByRole('button', { name: /^Show on tab: .+, position \d+, string \d+$/ });
const start = () => screen.getByRole('textbox', { name: 'Start numerator' }) as HTMLInputElement;
const edit = () => screen.getByRole('button', { name: /^Edit position 4,/ });
async function openMelody(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'More tools' }));
    await user.click(screen.getByRole('button', { name: /^Read with my chords/ }));
    await user.click(screen.getByRole('button', { name: 'Use single-note range' }));
}
function choosePicker(label: string, value: string) {
    const picker = screen.getByRole('spinbutton', { name: label });
    fireEvent.keyDown(picker, { key: 'Home' });
    for (let index = 0; index < 80 && picker.getAttribute('aria-valuetext') !== value; index++) {
        fireEvent.keyDown(picker, { key: 'ArrowRight' });
    }
    expect(picker.getAttribute('aria-valuetext')).toBe(value);
}

describe('reading evidence navigation through the canonical TAB workspace', () => {
    it('adopts an exact match at its original position with one undo, independently of the cursor', async () => {
        const user = userEvent.setup();
        let score = createEmptyTabDocument(3);
        const position = score.moments[0].id;
        [1, 0, 0, 0, 2, 3].forEach((fret, string) => { score = setTabFret(score, position, string, fret, `note-${string}`); });
        render(<Harness initial={score} withHarmony={false}/>);
        const before = state();
        await user.click(screen.getByRole('button', { name: 'More tools' }));
        await user.click(screen.getByRole('button', { name: 'Analyze TAB' }));
        await user.click(screen.getByRole('button', { name: 'G7, chord annotation' }));
        expect(screen.getByRole('dialog', { name: 'Chord at position 1' })).toBeTruthy();
        expect(state().suppliedHarmony).toEqual([]);
        await user.click(screen.getByRole('button', { name: 'Use G7 at position 1' }));
        expect(state().suppliedHarmony).toMatchObject([{ chord: { root: 'G', chordId: 'dominant-7' },
            binding: { firstId: position, lastId: position } }]);
        expect(state().selection).toEqual(before.selection);
        expect(state().activeCell).toEqual(before.activeCell);
        expect(state().document).toEqual(before.document);
        await user.click(screen.getByRole('button', { name: 'Undo fixture' }));
        expect(state().suppliedHarmony).toEqual([]);
        await user.click(screen.getByRole('button', { name: 'Redo fixture' }));
        expect(screen.getByRole('button', { name: 'G7, supplied chord' })).toBeTruthy();
    });

    it('names and renames over the frets, previews an outside note and never applies IME or canceled text', async () => {
        const user = userEvent.setup();
        let score = createEmptyTabDocument(2);
        const position = score.moments[1].id;
        [1, 0, 0, 0, 2, 3].forEach((fret, string) => { score = setTabFret(score, position, string, fret, `note-${string}`); });
        render(<Harness initial={score} withHarmony={false}/>);
        const before = state();
        await user.click(screen.getByRole('button', { name: 'Name chord at position 2' }));
        const field = screen.getByRole('textbox', { name: 'Chord name' });
        await user.type(field, 'g');
        expect(screen.getByRole('dialog').textContent).toContain('F · ♭7');
        expect(evidenceCells()).toEqual([cell(2, 1).closest('[role="gridcell"]')]);
        fireEvent.compositionStart(field);
        fireEvent.keyDown(field, { key: 'Enter' }); fireEvent.keyDown(field, { key: 'Escape' });
        expect(screen.getByRole('dialog')).toBeTruthy(); expect(state()).toEqual(before);
        fireEvent.compositionEnd(field);
        await user.keyboard('{Enter}');
        const suppliedId = state().suppliedHarmony[0].id;
        await user.click(screen.getByRole('button', { name: 'G, supplied chord' }));
        await user.clear(screen.getByRole('textbox', { name: 'Chord name' }));
        await user.keyboard('g7{Escape}');
        expect(state().suppliedHarmony[0].chord.chordId).toBe('major');
        await user.click(screen.getByRole('button', { name: 'G, supplied chord' }));
        await user.clear(screen.getByRole('textbox', { name: 'Chord name' })); await user.keyboard('g7{Enter}');
        expect(state().suppliedHarmony).toMatchObject([{ id: suppliedId, chord: { root: 'G', chordId: 'dominant-7' } }]);
        expect(evidenceCells()).toEqual([]);
        const afterRename = state();
        await user.click(screen.getByRole('button', { name: 'G7, supplied chord' })); await user.keyboard('{Enter}');
        expect(state()).toEqual(afterRename);
    });
    it('places chord roles on the original frets only, including separate strings with the same pitch', async () => {
        const user = userEvent.setup();
        let score = repeatedPitchFixture();
        const first = score.moments[0].id;
        score = setTabFret(score, first, 2, 4, 'second-B');
        score = setTabFret(score, first, 0, 2, 'outside-F-sharp');
        render(<Harness initial={score}/>);
        await user.click(screen.getByRole('button', { name: 'G7, supplied chord' }));
        await user.click(screen.getByRole('button', { name: 'Chord reading' }));
        const before = state();
        for (const string of [2, 3]) {
            expect(cell(1, string).getAttribute('aria-label')).toMatch(/B3.*G7.*3/);
            expect(cell(1, string).closest('[role="gridcell"]')!.textContent).toContain('3');
        }
        expect(cell(1, 1).getAttribute('aria-label')).toMatch(/outside/i);
        expect(cell(3, 3).getAttribute('aria-label')).not.toContain('G7');
        expect(state()).toEqual(before);
        await user.click(screen.getByRole('button', { name: 'Delete evidence chord' }));
        expect(cell(1, 2).getAttribute('aria-label')).not.toContain('G7');
    });

    it('updates chord spelling and degree labels when a different supplied formula is selected', async () => {
        const user = userEvent.setup();
        let score = createEmptyTabDocument(3);
        const chords = ['minor', 'dominant-7', 'major-7'].map((chordId, index) => {
            const momentId = score.moments[index].id;
            score = setTabFret(score, momentId, 2, [8, 3, 4][index], `tone-${index}`);
            return { id: `given-${index}`, scoreId: 0, chord: { root: 'C', chordId },
                binding: { kind: 'positions' as const, firstId: momentId, lastId: momentId } };
        });
        render(<Harness initial={score} suppliedChords={chords}/>);
        const labels = screen.getAllByRole('button', { name: /, supplied chord$/ });
        await user.click(labels[0]);
        await user.click(screen.getByRole('button', { name: 'Chord reading' }));
        expect(cell(1, 3).getAttribute('aria-label')).toMatch(/E♭4.*♭3/);
        await user.click(labels[1]);
        await user.click(screen.getByRole('button', { name: 'Chord reading' }));
        expect(cell(2, 3).getAttribute('aria-label')).toMatch(/B♭3.*♭7/);
        expect(cell(1, 3).getAttribute('aria-label')).not.toContain('♭3');
        await user.click(labels[2]);
        await user.click(screen.getByRole('button', { name: 'Chord reading' }));
        expect(cell(3, 3).getAttribute('aria-label')).toMatch(/B3.*7/);
    });

    it('aligns a cross-chord melody with its selected TAB occurrences and the destination position', async () => {
        const user = userEvent.setup(); render(<Harness/>);
        await user.click(screen.getByRole('button', { name: 'Read selected melody' }));
        const before = state();
        const [start, destination] = within(screen.getByRole('list', { name: 'Selected melody notes' })).getAllByRole('listitem');
        expect(within(start).getByText('G7')).toBeTruthy();
        const from = within(start).getByRole('button', { name: 'Show on tab: B3, position 1, string 2' });
        expect(within(from).getByText('3')).toBeTruthy();
        expect(within(destination).getByText('C', { exact: true })).toBeTruthy();
        const to = within(destination).getByRole('button', { name: 'Show on tab: C4, position 2, string 2' });
        expect(within(to).getByText('1')).toBeTruthy();
        expect(within(destination).getByRole('button', { name: 'Show on tab: B3 to C4' })).toBe(movement());
        await user.click(screen.getByRole('button', { name: 'Show melody on tab' }));
        expect(cell(1, 2).getAttribute('aria-label')).toMatch(/B3.*G7.*3/);
        expect(cell(2, 2).getAttribute('aria-label')).toMatch(/C4.*C.*1/);
        const lane = screen.getByRole('group', { name: 'Melodic intervals in semitones' });
        expect(lane.textContent).toContain('↑1');
        expect(cell(3, 3).getAttribute('aria-label')).not.toContain('G7');
        expect(state()).toEqual(before);
        await user.click(screen.getByRole('button', { name: 'Close supplied chord reading' }));
        const toggle = screen.getByRole('button', { name: 'Chord degrees' });
        await user.click(toggle);
        expect(screen.queryByRole('group', { name: 'Melodic intervals in semitones' })).toBeNull();
        expect(cell(1, 2).getAttribute('aria-label')).not.toContain('G7');
        expect(document.activeElement).toBe(toggle);
        await user.keyboard(' ');
        expect(cell(1, 2).getAttribute('aria-label')).toContain('G7');
    });

    it('reveals the two source IDs for B3→C4 without selecting repeated pitches or changing editing state', async () => {
        const user = userEvent.setup(); render(<Harness/>); await openMelody(user);
        const before = state(); const origin = movement();
        await user.click(origin);
        expect(evidenceCells()).toEqual([cell(1, 2).closest('[role="gridcell"]'), cell(2, 2).closest('[role="gridcell"]')]);
        expect(cell(3, 3).closest('[role="gridcell"]')?.hasAttribute('data-evidence')).toBe(false);
        expect(cell(4, 3).closest('[role="gridcell"]')?.hasAttribute('data-evidence')).toBe(false);
        expect(document.activeElement).toBe(cell(1, 2)); expect(state()).toEqual(before);
        await user.keyboard('{Escape}'); expect(document.activeElement).toBe(origin); expect(state()).toEqual(before);
    });

    it('makes a selected melody role reveal only its own source while retaining the melody', async () => {
        const user = userEvent.setup(); render(<Harness/>); await openMelody(user);
        const origin = screen.getByRole('button', { name: 'Show on tab: C4, position 2, string 2' });
        const before = state();
        origin.focus(); await user.keyboard('{Enter}');
        expect(evidenceCells()).toEqual([cell(2, 2).closest('[role="gridcell"]')]);
        expect(document.activeElement).toBe(cell(2, 2)); expect(state()).toEqual(before);
        expect(melodyNotes()).toHaveLength(2);
        await user.keyboard('{Escape}'); expect(document.activeElement).toBe(origin);
    });

    it('reveals both provided chord ranges without changing the original selection or active cell', async () => {
        const user = userEvent.setup(); render(<Harness/>); await openMelody(user);
        const row = within(screen.getByRole('list', { name: 'Chord relationships' })).getAllByRole('listitem')[0];
        const origin = revealIn(row); const before = state(); await user.click(origin);
        expect(evidenceHeaders().map(header => header.getAttribute('aria-label'))).toEqual([
            expect.stringMatching(/^Onset 1,/), expect.stringMatching(/^Onset 2,/),
        ]);
        expect(state()).toEqual(before); await user.keyboard('{Escape}'); expect(document.activeElement).toBe(origin);
    });

    it('opens the corresponding supplied chord detail from its score label without writing selection/history', async () => {
        const user = userEvent.setup(); render(<Harness/>); const before = state();
        await user.click(screen.getByRole('button', { name: 'G7, supplied chord' }));
        await user.click(screen.getByRole('button', { name: 'Chord reading' }));
        const panel = screen.getByRole('region', { name: 'Supplied chord progression' });
        expect(within(panel).getByRole('button', { name: 'Edit chord and placement' })).toBeTruthy();
        const notes = within(panel).getByLabelText('Chord notes');
        expect(notes.closest('details')!.open).toBe(false);
        expect(document.activeElement).toBe(cell(1, 2));
        expect(cell(1, 2).getAttribute('aria-label')).toMatch(/B3.*G7.*3/);
        await user.click(notes);
        expect(notes.closest('details')!.open).toBe(true);
        expect(within(panel).getByRole('list', { name: 'Notes against supplied chord' }).textContent).toContain('B3');
        expect(state()).toEqual(before);
    });

    it('distinguishes a written carry-in from a new onset on the original frets and preserves editing state', async () => {
        const user = userEvent.setup();
        let score = setTabMeter(createEmptyTabDocument(2, 2), { numerator: 4, denominator: 4 });
        const [barOne, barTwo] = score.moments;
        score = setTabBeatOffset(score, barOne.id, f(0));
        score = setTabBeatOffset(score, barTwo.id, f(0));
        score = setTabFret(score, barOne.id, 0, 0, 'crossing-E');
        score = setTabDuration(score, barOne.id, 0, f(6));
        score = setTabFret(score, barOne.id, 1, 0, 'ends-at-boundary');
        score = setTabDuration(score, barOne.id, 1, f(4));
        score = setTabFret(score, barTwo.id, 2, 9, 'another-E-without-length');
        score = setTabFret(score, barTwo.id, 3, 7, 'new-A');
        score = setTabDuration(score, barTwo.id, 3, f(1));
        const time = (start: string, end: string) => ({
            kind: 'written-time' as const, originsRevision: 0,
            start: { numerator: start, denominator: '1' }, end: { numerator: end, denominator: '1' },
        });
        const entries: SuppliedTabChord[] = [
            { id: 'c', scoreId: 0, chord: { root: 'C', chordId: 'major' }, binding: time('0', '4') },
            { id: 'am', scoreId: 0, chord: { root: 'A', chordId: 'minor' }, binding: time('4', '6') },
        ];
        render(<Harness initial={score} suppliedChords={entries}/>);
        await user.click(screen.getByRole('button', { name: 'More tools' }));
        await user.click(screen.getByRole('button', { name: /^Read with my chords/ }));
        expect(screen.getByRole('region', { name: 'Progression reading' })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Edit supplied chords' }));
        const list = within(screen.getByRole('list', { name: 'Supplied chords' }));
        await user.click(list.getByRole('button', { name: /^C / }));
        expect(cell(1, 1).getAttribute('aria-label')).toMatch(/C degree 3.*starts within this chord/);
        expect(screen.queryByText('Started before this chord')).toBeNull();
        const before = state();
        const show = list.getByRole('button', { name: /^Am / });
        await user.click(show);
        expect(document.activeElement).toBe(cell(1, 1));
        expect(cell(1, 1).textContent).toContain('↳5');
        expect(cell(1, 1).getAttribute('aria-label')).toMatch(/Am degree 5.*started before this chord/);
        expect(cell(2, 4).getAttribute('aria-label')).toMatch(/Am degree 1.*starts within this chord/);
        expect(cell(1, 2).getAttribute('aria-label')).not.toContain('Am');
        expect(cell(2, 3).getAttribute('aria-label')).not.toContain('Am');
        expect(screen.getByText('Started before this chord')).toBeTruthy();
        expect(screen.queryByRole('group', { name: 'Melodic intervals in semitones' })).toBeNull();
        expect(state()).toEqual(before);
        await user.keyboard('{Escape}');
        expect(document.activeElement).toBe(show);
        await user.click(screen.getByRole('button', { name: 'Close supplied chord reading' }));
        const toggle = screen.getByRole('button', { name: 'Chord degrees' });
        await user.click(toggle);
        expect(cell(1, 1).textContent).not.toContain('↳');
        await user.click(toggle);
        expect(cell(1, 1).textContent).toContain('↳5');
    });

    it('reveals carry-in by its owning ID and keeps the observed bar and time cursor unchanged', async () => {
        const user = userEvent.setup(); render(<Harness initial={carryInFixture()} withHarmony={false}/>);
        await user.click(screen.getByRole('button', { name: 'More tools' }));
        await user.click(screen.getByRole('button', { name: 'Timing' }));
        await user.click(screen.getByRole('button', { name: 'View written time' }));
        await user.click(screen.getByRole('button', { name: /^Across full bars/ }));
        const panel = screen.getByRole('region', { name: 'Written time' });
        const row = within(screen.getByRole('list', { name: 'Across-bars written notes' })).getByText('Bar 1 · Position 1 · String 2').closest('li')!;
        const before = state(); const point = within(panel).getByText(/^Point \d+ of/).textContent; const origin = revealIn(row);
        await user.click(origin);
        expect(evidenceCells()).toEqual([cell(1, 2).closest('[role="gridcell"]')]);
        expect(document.activeElement).toBe(cell(1, 2)); expect(state()).toEqual(before);
        expect(screen.getByRole('region', { name: 'Written time' })).toBe(panel);
        expect(within(panel).getByRole('heading', { name: 'Bar 2' })).toBeTruthy();
        expect(within(panel).getByText(/^Point \d+ of/).textContent).toBe(point);
        await user.keyboard('{Escape}'); expect(document.activeElement).toBe(origin);
    });

    it('links a local written interval to its exact source without turning This bar into Across mode', async () => {
        const user = userEvent.setup(); render(<Harness initial={carryInFixture()} withHarmony={false}/>);
        await user.click(screen.getByRole('button', { name: 'More tools' }));
        await user.click(screen.getByRole('button', { name: 'Timing' }));
        await user.click(screen.getByRole('button', { name: 'View written time' }));
        const panel = screen.getByRole('region', { name: 'Written time' });
        const row = within(screen.getByRole('list', { name: 'Written notes' })).getAllByRole('listitem')[0];
        const origin = revealIn(row); const before = state();
        await user.click(origin);
        expect(evidenceCells()).toEqual([cell(2, 3).closest('[role="gridcell"]')]);
        expect(document.activeElement).toBe(cell(2, 3)); expect(state()).toEqual(before);
        expect(screen.getByRole('region', { name: 'Written time' })).toBe(panel);
        expect(screen.getByRole('button', { name: 'This bar' }).getAttribute('aria-pressed')).toBe('true');
        await user.keyboard('{Escape}'); expect(document.activeElement).toBe(origin);
    });

    it('reveals both complete-point sources across the bar boundary without merging duplicate pitches', async () => {
        const user = userEvent.setup(); render(<Harness initial={carryInFixture()} withHarmony={false}/>);
        await user.click(screen.getByRole('button', { name: 'More tools' }));
        await user.click(screen.getByRole('button', { name: 'Timing' }));
        await user.click(screen.getByRole('button', { name: 'View written time' }));
        await user.click(screen.getByRole('button', { name: /^Across full bars/ }));
        const panel = screen.getByRole('region', { name: 'Written time' });
        const origin = within(panel).getByRole('button', { name: 'Show point on tab' }); const before = state();
        await user.click(origin);
        expect(evidenceCells()).toEqual([cell(1, 2).closest('[role="gridcell"]'), cell(2, 3).closest('[role="gridcell"]')]);
        expect(document.activeElement).toBe(cell(1, 2)); expect(state()).toEqual(before);
        expect(screen.getByRole('region', { name: 'Written time' })).toBe(panel);
        expect(within(panel).getByRole('heading', { name: 'Bar 2' })).toBeTruthy();
        await user.keyboard('{Escape}'); expect(document.activeElement).toBe(origin);
    });

    it.each(['12', '37'])('protects a pending fret %s from result pointer and keyboard activation', async text => {
        const user = userEvent.setup(); render(<Harness/>); await openMelody(user); const origin = movement();
        await user.click(cell(4, 3));
        const input = screen.getByRole('textbox', { name: 'Fret for string 3, onset 4' }) as HTMLInputElement;
        await user.keyboard(text); const before = state();
        await user.click(origin); expect(input.value).toBe(text); expect(document.activeElement).toBe(input);
        origin.focus(); await user.keyboard('{Enter}'); await user.keyboard(' ');
        expect(input.value).toBe(text); expect(state()).toEqual(before); expect(evidenceCells()).toHaveLength(0);
        expect(screen.getByText('Finish or cancel this input first.')).toBeTruthy();
        input.focus(); await user.keyboard('{Escape}'); await user.click(origin);
        expect(evidenceCells()).toHaveLength(2); expect(state()).toEqual(before);
    });

    it('retains unapplied fraction text through result activation until explicit cancellation', async () => {
        const user = userEvent.setup(); render(<Harness/>); await openMelody(user); const origin = movement();
        await user.click(edit()); await user.type(start(), '2'); const before = state();
        await user.click(origin); expect(start().value).toBe('2'); expect(document.activeElement).toBe(start());
        origin.focus(); await user.keyboard('{Enter}'); await user.keyboard(' ');
        expect(start().value).toBe('2'); expect(state()).toEqual(before); expect(evidenceCells()).toHaveLength(0);
        await user.click(screen.getByRole('button', { name: 'Cancel start input' })); await user.click(origin);
        expect(evidenceCells()).toHaveLength(2); expect(state()).toEqual(before);
    });

    it.each(['fret', 'fraction'])('blocks active %s IME without retrying after composition ends', async kind => {
        const user = userEvent.setup(); render(<Harness/>); await openMelody(user); const origin = movement();
        if (kind === 'fraction') await user.click(edit()); else await user.click(cell(4, 3));
        const input = kind === 'fraction' ? start() : screen.getByRole('textbox', { name: 'Fret for string 3, onset 4' }) as HTMLInputElement;
        fireEvent.compositionStart(input); fireEvent.change(input, { target: { value: '2' } }); const before = state();
        await user.click(origin); fireEvent.keyDown(origin, { key: 'Enter', isComposing: true }); fireEvent.click(origin);
        expect(input.value).toBe('2'); expect(state()).toEqual(before); expect(evidenceCells()).toHaveLength(0);
        fireEvent.compositionEnd(input); expect(evidenceCells()).toHaveLength(0); expect(state()).toEqual(before);
        if (kind === 'fraction') await user.click(screen.getByRole('button', { name: 'Cancel start input' }));
        else { input.focus(); await user.keyboard('{Escape}'); }
        await user.click(origin); expect(evidenceCells()).toHaveLength(2); expect(state()).toEqual(before);
    });

    it.each(['Delete evidence source', 'Delete evidence chord'])('invalidates evidence on %s and does not restore it through Undo/Redo', async action => {
        const user = userEvent.setup(); render(<Harness/>); await openMelody(user);
        const origin = action === 'Delete evidence chord'
            ? revealIn(within(screen.getByRole('list', { name: 'Chord relationships' })).getAllByRole('listitem')[0])
            : movement();
        await user.click(origin); expect(evidenceCells().length + evidenceHeaders().length).toBeGreaterThan(0);
        await user.click(screen.getByRole('button', { name: action }));
        expect(evidenceCells()).toHaveLength(0); expect(evidenceHeaders()).toHaveLength(0);
        await user.click(screen.getByRole('button', { name: 'Undo fixture' }));
        expect(evidenceCells()).toHaveLength(0); expect(evidenceHeaders()).toHaveLength(0);
        await user.click(screen.getByRole('button', { name: 'Redo fixture' }));
        expect(evidenceCells()).toHaveLength(0); expect(evidenceHeaders()).toHaveLength(0);
    });
});

describe('P5.2 task entry and optional key completion', () => {
    it('reads a freshly imported free-timing melody with supplied chords without visiting timing menus', async () => {
        const user = userEvent.setup(); render(<Harness fresh/>);
        await user.click(screen.getByRole('button', { name: 'Import TAB…' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Paste TAB' }), { target: {
            value: ['e|---|', 'B|0-1|', 'G|---|', 'D|---|', 'A|---|', 'E|---|'].join('\n'),
        } });
        await user.click(screen.getByRole('button', { name: 'Import tab' }));
        await user.click(screen.getByRole('button', { name: 'More tools' }));
        await user.click(screen.getByRole('button', { name: /^Read with my chords/ }));
        const panel = screen.getByRole('region', { name: 'Supplied chord progression' });
        expect(document.activeElement).toBe(within(panel).getByRole('heading', { name: 'My chords' }));
        for (const [position, root, quality] of [[1, 'G', '7'], [2, 'C', 'Major']] as const) {
            if (position === 2) {
                await user.click(screen.getByRole('button', { name: /^Onset 2,/ }));
                const placement = within(panel).getByText('Placement', { selector: 'summary' });
                if (!placement.closest('details')!.open) await user.click(placement);
            }
            await user.click(screen.getByRole('button', { name: 'Add chord' }));
            choosePicker('Chord root', root); choosePicker('Chord quality', quality);
            await user.click(screen.getByRole('button', { name: 'Apply chord' }));
        }
        await user.click(screen.getByRole('button', { name: /^Onset 1,/ }));
        await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
        await user.click(screen.getByRole('button', { name: /^Read progression/ }));
        await user.click(screen.getByRole('button', { name: 'Use single-note range' }));
        expect(movement()).toBeTruthy();
        expect(state().document.meter).toBeUndefined();
        expect(state().document.moments.every((moment: TabDocument['moments'][number]) => !moment.beatOffset
            && moment.notes.every(note => !note.duration))).toBe(true);
        expect(screen.queryByRole('region', { name: 'Written time' })).toBeNull();
        expect(screen.queryByRole('region', { name: 'Timing inspection' })).toBeNull();
        const before = state();
        const selectedSources = () => melodyNotes().map(note => note.getAttribute('aria-label'));
        const notes = selectedSources();
        const setKey = screen.getByRole('button', { name: 'Set key reference' });
        await user.click(setKey);
        const draft = screen.getByRole('region', { name: 'Key reference draft' });
        expect(within(draft).getByRole('button', { name: 'Key tonic C' })).toBeTruthy();
        expect(within(draft).getByRole('spinbutton', { name: 'Key mode' }).getAttribute('aria-valuetext')).toBe('Major');
        expect(state()).toEqual(before);
        await user.click(within(draft).getByRole('button', { name: 'Cancel key reference' }));
        expect(screen.queryByRole('region', { name: 'Key reference draft' })).toBeNull();
        expect(document.activeElement).toBe(setKey); expect(state()).toEqual(before);
        expect(selectedSources()).toEqual(notes);
        await user.click(setKey);
        await user.click(screen.getByRole('button', { name: 'Apply key reference' }));
        const after = state();
        expect(after.context.frame).toEqual({ tonic: 'C', mode: 'major', lens: 'jazz-pop' });
        expect({ ...after, context: before.context }).toEqual(before);
        expect(document.activeElement).toBe(setKey);
        expect(screen.getByRole('button', { name: 'Change key reference' })).toBe(setKey);
        expect(selectedSources()).toEqual(notes);
        expect(screen.getByRole('list', { name: 'Chord relationships' }).textContent).toContain('Dominant motion');
        await user.click(screen.getByRole('button', { name: 'G7, supplied chord' }));
        expect(screen.getByRole('dialog', { name: 'Chord at position 1' })).toBeTruthy();
        await user.keyboard('{Escape}');
        expect(state()).toEqual(after);
    });

    it('keeps reading actions before the score and their expanded details after its first grid', async () => {
        const user = userEvent.setup(); render(<Harness/>);
        const grid = screen.getByRole('grid', { name: 'Editable tab' });
        const analyze = screen.getByRole('button', { name: 'More tools' });
        expect(screen.queryByRole('button', { name: 'View written time' })).toBeNull();
        await user.click(analyze);
        await user.click(screen.getByRole('button', { name: 'Timing' }));
        for (const name of ['Analyze TAB', 'View written time', 'Check timing']) {
            expect(screen.getByRole('button', { name }).compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
        const entry = screen.getByRole('button', { name: /^Read with my chords/ });
        expect(entry.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await user.click(entry);
        const panel = screen.getByRole('region', { name: 'Supplied chord progression' });
        expect(grid.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await waitFor(() => expect(document.activeElement).toBe(within(panel).getByRole('heading', { name: 'Progression reading' })));
        await user.click(screen.getByRole('button', { name: 'Timing' }));
        await user.click(screen.getByRole('button', { name: 'View written time' }));
        const written = screen.getByRole('region', { name: 'Written time' });
        expect(grid.compareDocumentPosition(written) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(document.activeElement).toBe(written.closest('[aria-label="Written time details"]'));
        await user.tab(); expect(document.activeElement).toBe(screen.getByRole('button', { name: 'This bar' }));
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('region', { name: 'Written time' })).toBeNull();
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'View written time' }));
    });

    it('shows one result at a time and returns focus without changing the score or rerunning a reading', async () => {
        const user = userEvent.setup();
        render(<Harness/>);
        const before = state();
        const analyze = screen.getByRole('button', { name: 'More tools' });
        await user.click(analyze);
        const harmony = screen.getByRole('button', { name: /^Read with my chords/ });
        await user.click(harmony);
        expect(screen.getByRole('region', { name: 'Progression reading' })).toBeTruthy();

        const timing = screen.getByRole('button', { name: 'Timing' });
        await user.click(timing);
        await user.click(screen.getByRole('button', { name: 'View written time' }));
        expect(screen.queryByRole('region', { name: 'Supplied chord progression' })).toBeNull();
        expect(screen.getByRole('region', { name: 'Written time' })).toBeTruthy();

        await user.click(screen.getByRole('button', { name: 'Check timing' }));
        expect(screen.queryByRole('region', { name: 'Written time' })).toBeNull();
        expect(screen.getByRole('region', { name: 'Timing inspection' })).toBeTruthy();
        await user.click(timing);
        expect(document.activeElement).toBe(timing);
        expect(screen.queryByRole('region', { name: 'Timing inspection' })).toBeNull();
        expect(screen.queryByRole('region', { name: 'Supplied chord progression' })).toBeNull();
        await user.click(timing);
        expect(screen.queryByRole('region', { name: 'Written time' })).toBeNull();
        expect(screen.queryByRole('region', { name: 'Timing inspection' })).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Check timing' }));
        await user.click(harmony);
        expect(screen.queryByRole('region', { name: 'Timing inspection' })).toBeNull();
        expect(screen.getByRole('region', { name: 'Progression reading' })).toBeTruthy();
        await user.click(analyze);
        expect(document.activeElement).toBe(analyze);
        expect(screen.queryByRole('region', { name: 'Supplied chord progression' })).toBeNull();
        expect(state()).toEqual(before);
    });

    it('cancels optional key entry with Escape while preserving its result and selected melody', async () => {
        const user = userEvent.setup(); render(<Harness withoutFrame/>); await openMelody(user);
        const before = state(); const arrow = movement();
        const setKey = screen.getByRole('button', { name: 'Set key reference' });
        await user.click(setKey);
        const draft = screen.getByRole('region', { name: 'Key reference draft' });
        await user.click(screen.getByRole('button', { name: 'Timing' }));
        await user.click(screen.getByRole('button', { name: 'Edit supplied chords' }));
        const scoreChord = screen.getByRole('button', { name: 'G7, supplied chord' });
        await user.click(scoreChord);
        expect(screen.queryByRole('dialog', { name: 'Chord at position 1' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Add chord to selection' }));
        expect(screen.queryByRole('heading', { name: 'Add supplied chord' })).toBeNull();
        expect(screen.getByRole('region', { name: 'Key reference draft' })).toBe(draft);
        expect(state()).toEqual(before);
        within(draft).getByRole('button', { name: 'Cancel key reference' }).focus(); await user.keyboard('{Escape}');
        expect(screen.queryByRole('region', { name: 'Key reference draft' })).toBeNull();
        expect(document.activeElement).toBe(setKey); expect(state()).toEqual(before); expect(movement()).toBe(arrow);
        await user.click(scoreChord);
        expect(screen.getByRole('dialog', { name: 'Chord at position 1' })).toBeTruthy();
        await user.keyboard('{Escape}');
        expect(state()).toEqual(before);
    });
});

describe('P5.3 score entry', () => {
    it('shows range actions beside the active system only while multiple columns are selected', async () => {
        const user = userEvent.setup();
        render(<Harness initial={createEmptyTabDocument(8, 8)} withHarmony={false}/>);
        const secondSystem = screen.getByRole('grid', { name: 'Editable tab, bars 5–8' });
        const range = () => screen.queryByRole('group', { name: 'Selected TAB range' });
        expect(range()).toBeNull();
        await user.click(screen.getByRole('button', { name: /^Onset 4,/ }));
        await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
        expect(secondSystem.compareDocumentPosition(range()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await user.click(screen.getByRole('button', { name: /^Onset 5,/ }));
        expect(range()).toBeNull();
        await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
        expect(range()!.compareDocumentPosition(secondSystem) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('captures the current range for a positional chord and records one undoable save', async () => {
        const user = userEvent.setup(); render(<Harness withHarmony={false} initial={carryInFixture()}/>);
        await user.click(screen.getByRole('button', { name: 'More tools' }));
        await user.click(screen.getByRole('button', { name: /^Read with my chords/ }));
        await user.click(screen.getByRole('button', { name: 'By written time' }));
        await user.click(screen.getByRole('button', { name: /^Onset 2,/ }));
        await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
        const shortcut = screen.getByRole('button', { name: 'Add chord to selection' });
        const before = state();
        await user.click(shortcut);
        expect(screen.getByRole('heading', { name: 'Add supplied chord' })).toBeTruthy();
        expect(screen.queryByRole('textbox', { name: 'Chord start' })).toBeNull();
        expect(state()).toEqual(before);
        await user.click(screen.getByRole('button', { name: /^Onset 2,/ }));
        choosePicker('Chord root', 'G'); choosePicker('Chord quality', '7');
        await user.click(screen.getByRole('button', { name: 'Apply chord' }));
        expect(state().suppliedHarmony[0].binding).toEqual({
            kind: 'positions', firstId: before.document.moments[0].id, lastId: before.document.moments[1].id,
        });
        expect(state().past).toHaveLength(before.past.length + 1);
        expect(state().document).toEqual(before.document);
        expect(screen.getByRole('button', { name: 'By written time' }).getAttribute('aria-pressed')).toBe('true');
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add chord' }));
        await user.click(screen.getByRole('button', { name: 'Undo' }));
        expect(state().suppliedHarmony).toHaveLength(0);
        await user.click(screen.getByRole('button', { name: 'Redo' }));
        expect(state().suppliedHarmony).toHaveLength(1);
    });

    it('opens the supplied reading from an untimed single-note range and preserves its source links', async () => {
        const user = userEvent.setup(); render(<Harness/>);
        const before = state();
        await user.click(screen.getByRole('button', { name: 'Read selected melody' }));
        expect(state()).toEqual(before);
        await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Progression reading' })));
        expect(screen.getByRole('list', { name: 'Chord relationships' }).textContent).toContain('Dominant motion');
        await user.click(movement());
        expect(evidenceCells()).toEqual([cell(1, 2).closest('[role="gridcell"]'), cell(2, 2).closest('[role="gridcell"]')]);
        expect(state()).toEqual(before);
    });

    it('picks existing notes by position with an independent cursor and restores fret editing on exit', async () => {
        const user = userEvent.setup();
        const initial = repeatedPitchFixture();
        render(<Harness initial={setTabFret(initial, initial.moments[0].id, 2, 4, 'same-B-other-string')}/>);
        const before = state();
        const origin = screen.getByRole('button', { name: 'Choose melody notes' });
        expect(screen.queryByRole('button', { name: 'Read selected melody' })).toBeNull();
        await user.click(origin);
        expect(document.activeElement).toBe(cell(1, 2));
        expect(cell(1, 2).tabIndex).toBe(0);
        expect(cell(1, 3).tabIndex).toBe(-1);
        expect((cell(3, 3) as HTMLButtonElement).disabled).toBe(true);
        await user.keyboard('{Enter}{ArrowDown} ');
        expect(cell(1, 2).getAttribute('aria-pressed')).toBe('false');
        expect(cell(1, 3).getAttribute('aria-pressed')).toBe('true');
        await user.keyboard('{ArrowRight}{Enter}');
        expect(document.activeElement).toBe(cell(2, 2));
        await user.keyboard('7{Delete}{Backspace}{Insert}{F2}');
        expect(screen.queryByRole('textbox', { name: /^Fret for/ })).toBeNull();
        expect(state()).toEqual(before);
        await user.click(screen.getByRole('button', { name: 'Read melody' }));
        const selected = melodyNotes().map(button => button.getAttribute('aria-label'));
        expect(selected).toEqual(['Show on tab: B3, position 1, string 3', 'Show on tab: C4, position 2, string 2']);
        expect(state()).toEqual(before);
        await user.click(origin);
        await user.click(cell(1, 2));
        await user.keyboard('{Escape}');
        expect(document.activeElement).toBe(origin);
        expect(melodyNotes()[0].getAttribute('aria-label')).toBe('Show on tab: B3, position 1, string 3');
        await user.click(cell(1, 2));
        expect(screen.getByRole('textbox', { name: 'Fret for string 2, onset 1' })).toBeTruthy();
    });

    it('selects only the single-note positions in the range and keeps explicit voice choices removable', async () => {
        const user = userEvent.setup();
        const initial = repeatedPitchFixture();
        render(<Harness initial={setTabFret(initial, initial.moments[0].id, 2, 4, 'same-B-other-string')}/>);
        const before = state();
        const origin = screen.getByRole('button', { name: 'Choose melody notes' });
        await user.click(origin);
        await user.click(screen.getByRole('button', { name: 'Select single notes' }));
        expect(cell(1, 2).getAttribute('aria-pressed')).toBe('false');
        expect(cell(1, 3).getAttribute('aria-pressed')).toBe('false');
        expect(cell(2, 2).getAttribute('aria-pressed')).toBe('true');
        await user.click(cell(1, 3));
        await user.click(cell(2, 2));
        await user.click(screen.getByRole('button', { name: 'Select single notes' }));
        expect(cell(1, 3).getAttribute('aria-pressed')).toBe('true');
        await user.click(screen.getByRole('button', { name: 'Read melody' }));
        expect(melodyNotes().map(button => button.getAttribute('aria-label'))).toEqual([
            'Show on tab: B3, position 1, string 3', 'Show on tab: C4, position 2, string 2',
        ]);
        await user.click(origin);
        expect(cell(1, 3).getAttribute('aria-pressed')).toBe('true');
        expect(cell(2, 2).getAttribute('aria-pressed')).toBe('true');
        await user.click(cell(2, 2));
        await user.click(screen.getByRole('button', { name: 'Read melody' }));
        expect(melodyNotes()).toHaveLength(1);
        expect(state()).toEqual(before);
    });

    it('leaves the grid intact while an unapplied fret blocks score shortcuts', async () => {
        const user = userEvent.setup(); render(<Harness/>);
        await user.click(cell(1, 2));
        await user.keyboard('{Escape}{Shift>}{ArrowRight}{/Shift}12');
        const input = screen.getByRole('textbox', { name: 'Fret for string 2, onset 2' }) as HTMLInputElement;
        const before = state();
        for (const name of ['Add chord to selection', 'Read selected melody']) {
            await user.click(screen.getByRole('button', { name }));
            expect(document.activeElement).toBe(input);
            expect(input.value).toBe('12');
            expect(state()).toEqual(before);
        }
        expect(screen.queryByRole('region', { name: 'Supplied chord progression' })).toBeNull();
    });

    it('expires the picker after source deletion and does not resurrect it after Undo', async () => {
        const user = userEvent.setup();
        const initial = repeatedPitchFixture();
        render(<Harness initial={setTabFret(initial, initial.moments[0].id, 2, 4, 'same-B-other-string')}/>);
        await user.click(screen.getByRole('button', { name: 'Choose melody notes' }));
        await user.click(cell(1, 3));
        await user.click(screen.getByRole('button', { name: 'Delete evidence source' }));
        expect(screen.queryByRole('group', { name: 'Melody selection' })).toBeNull();
        expect(screen.getByText('Score changed. Select the melody again.')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Undo fixture' }));
        expect(screen.queryByRole('group', { name: 'Melody selection' })).toBeNull();
        expect(screen.queryByRole('list', { name: 'Selected melody notes' })).toBeNull();
    });
});
