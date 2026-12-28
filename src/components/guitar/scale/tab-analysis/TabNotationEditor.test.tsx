// @vitest-environment jsdom
import React, { useReducer } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { parseAsciiTab } from '@/domain/tab/ascii';
import type { TabDocument } from '@/domain/tab/types';
import { createTabAnalysisState, reduceTabAnalysis } from '@/features/tab-analysis/state';
import { TabMeasureEditor, TabNotationEditor } from './TabNotationEditor';
import { DurationChoices, durationLabel, durationShortcut } from './DurationChoices';

afterEach(cleanup);
function fixture(): TabDocument {
    const result = parseAsciiTab(['e|5-5-5|', 'B|3----|', 'G|-----|', 'D|-----|', 'A|-----|', 'E|-----|'].join('\n'));
    if (!result.ok) throw new Error('Invalid notation fixture');
    return result.document;
}
function Harness({ initial = fixture() }: { initial?: TabDocument }) {
    const [state, dispatch] = useReducer(reduceTabAnalysis, initial, document => ({
        ...createTabAnalysisState(), document, activeCell: { momentId: document.moments[0].id, string: 0 },
    }));
    return <>
        <TabMeasureEditor document={state.document!} measure={1} dispatch={dispatch} />
        <TabNotationEditor document={state.document!} cell={state.activeCell!} dispatch={dispatch} />
        {state.document!.moments.map((moment, index) => <button key={moment.id} onClick={() => dispatch({ type: 'set-active-cell', cell: { momentId: moment.id, string: state.activeCell!.string } })}>Position {index + 1}</button>)}
        <button onClick={() => dispatch({ type: 'set-active-cell', cell: { ...state.activeCell!, string: 0 } })}>First string</button>
        <button onClick={() => dispatch({ type: 'set-active-cell', cell: { ...state.activeCell!, string: 1 } })}>Second string</button>
        <button onClick={() => dispatch({ type: 'undo' })}>Undo</button><button onClick={() => dispatch({ type: 'redo' })}>Redo</button>
        <button onClick={() => dispatch({ type: 'analyze' })}>Read TAB patterns</button>
        <output data-testid="document">{JSON.stringify(state.document)}</output>
        <output data-testid="analysis-status">{state.analysisStatus}</output>
    </>;
}
const documentState = () => JSON.parse(screen.getByTestId('document').textContent!) as TabDocument;
const chooseMeter = (index: number) => {
    const picker = screen.getByRole('spinbutton', { name: 'Time signature' });
    fireEvent.keyDown(picker, { key: 'Home' });
    for (let step = 0; step < index; step++) fireEvent.keyDown(picker, { key: 'ArrowRight' });
};

