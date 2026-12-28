// @vitest-environment jsdom
import React, { useReducer } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createEmptyTabDocument } from '@/domain/tab/editing';
import { createScaleRef } from '@/domain/scale/scale-ref';
import { createTabAnalysisState, reduceTabAnalysis } from '@/features/tab-analysis/state';
import { TabAnalysisWorkspace } from './TabAnalysisWorkspace';

afterEach(cleanup);
beforeAll(() => {
    // Match the shared Harmony dial harness: jsdom does not implement native popovers.
    Object.defineProperty(HTMLElement.prototype, 'showPopover', { configurable: true, value: function (this: HTMLElement) { this.removeAttribute('popover'); } });
    Object.defineProperty(HTMLElement.prototype, 'hidePopover', { configurable: true, value: function (this: HTMLElement) { this.setAttribute('popover', 'manual'); } });
});
const source = ['e|--0--1--0--|', 'B|--1--0--1--|', 'G|--0--0--0--|', 'D|--2--0--2--|', 'A|--3--2--3--|', 'E|-----3-----|'].join('\n');
function Harness({ initialState }: { initialState?: ReturnType<typeof createTabAnalysisState> }) {
    const [state, dispatch] = useReducer(reduceTabAnalysis, initialState, value => value ?? createTabAnalysisState());
    return <TabAnalysisWorkspace state={state} dispatch={dispatch} exploredScale={createScaleRef('Diatonic Modes', 'Ionian', 0)} />;
}
const editor = () => screen.getByRole('textbox', { name: 'Paste TAB' });
const score = () => screen.getByRole('region', { name: 'Tab score — onsets in order' });
const onset = (index: number) => within(score()).getByRole('button', { name: new RegExp(`^Onset ${index},`) });
async function readPatterns(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: /^(Reanalyze|Analyze) TAB$/ }));
}
async function parseInput(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'Import TAB…' }));
    fireEvent.change(editor(), { target: { value: source } });
    await user.click(screen.getByRole('button', { name: 'Import tab' }));
}
function textFile(name: string, text: () => Promise<string>) {
    const file = new File(['tab'], name, { type: 'text/plain' });
    Object.defineProperty(file, 'text', { value: vi.fn(text) });
    return file;
}
const chooseFile = (file: File) => fireEvent.change(screen.getByLabelText('Open a text tab file'), { target: { files: [file] } });