describe('optional TAB notation input through the real reducer', () => {
    it('maps shortcuts to written quarter-note fractions and keeps non-duration keys available', () => {
        expect([...'wHqEsTdR'].map(durationShortcut)).toEqual([
            { numerator: 4, denominator: 1 }, { numerator: 2, denominator: 1 },
            { numerator: 1, denominator: 1 }, { numerator: 1, denominator: 2 },
            { numerator: 1, denominator: 4 }, { numerator: 1, denominator: 8 },
            { numerator: 3, denominator: 2 }, { numerator: 1, denominator: 3 },
        ]);
        expect(durationShortcut('u')).toBeNull();
        expect(durationShortcut('x')).toBeUndefined();
        expect(durationShortcut('1')).toBeUndefined();
        expect(durationLabel(durationShortcut('e'))).toBe('1/8');
        expect(durationLabel(null)).toBe('Mixed');
        expect(durationLabel()).toBe('?');
    });

    it('shows six direct choices in compact mode and no false selection for custom durations', async () => {
        const user = userEvent.setup();
        const changes: unknown[] = [];
        render(<DurationChoices compact value={{ numerator: 2, denominator: 7 }} onChange={value => changes.push(value)} />);
        expect(screen.getAllByRole('button')).toHaveLength(6);
        expect(screen.queryByRole('button', { pressed: true })).toBeNull();
        await user.tab();
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Unknown' }));
        await user.keyboard('{End}{ArrowLeft}');
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Eighth' }));
        expect(changes).toEqual([]);
        await user.keyboard('{Enter}');
        expect(changes).toEqual([{ numerator: 1, denominator: 2 }]);
    });

    it('accepts a suggested start only by request and protects the manual draft', async () => {
        const user = userEvent.setup();
        const initial = fixture();
        initial.moments[0].notes.forEach(note => { note.duration = { numerator: 1, denominator: 2 }; });
        render(<Harness initial={initial} />);
        await user.click(screen.getByRole('button', { name: 'Position 2' }));
        const suggestion = { name: 'Use suggested start · 1/2' };
        expect(screen.getByRole('button', suggestion)).toBeTruthy();
        expect(documentState().moments[1].beatOffset).toBeUndefined();
        await user.type(screen.getByRole('textbox', { name: 'Start numerator' }), '3');
        expect(screen.queryByRole('button', suggestion)).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Cancel start input' }));
        await user.click(screen.getByRole('button', suggestion));
        expect(documentState().moments[1].beatOffset).toEqual({ numerator: 1, denominator: 2 });
        expect(screen.queryByRole('button', suggestion)).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Undo' }));
        expect(documentState().moments[1].beatOffset).toBeUndefined();
        expect(screen.getByRole('button', suggestion)).toBeTruthy();
    });

    it('stores and resets meter without inventing duration, offsets, or measured timing', () => {
        render(<Harness />);
        expect(screen.getByRole('spinbutton', { name: 'Time signature' }).getAttribute('aria-valuetext')).toBe('Unspecified');
        expect(screen.getByRole('button', { name: 'Unknown', pressed: true })).toBeTruthy();
        chooseMeter(5);
        expect(documentState().meter).toEqual({ numerator: 6, denominator: 8 });
        chooseMeter(3);
        const written = documentState();
        expect(written.meter).toEqual({ numerator: 4, denominator: 4 });
        expect(written.timing).toBe('order-only');
        expect(written.moments.every(moment => !moment.beatOffset && moment.notes.every(note => !note.duration))).toBe(true);
        chooseMeter(0);
        expect(documentState().meter).toBeUndefined();
    });

    it('sets independent durations for chord notes and clears only the selected duration', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Eighth' }));
        await user.click(screen.getByRole('button', { name: 'Second string' }));
        await user.click(screen.getByRole('button', { name: 'Half' }));
        const notes = documentState().moments[0].notes;
        expect(notes.find(note => note.string === 0)?.duration).toEqual({ numerator: 1, denominator: 2 });
        expect(notes.find(note => note.string === 1)?.duration).toEqual({ numerator: 2, denominator: 1 });
        expect(notes).toHaveLength(2);
        await user.click(screen.getByRole('button', { name: 'Unknown' }));
        expect(documentState().moments[0].notes.find(note => note.string === 1)?.duration).toBeUndefined();
        expect(documentState().moments[0].notes.find(note => note.string === 0)?.duration).toEqual({ numerator: 1, denominator: 2 });
    });

    it('stores a normalized explicit offset, rejects a zero denominator and preserves it on meter changes', async () => {
        const user = userEvent.setup(); render(<Harness />);
        expect(screen.getByRole('button', { name: 'Set start' }).hasAttribute('disabled')).toBe(true);
        fireEvent.change(screen.getByRole('textbox', { name: 'Start numerator' }), { target: { value: '6' } });
        fireEvent.change(screen.getByRole('textbox', { name: 'Start denominator' }), { target: { value: '0' } });
        expect(screen.getByRole('button', { name: 'Set start' }).hasAttribute('disabled')).toBe(true);
        fireEvent.change(screen.getByRole('textbox', { name: 'Start denominator' }), { target: { value: '4' } });
        await user.click(screen.getByRole('button', { name: 'Set start' }));
        expect(documentState().moments[0].beatOffset).toEqual({ numerator: 3, denominator: 2 });
        expect((screen.getByRole('textbox', { name: 'Start numerator' }) as HTMLInputElement).value).toBe('3');
        chooseMeter(5);
        expect(documentState().moments[0].beatOffset).toEqual({ numerator: 3, denominator: 2 });
        await user.click(screen.getByRole('button', { name: 'Clear start' }));
        expect(documentState().moments[0].beatOffset).toBeUndefined();
        expect(screen.queryByRole('button', { name: 'Clear start' })).toBeNull();
    });

    it('distinguishes whole-position rest from empty and supports duration plus undo/redo', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Rest' }));
        expect(documentState().moments[0].notes).toHaveLength(0);
        expect(documentState().moments[0].rest).toEqual({});
        expect(screen.getByRole('button', { name: 'Rest' }).getAttribute('aria-pressed')).toBe('true');
        await user.click(screen.getByRole('button', { name: 'Quarter' }));
        expect(documentState().moments[0].rest).toEqual({ duration: { numerator: 1, denominator: 1 } });
        await user.click(screen.getByRole('button', { name: 'Undo' }));
        expect(documentState().moments[0].rest?.duration).toBeUndefined();
        await user.click(screen.getByRole('button', { name: 'Redo' }));
        expect(documentState().moments[0].rest?.duration).toEqual({ numerator: 1, denominator: 1 });
        await user.click(screen.getByRole('button', { name: 'Rest' }));
        expect(documentState().moments[0].rest).toBeUndefined();
        expect(documentState().moments[0].notes).toHaveLength(0);
        expect(screen.queryByRole('toolbar', { name: 'Duration' })).toBeNull();
    });

    it('marks only the chosen string muted and does not give a mute a rest duration', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Mute x' }));
        expect(documentState().moments[0].mutes).toEqual([{ string: 0 }]);
        expect(documentState().moments[0].notes.map(note => note.string)).toEqual([1]);
        expect(documentState().moments[0].rest).toBeUndefined();
        expect(screen.queryByRole('toolbar', { name: 'Duration' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Mute x' }));
        expect(documentState().moments[0].mutes).toBeUndefined();
        expect(documentState().moments[0].notes.map(note => note.string)).toEqual([1]);
    });

    it('authors explicit tie continuity and independent continuation duration with undo/redo', async () => {
        const user = userEvent.setup(); render(<Harness />);
        expect(screen.getByRole('button', { name: 'Tie previous' }).hasAttribute('disabled')).toBe(true);
        const origin = documentState().moments[0].notes.find(note => note.string === 0)!;
        await user.click(screen.getByRole('button', { name: 'Position 2' }));
        expect(screen.getByRole('button', { name: 'Tie previous' }).hasAttribute('disabled')).toBe(false);
        await user.click(screen.getByRole('button', { name: 'Tie previous' }));
        expect(documentState().moments[1].notes).toHaveLength(0);
        expect(documentState().moments[1].sustains).toEqual([{ noteId: origin.id }]);
        await user.click(screen.getByRole('button', { name: 'Half' }));
        expect(documentState().moments[1].sustains).toEqual([{ noteId: origin.id, duration: { numerator: 2, denominator: 1 } }]);
        expect(documentState().moments[0].notes.find(note => note.id === origin.id)?.duration).toBeUndefined();
        await user.click(screen.getByRole('button', { name: 'Position 3' }));
        await user.click(screen.getByRole('button', { name: 'Tie previous' }));
        expect(documentState().moments[2].sustains).toEqual([{ noteId: origin.id }]);
        await user.click(screen.getByRole('button', { name: 'Undo' }));
        expect(documentState().moments[2].sustains).toBeUndefined();
        expect(documentState().moments[2].notes).toHaveLength(1);
        await user.click(screen.getByRole('button', { name: 'Redo' }));
        expect(documentState().moments[2].sustains).toEqual([{ noteId: origin.id }]);
    });

    it('shows technique metadata without converting bend targets into note attacks', () => {
        const score = fixture(), origin = score.moments[0].notes[0], target = score.moments[1].notes[0];
        origin.techniques = [{ kind: 'hammer-on', toNoteId: target.id }, { kind: 'pull-off', toNoteId: target.id },
            { kind: 'slide', toNoteId: target.id }, { kind: 'bend', targetFret: 7, notation: 'b7' },
            { kind: 'release', targetFret: 5, notation: 'r5' }, { kind: 'vibrato', notation: '~~' }];
        render(<Harness initial={score} />);
        expect(screen.getByText(/^Techniques:/).textContent).toBe('Techniques: hammer-on to fret 5 · pull-off to fret 5 · slide to fret 5 · bend target 7 (fret-equivalent) · release target 5 (fret-equivalent) · vibrato');
        expect(documentState().moments[0].notes[0].fret).toBe(5);
        expect(documentState().moments[0].notes).toHaveLength(2);
    });

    it('marks prior analysis stale on optional input changes while preserving the order-only document', async () => {
        const user = userEvent.setup(); render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Read TAB patterns' }));
        expect(screen.getByTestId('analysis-status').textContent).toBe('fresh');
        await user.click(screen.getByRole('button', { name: 'Eighth' }));
        expect(screen.getByTestId('analysis-status').textContent).toBe('stale');
        await user.click(screen.getByRole('button', { name: 'Read TAB patterns' }));
        expect(screen.getByTestId('analysis-status').textContent).toBe('fresh');
        expect(documentState().timing).toBe('order-only');
    });
});