describe('score-first explicit analysis workflow', () => {
    it('applies quick rhythm to a pending two-digit fret in one undo and remembers it for a new open string', async () => {
        const user = userEvent.setup(); render(<Harness />);
        const rhythm = within(screen.getByRole('group', { name: 'Quick rhythm' }));
        await user.click(screen.getByRole('button', { name: 'Write TAB' }));
        await user.keyboard('12');
        await user.click(rhythm.getByRole('button', { name: 'Eighth' }));
        expect(onset(1).getAttribute('aria-label')).toContain('fret 12, duration 1/2');
        await user.keyboard('{Control>}z{/Control}');
        expect(onset(1).getAttribute('aria-label')).toContain('empty');
        await user.keyboard('0{ArrowRight}5q');
        expect(onset(1).getAttribute('aria-label')).toContain('fret 0, duration 1/2');
        expect(onset(2).getAttribute('aria-label')).toContain('fret 5, duration 1/1');
        await user.click(screen.getByRole('button', { name: /^Edit position/ }));
        expect((screen.getByLabelText('Start numerator') as HTMLInputElement).value).toBe('');
        await user.click(screen.getByRole('button', { name: 'Use suggested start · 1/2' }));
        expect((screen.getByLabelText('Start numerator') as HTMLInputElement).value).toBe('1');
        expect((screen.getByLabelText('Start denominator') as HTMLInputElement).value).toBe('2');
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('button', { name: 'Close position editor' })).toBeNull();
    });

    it('offers the full duration list for a range, including an entire chord', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await parseInput(user);
        await user.click(onset(1));
        await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
        await user.click(screen.getByRole('button', { name: /rhythm for 2 positions/ }));
        expect(screen.getByText(/All notes in positions 1–2/)).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Triplet eighth' }));
        expect(onset(1).getAttribute('aria-label')?.match(/duration 1\/3/g)).toHaveLength(5);
        expect(onset(2).getAttribute('aria-label')?.match(/duration 1\/3/g)).toHaveLength(6);
        expect(onset(3).getAttribute('aria-label')).not.toContain('duration');
    });

    it('changes mixed durations across a backwards selection, restores them together and ignores invalid input', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Write TAB' }));
        await user.keyboard('3q{ArrowRight}5e');
        await user.click(onset(2));
        await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
        expect(screen.getByRole('group', { name: 'Quick rhythm' }).textContent).toContain('Mixed');
        await user.keyboard('s');
        for (const i of [1, 2]) expect(onset(i).getAttribute('aria-label')).toContain('duration 1/4');
        await user.keyboard('{Control>}z{/Control}');
        expect(onset(1).getAttribute('aria-label')).toContain('duration 1/1');
        expect(onset(2).getAttribute('aria-label')).toContain('duration 1/2');
        await user.keyboard('{ArrowDown}37h');
        expect((screen.getByRole('textbox', { name: /Fret for string/ }) as HTMLInputElement).value).toBe('37');
        expect(screen.getByRole('alert').textContent).toContain('0–36');
        await user.keyboard('{Escape}');
        expect(onset(1).getAttribute('aria-label')).toContain('duration 1/1');
    });

    it('includes the final draft in one click and navigates from results to named pitches and back', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Write TAB' }));
        await user.keyboard('3{ArrowRight}5{ArrowRight}7{ArrowRight}8');
        await readPatterns(user);
        await user.click(screen.getByText(/^Results by bar/));
        const row = await screen.findByRole('button', { name: /Bar 1 .*Melody.*Ascending line/ });
        await user.click(row);
        const detail = screen.getByRole('note', { name: 'Annotation detail' });
        expect(detail.textContent).toContain('G4 → A4 → B4 → C5');
        expect(document.activeElement).toBe(detail);
        expect(document.querySelectorAll('[role=gridcell][data-evidence]')).toHaveLength(4);
        expect(screen.getByRole('button', { name: /String 1, onset 4, fret 8; C5/ })).toBeTruthy();
        await user.keyboard('{Escape}');
        expect(document.activeElement).toBe(row);
        expect(document.querySelectorAll('[role=gridcell][data-evidence]')).toHaveLength(0);
        await user.click(screen.getByRole('button', { name: /Annotations/ }));
        expect(screen.queryByText(/^Results by bar/)).toBeNull();
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toContain('hidden');
    });

    it('enters a line in one bar and undoes a combined fret and step', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Write TAB' }));
        await user.keyboard('3{ArrowRight}5{ArrowRight}7{ArrowRight}');
        await user.keyboard('{Control>}z{/Control}');
        expect(screen.getByRole('button', { name: 'String 1, onset 3, empty' })).toBe(document.activeElement);
        expect(within(score()).getAllByRole('button', { name: /^Onset/ })).toHaveLength(3);
        await user.keyboard('7{ArrowRight}8{Tab}');
        await readPatterns(user);
        expect(screen.getByText('Ascending line')).toBeTruthy();
        expect(within(score()).getAllByRole('button', { name: /^Onset .*, bar 1:/ })).toHaveLength(4);
    });

    it('stays at the last position when continuous input is off', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Continuous' }));
        await user.click(screen.getByRole('button', { name: 'Write TAB' }));
        await user.keyboard('12{Enter}');
        expect(screen.getByRole('button', { name: 'String 1, onset 1, fret 12' })).toBe(document.activeElement);
        expect(within(score()).getAllByRole('button', { name: /^Onset/ })).toHaveLength(1);
    });

    it('previews and adopts a chord including the current draft, then duplicates and pastes the grip', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Write TAB' }));
        await user.keyboard('0{ArrowDown}1{ArrowDown}0{ArrowDown}2{ArrowDown}3');
        await user.click(screen.getByRole('button', { name: 'Adopt C at position 1' }));
        expect(screen.getByRole('button', { name: 'C, supplied chord' })).toBeTruthy();
        await user.keyboard('{Control>}d{/Control}');
        expect(screen.getByRole('button', { name: 'String 5, onset 2, fret 3' })).toBe(document.activeElement);
        await user.keyboard('{Control>}c{/Control}');
        await user.click(screen.getByRole('button', { name: '+ Add bar' }));
        await user.keyboard('{Control>}v{/Control}');
        expect(screen.getByRole('button', { name: 'String 5, onset 3, fret 3' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'String 1, onset 3, fret 0' })).toBeTruthy();
    });

    it('commits a valid draft when naming a chord and keeps an invalid fret editable', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Write TAB' }));
        const name = screen.getByRole('button', { name: 'Name chord at position 1' });
        await user.keyboard('0{ArrowDown}1{ArrowDown}37');
        await user.click(name);
        expect(screen.getByRole('alert').textContent).toContain('0–36');
        expect(screen.queryByRole('dialog')).toBeNull();
        await user.keyboard('{Escape}0');
        await user.click(name);
        expect(screen.getByRole('button', { name: 'Use C at position 1' })).toBeTruthy();
    });

    it('keeps a pending fret when a user tries to replace the score with a TAB import', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Import TAB…' }));
        fireEvent.change(editor(), { target: { value: source } });
        await user.click(screen.getByRole('button', { name: 'String 1, onset 1, empty' }));
        const fret = screen.getByRole('textbox', { name: 'Fret for string 1, onset 1' });
        await user.type(fret, '5');
        await user.click(screen.getByRole('button', { name: 'Import tab' }));
        expect(screen.getByRole('alert').textContent).toMatch(/before replacing the TAB/);
        expect(document.activeElement).toBe(fret);
        expect((fret as HTMLInputElement).value).toBe('5');
        await user.keyboard('{Escape}');
        await user.click(screen.getByRole('button', { name: 'Import tab' }));
        expect(screen.getByRole('button', { name: 'String 1, onset 2, fret 1' })).toBeTruthy();
    });

    it('keeps the original first grid before analysis controls while authoring and puts later systems after them', async () => {
        const user = userEvent.setup(); render(<Harness initialState={{ ...createTabAnalysisState(), document: createEmptyTabDocument(8, 8), nextId: 8 }} />);
        const [grid] = screen.getAllByRole('grid');
        expect(screen.queryByRole('button', { name: 'More tools' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Add chord to selection' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'String 1, onset 1, empty' }));
        await user.type(screen.getByRole('textbox', { name: 'Fret for string 1, onset 1' }), '5{Enter}');
        await readPatterns(user);
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toBe('No patterns found.');
        const [first, second] = screen.getAllByRole('grid');
        const tools = screen.getByRole('group', { name: 'TAB analysis tools' });
        expect(first).toBe(grid);
        expect(first.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(tools.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('opens position input from the score by keyboard and returns focus with Escape or Close', async () => {
        const user = userEvent.setup();
        render(<Harness initialState={{ ...createTabAnalysisState(), document: createEmptyTabDocument() }} />);
        screen.getByRole('button', { name: 'Next note' }).focus();
        await user.tab();
        const trigger = screen.getByRole('button', { name: 'Edit position 1, bar 1, string 1' });
        expect(document.activeElement).toBe(trigger);
        await user.keyboard('{Enter}');
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rest' }));
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('group', { name: 'Position 1 notation' })).toBeNull();
        expect(document.activeElement).toBe(trigger);
        await user.keyboard('{Enter}');
        await user.click(screen.getByRole('button', { name: 'Close position editor' }));
        expect(document.activeElement).toBe(trigger);
        await user.click(trigger);
        screen.getByRole('button', { name: 'Add barline after position' }).focus();
        await user.tab();
        expect(screen.queryByRole('group', { name: 'Position 1 notation' })).toBeNull();
        expect(document.activeElement).toBe(screen.getByRole('button', { name: '+ Add bar' }));
        await user.click(trigger);
        await user.click(screen.getByRole('button', { name: 'String 2, onset 1, empty' }));
        expect(screen.queryByRole('group', { name: 'Position 1 notation' })).toBeNull();
        await user.keyboard('{Escape}');
        expect(screen.getByRole('button', { name: 'Edit position 1, bar 1, string 2' }).getAttribute('aria-expanded')).toBe('false');
    });
    it('keeps keyboard focus through undo/redo when appending crosses a system boundary', async () => {
        const user = userEvent.setup(); render(<Harness />);
        for (let bar = 2; bar <= 8; bar++) await user.click(screen.getByRole('button', { name: '+ Add bar' }));
        await user.click(onset(8));
        await user.click(screen.getByRole('button', { name: '+ Add bar' }));
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'String 1, onset 9, empty' }));
        await user.keyboard('{Control>}z{/Control}');
        expect(screen.queryByRole('region', { name: 'Tab score — bars 9–9' })).toBeNull();
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'String 1, onset 8, empty' }));
        await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'String 1, onset 9, empty' }));
    });
    it('owns meter at a bar and edits barlines at the selected position with reversible keyboard actions', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await parseInput(user);
        await user.click(screen.getByRole('button', { name: 'Bar 1 meter: unspecified' }));
        const meter = screen.getByRole('spinbutton', { name: 'Time signature' });
        expect(document.activeElement).toBe(meter);
        fireEvent.keyDown(meter, { key: 'ArrowRight' });
        expect(screen.getByRole('group', { name: 'Bar 1 meter' }).closest('section')?.getAttribute('aria-label')).toBe('Bars 1–1');
        await user.click(onset(1));
        await user.click(screen.getByRole('button', { name: /^Edit position/ }));
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rest' }));
        await user.click(screen.getByRole('button', { name: 'Add barline after position' }));
        expect(screen.getByText(/2 bars · 3 positions/)).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Remove barline after position' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByRole('button', { name: 'Bar 2 meter: 2\/4' })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Undo' }));
        expect(screen.getByText(/1 bar · 3 positions/)).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Redo' }));
        await user.click(screen.getByRole('button', { name: /^Edit position/ }));
        await user.click(screen.getByRole('button', { name: 'Remove barline after position' }));
        expect(screen.getByText(/1 bar · 3 positions/)).toBeTruthy();
        expect(screen.getByRole('button', { name: 'String 1, onset 2, fret 1' })).toBeTruthy();
        expect(screen.queryByText('Structure', { selector: 'summary' })).toBeNull();
        expect(screen.queryByText('Notation', { selector: 'summary', exact: false })).toBeNull();
    });
    it('preserves mute-only imports and keeps timing available after replacing an analyzed score', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'String 1, onset 1, empty' }));
        await user.type(screen.getByRole('textbox', { name: 'Fret for string 1, onset 1' }), '5{Enter}');
        await readPatterns(user);
        await user.click(screen.getByRole('button', { name: 'Import TAB…' }));
        fireEvent.change(editor(), { target: { value: ['e|x--x|', 'B|----|', 'G|----|', 'D|----|', 'A|----|', 'E|----|'].join('\n') } });
        await user.click(screen.getByRole('button', { name: 'Import tab' }));
        await user.click(screen.getByRole('button', { name: 'Replace TAB' }));
        expect(screen.getByRole('button', { name: 'String 1, onset 1, muted x' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'String 1, onset 2, muted x' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Analyze TAB' }).hasAttribute('disabled')).toBe(true);
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toBe('No pitched notes.');
    });
    it('integrates notation controls and native mute input without treating mute or rest as pitch', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Insert position after onset 1' }));
        await user.keyboard('{Escape}');
        await user.click(screen.getByRole('button', { name: 'String 1, onset 1, empty' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Fret for string 1, onset 1' }), { target: { value: 'x' } });
        await user.keyboard('{Enter}');
        expect(screen.getByRole('button', { name: 'String 1, onset 1, muted x' })).toBeTruthy();
        expect(screen.getByText('No pitched notes.')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Analyze TAB' }).hasAttribute('disabled')).toBe(true);
        await user.click(screen.getByRole('button', { name: /^Edit position/ }));
        await user.click(screen.getByRole('button', { name: 'Rest' }));
        expect(screen.getByRole('button', { name: 'String 1, onset 2, rest' })).toBeTruthy();
        const notation = within(screen.getByRole('group', { name: 'Position 2 notation' }));
        await user.click(notation.getByRole('button', { name: 'Whole' }));
        expect(notation.getByRole('button', { name: 'Whole', pressed: true })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Bar 1 meter: unspecified' }));
        await user.click(screen.getByRole('button', { name: 'Next Time signature' }));
        expect(screen.getByRole('spinbutton', { name: 'Time signature' }).getAttribute('aria-valuetext')).toBe('2/4');
        expect(screen.getByRole('button', { name: 'Timing' })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Undo' }));
        expect(screen.getByRole('spinbutton', { name: 'Time signature' }).getAttribute('aria-valuetext')).toBe('Unspecified');
        await user.click(screen.getByRole('button', { name: 'Redo' }));
        expect(screen.getByRole('spinbutton', { name: 'Time signature' }).getAttribute('aria-valuetext')).toBe('2/4');
        await user.click(screen.getByRole('button', { name: /^Edit position/ }));
        await user.type(screen.getByRole('textbox', { name: 'Start numerator' }), '1');
        await user.click(screen.getByRole('button', { name: 'Set start' }));
        await user.click(onset(1));
        await user.click(screen.getByRole('button', { name: /^Edit position/ }));
        expect(screen.getByRole('button', { name: 'Add barline after position' }).hasAttribute('disabled')).toBe(true);
        expect(screen.getByText('Clear starts in positions after this one before changing this barline.')).toBeTruthy();
    });
    it.each([
        { steps: 7, majorName: 'Db', minorName: 'C#' },
        { steps: 8, majorName: 'Ab', minorName: 'G#' },
        { steps: 9, majorName: 'Eb', minorName: 'D#' },
    ])('uses conventional tonic spelling when selecting and switching $minorName minor', async ({ steps, majorName, minorName }) => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByText('Context', { exact: true }));
        await user.click(screen.getByRole('button', { name: 'Set a key' }));
        await user.click(screen.getByRole('button', { name: 'Next Key mode' }));
        await user.click(screen.getByRole('button', { name: 'Key tonic C' }));
        const dial = screen.getByRole('listbox', { name: 'Root in fifths order' });
        fireEvent.keyDown(dial, { key: 'Home' });
        for (let i = 0; i < steps; i++) fireEvent.keyDown(dial, { key: 'ArrowRight' });
        fireEvent.keyDown(dial, { key: 'Enter' });
        expect(within(screen.getByText('Context', { exact: true }).closest('summary')!).getByText(new RegExp(minorName + ' minor'))).toBeTruthy();
        expect(screen.getByRole('button', { name: `Key tonic ${minorName}` })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Previous Key mode' }));
        expect(within(screen.getByText('Context', { exact: true }).closest('summary')!).getByText(new RegExp(majorName + ' major'))).toBeTruthy();
        expect(screen.getByRole('button', { name: `Key tonic ${majorName}` })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Next Key mode' }));
        expect(within(screen.getByText('Context', { exact: true }).closest('summary')!).getByText(new RegExp(minorName + ' minor'))).toBeTruthy();
        expect(screen.getByRole('button', { name: `Key tonic ${minorName}` })).toBeTruthy();
    });
    it('reveals the key prerequisite without assigning a key until the user explicitly sets one', async () => {
        const user = userEvent.setup(); render(<Harness />);
        expect(screen.getByText('Context', { exact: true }).closest('summary')?.textContent).toMatch(/Standard/);
        expect(screen.queryByRole('button', { name: 'Add key for Roman / progression' })).toBeNull();
        expect(screen.queryByText('Free timing · Positions are not beats.')).toBeNull();
        await parseInput(user);
        await readPatterns(user);
        await user.click(screen.getByRole('button', { name: 'Add key for Roman / progression' }));
        await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Set a key' })));
        expect(screen.queryByRole('button', { name: 'Clear key' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Add key for Roman / progression' })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Set a key' }));
        expect(screen.getByRole('button', { name: 'Key: C major' })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Next Key mode' }));
        expect(screen.getByRole('button', { name: 'Key: C minor' })).toBeTruthy();
        const patterns = screen.getByText('Roman numerals & patterns');
        expect(patterns.closest('details')?.open).toBe(false);
        await user.click(patterns);
        expect(patterns.closest('details')?.open).toBe(true);
        expect(screen.getByText('Minor · V–i, iv–i')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Clear key' }));
        expect(screen.queryByRole('button', { name: 'Clear key' })).toBeNull();
    });
    it('analyzes the first pending fret directly and rejects an invalid edit', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'String 1, onset 1, empty' }));
        await user.type(screen.getByRole('textbox', { name: 'Fret for string 1, onset 1' }), '12');
        await readPatterns(user);
        expect(screen.getByRole('button', { name: 'String 1, onset 1, fret 12' })).toBeTruthy();
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toBe('No patterns found.');
        await user.click(screen.getByRole('button', { name: 'String 1, onset 1, fret 12' }));
        const input = screen.getByRole('textbox', { name: 'Fret for string 1, onset 1' });
        await user.clear(input); await user.type(input, '37');
        expect(screen.getByRole('button', { name: /^(Reanalyze|Analyze) TAB$/ }).hasAttribute('disabled')).toBe(true);
        await user.keyboard('{Escape}');
        expect(screen.getByRole('button', { name: /^(Reanalyze|Analyze) TAB$/ }).hasAttribute('disabled')).toBe(false);
    });
    it('starts with one editable bar, inserts within it and undoes appending a bar', async () => {
        const user = userEvent.setup(); render(<Harness />);
        expect(screen.getByRole('region', { name: 'Tab score — bars 1–1' })).toBeTruthy();
        expect(within(score()).getAllByRole('button', { name: /^Onset/ })).toHaveLength(1);
        expect(screen.queryByRole('button', { name: 'Timing' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'More tools' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Add chord to selection' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Insert position after onset 1' }));
        expect(within(score()).getAllByRole('button', { name: /^Onset \d+, bar 1:/ })).toHaveLength(2);
        expect(screen.getByText(/1 bar · 2 positions/)).toBeTruthy();
        await user.click(screen.getByRole('button', { name: '+ Add bar' }));
        expect(screen.getByRole('region', { name: 'Tab score — bars 1–2' })).toBeTruthy();
        expect(screen.getByText(/2 bars · 3 positions/)).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Undo' }));
        expect(screen.queryByRole('region', { name: 'Tab score — bars 1–2' })).toBeNull();
        expect(screen.getByText(/1 bar · 2 positions/)).toBeTruthy();
    });
    it('deletes header-selected columns together and restores them with one Undo', async () => {
        const user = userEvent.setup(); render(<Harness />); await parseInput(user);
        await readPatterns(user);
        await user.click(onset(1));
        await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
        await user.keyboard('{Delete}');
        expect(within(score()).getAllByRole('button', { name: /^Onset/ })).toHaveLength(1);
        expect(within(score()).queryByText('G7')).toBeNull();
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toMatch(/Analyze again/);
        await user.click(screen.getByRole('button', { name: 'Undo' }));
        expect(within(score()).getAllByRole('button', { name: /^Onset/ })).toHaveLength(3);
        expect(screen.getByRole('button', { name: 'String 1, onset 2, fret 1' })).toBeTruthy();
    });
    it('exposes a delete popover only after a touch long press, and restores deletion with Undo', async () => {
        const user = userEvent.setup(); render(<Harness />); await parseInput(user);
        expect(screen.queryByRole('button', { name: 'Delete selected columns' })).toBeNull();
        await user.click(onset(2));
        expect(screen.queryByRole('button', { name: 'Delete selected columns' })).toBeNull();
        const header = onset(2);
        const pointer = (type: string) => {
            const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: 25, clientY: 20 });
            Object.defineProperties(event, { pointerId: { value: 7 }, pointerType: { value: 'touch' } });
            fireEvent(header, event);
        };
        pointer('pointerdown');
        await waitFor(() => expect(screen.getByRole('button', { name: 'Delete selected columns' })).toBeTruthy());
        pointer('pointerup');
        await user.click(screen.getByRole('button', { name: 'Delete selected columns' }));
        expect(within(score()).getAllByRole('button', { name: /^Onset/ })).toHaveLength(2);
        await user.click(screen.getByRole('button', { name: 'Undo' }));
        expect(within(score()).getAllByRole('button', { name: /^Onset/ })).toHaveLength(3);
        await user.click(screen.getByRole('button', { name: 'String 1, onset 2, fret 1' }));
        expect(screen.queryByRole('button', { name: 'Delete selected columns' })).toBeNull();
    });
    it('analyzes only on request, retains annotations on cursor movement and hides stale results', async () => {
        const user = userEvent.setup(); render(<Harness />); await parseInput(user);
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toMatch(/Ready to analyze/);
        expect(screen.getByRole('status', { name: 'Analysis status' }).classList.contains('sr-only')).toBe(false);
        expect(within(score()).queryByText('G7')).toBeNull();
        await readPatterns(user);
        expect(within(score()).getByRole('button', { name: 'G7, chord annotation' })).toBeTruthy();
        expect(screen.getByRole('status', { name: 'Analysis status' }).classList.contains('sr-only')).toBe(false);
        await user.click(onset(2));
        expect(within(score()).getByRole('button', { name: 'G7, chord annotation' })).toBeTruthy();
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toMatch(/Analyzed whole score/);
        await user.click(screen.getByRole('button', { name: 'String 1, onset 2, fret 1' }));
        const input = screen.getByRole('textbox', { name: 'Fret for string 1, onset 2' });
        await user.clear(input); await user.type(input, '2{Enter}');
        expect(within(score()).queryByText('G7')).toBeNull();
        const notice = screen.getByRole('status', { name: 'Analysis status' });
        expect(notice.classList.contains('sr-only')).toBe(false);
        expect(notice.textContent).toMatch(/Analyze again/);
        await readPatterns(user);
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toMatch(/Analyzed whole score/);
    });
    it('analyzes the whole score regardless of cursor and requires an explicit key for progression', async () => {
        const user = userEvent.setup(); render(<Harness />); await parseInput(user);
        await user.click(onset(2));
        expect(screen.queryByRole('button', { name: 'Selected passage' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Whole score' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Extend selection' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Select all' })).toBeNull();
        await readPatterns(user);
        expect(within(score()).getByRole('button', { name: 'G7, chord annotation' })).toBeTruthy();
        expect(within(score()).getAllByText('C')).toHaveLength(2);
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toMatch(/Analyzed whole score/);
        expect(within(score()).queryByText('V–I motion')).toBeNull();
        await user.click(screen.getByText('Context', { exact: true }));
        await user.click(screen.getByRole('button', { name: 'Set a key' }));
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toMatch(/Analyze again/);
        await readPatterns(user);
        expect(within(score()).getByText('V–I motion')).toBeTruthy();
    });
    it('analyzes an eight-bar example immediately and preserves it on failed import', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Import TAB…' }));
        await user.click(screen.getByRole('button', { name: 'Try an example' }));
        expect(screen.getByText(/8 bars/)).toBeTruthy();
        const count = within(score()).getAllByRole('button', { name: /^Onset/ }).length;
        expect(count).toBeGreaterThan(16);
        await user.click(onset(1));
        expect(screen.queryByRole('button', { name: 'Delete selected columns' })).toBeNull();
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toMatch(/Analyzed whole score/);
        await readPatterns(user);
        await user.click(screen.getByRole('button', { name: 'Import TAB…' }));
        fireEvent.change(editor(), { target: { value: 'invalid tab' } });
        await user.click(screen.getByRole('button', { name: 'Import tab' }));
        expect(screen.getByRole('alert')).toBeTruthy();
        expect(within(score()).getAllByRole('button', { name: /^Onset/ })).toHaveLength(count);
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toMatch(/Analyzed whole score/);
    });
    it('preserves frets through retuning and rejects mismatched import labels', async () => {
        const user = userEvent.setup(); render(<Harness />); await parseInput(user);
        await user.click(screen.getByText('Context', { exact: true }));
        await user.click(screen.getByRole('button', { name: 'Next Tuning' }));
        await user.click(screen.getByRole('button', { name: 'Import TAB…' }));
        expect((editor() as HTMLTextAreaElement).value).toBe(source);
        await user.click(screen.getByRole('button', { name: 'Import tab' }));
        expect(screen.getByRole('alert').textContent).toMatch(/튜닝|tuning/i);
        expect(score()).toBeTruthy();
    });
    it('loads a text file into an import draft and still requires Read TAB patterns', async () => {
        const user = userEvent.setup(); render(<Harness />);
        chooseFile(textFile('study.txt', async () => source));
        await waitFor(() => expect((editor() as HTMLTextAreaElement).value).toBe(source));
        await user.click(screen.getByRole('button', { name: 'Import tab' }));
        expect(screen.getByText(/study.txt/)).toBeTruthy();
        expect(screen.getByRole('status', { name: 'Analysis status' }).textContent).toMatch(/Ready to analyze/);
    });
    it('rejects unsupported formats before reading or replacing the score', () => {
        render(<Harness />); const file = textFile('score.gp', async () => source); chooseFile(file);
        expect(file.text).not.toHaveBeenCalled();
        expect(screen.getByRole('alert').textContent).toMatch(/plain-text/);
        expect(within(score()).getAllByRole('button', { name: /^Onset/ })).toHaveLength(1);
    });
    it('cancels a file read so it cannot replace newer input', async () => {
        const user = userEvent.setup(); render(<Harness />);
        let finish!: (value: string) => void;
        chooseFile(textFile('slow.txt', () => new Promise(resolve => { finish = resolve; })));
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        await user.click(screen.getByRole('button', { name: 'Import TAB…' }));
        fireEvent.change(editor(), { target: { value: source } });
        await act(async () => { finish('old tab'); });
        expect((editor() as HTMLTextAreaElement).value).toBe(source);
    });
    it('keeps the newer file when an older read finishes later', async () => {
        render(<Harness />); let finish!: (value: string) => void;
        chooseFile(textFile('old.txt', () => new Promise(resolve => { finish = resolve; })));
        chooseFile(textFile('new.txt', async () => source));
        await waitFor(() => expect((editor() as HTMLTextAreaElement).value).toBe(source));
        await act(async () => { finish('obsolete source'); });
        await userEvent.setup().click(screen.getByRole('button', { name: 'Import tab' }));
        expect(screen.getByText(/new.txt/)).toBeTruthy();
    });
});

describe('project replacement', () => {
    it('preserves the current score on invalid files and cancel, and clears history only after confirmed replacement', async () => {
        const user = userEvent.setup();
        const { encodeTabProject } = await import('@/features/tab-analysis/project');
        const saved = encodeTabProject(createTabAnalysisState());
        render(<Harness/>);
        await parseInput(user);
        await user.click(screen.getByRole('button', { name: 'Open project' }));
        const open = (content: string) => fireEvent.change(screen.getByLabelText('Open a THE MODUS project file'), {
            target: { files: [textFile('saved.modus.json', () => Promise.resolve(content))] },
        });
        open('{}');
        await screen.findByText('Choose a THE MODUS project file.');
        expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(false);
        open(saved);
        await screen.findByRole('button', { name: 'Replace current project' });
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onset(3)).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Open project' }));
        open(saved);
        await user.click(await screen.findByRole('button', { name: 'Replace current project' }));
        expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(true);
        expect(screen.getByRole('button', { name: 'String 1, onset 1, empty' })).toBeTruthy();
    });

    it('protects uncommitted fraction, IME and chord inputs at the file controls', async () => {
        const user = userEvent.setup();
        render(<Harness/>);
        const open = screen.getByRole('button', { name: 'Open project' });
        await user.click(screen.getByRole('button', { name: 'Edit position 1, bar 1, string 1' }));
        const numerator = screen.getByRole('textbox', { name: 'Start numerator' }) as HTMLInputElement;
        await user.type(numerator, '2');
        fireEvent.compositionStart(numerator);
        await user.click(open);
        expect(numerator.value).toBe('2');
        expect(document.activeElement).toBe(numerator);
        fireEvent.compositionEnd(numerator);
        await user.click(screen.getByRole('button', { name: 'Save to library' }));
        expect(screen.queryByRole('textbox', { name: 'Project name' })).toBeNull();
        expect(document.activeElement).toBe(numerator);
        await user.click(open);
        expect(screen.queryByRole('dialog')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Cancel start input' }));
        await user.click(screen.getByRole('button', { name: 'Close position editor' }));
        await user.click(screen.getByRole('button', { name: 'Next note' }));
        await user.keyboard('{Escape}');
        await user.click(onset(1));
        await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
        await user.click(screen.getByRole('button', { name: 'Add chord to selection' }));
        await user.click(open);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByRole('heading', { name: 'Add supplied chord' })).toBeTruthy();
    });
    it('starts a replacement ASCII score with its progression and analysis closed', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        await parseInput(user);
        await user.click(screen.getByRole('button', { name: 'More tools' }));
        await user.click(screen.getByRole('button', { name: 'Read with my chords' }));
        expect(screen.getByRole('region', { name: 'Supplied chord progression' })).toBeTruthy();
        await parseInput(user);
        await user.click(screen.getByRole('button', { name: 'Replace TAB' }));
        expect(screen.queryByRole('region', { name: 'Supplied chord progression' })).toBeNull();
        expect(screen.getByRole('button', { name: 'More tools' }).getAttribute('aria-expanded')).toBe('false');
    });

});
