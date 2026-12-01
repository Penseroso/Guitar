// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyzeTabSelection } from '@/domain/tab/analysis';
import { buildTabScoreAnnotations } from '@/domain/tab/annotations';
import { parseAsciiTab } from '@/domain/tab/ascii';
import { parseTabChordSymbol } from '@/domain/tab/chord-symbol';
import type { SuppliedTabChord } from '@/domain/tab/supplied-harmony';
import { TabScoreView } from './TabScoreView';

afterEach(cleanup);

function renderScore(grip: string, supplied?: string, end = 0) {
    // Two identical grips at distinct positions test that a match stays on its own column.
    const parsed = parseAsciiTab([...grip].map((fret, index) => `${'eBGDAE'[index]}|${fret}-${fret}|`).join('\n'));
    if (!parsed.ok) throw new Error('Invalid fixture');
    const document = parsed.document;
    const context = { chord: null, scale: null, frame: null };
    const analysis = analyzeTabSelection(document, { start: 0, end: 1 }, context);
    const annotations = buildTabScoreAnnotations(analysis, context);
    const firstId = document.moments[0].id;
    const initial: SuppliedTabChord[] = supplied ? [{
        id: 'user', chord: parseTabChordSymbol(supplied)!, scoreId: 1,
        binding: { kind: 'positions', firstId, lastId: document.moments[end].id },
    }] : [];
    function Score() {
        const [entries, setEntries] = React.useState(initial);
        return <TabScoreView document={document} selection={{ start: 0, end: 0 }}
            annotations={annotations} harmony={{ scoreId: 1, originsRevision: 1, suppliedHarmony: entries }}
            extend={false} focusedNoteId={null} onSelect={vi.fn()}
            onEdit={action => { if (action.type === 'save-supplied-chord') setEntries([action.entry]); }}
            activeCell={{ momentId: firstId, string: 0 }} onActiveCellChange={vi.fn()} onSetFret={vi.fn()} onUndo={vi.fn()} onRedo={vi.fn()} />;
    }
    render(<Score />);
}

describe('chord names and observed grips on the score', () => {
    it.each([0, 1])('merges the source-column match and keeps other attacks independently inspectable (range endpoint %i)', async end => {
        renderScore('100023', 'G7', end);
        const label = screen.getByRole('button', { name: 'G7, supplied chord', description: /fretted notes/ });
        expect(screen.getAllByRole('button', { name: 'G7, chord annotation' })).toHaveLength(1);
        await userEvent.click(label);
        const editor = screen.getByRole('dialog', { name: 'Chord at position 1' });
        expect(within(editor).getByText('✓ G7')).toBeTruthy();
        expect(within(editor).getByLabelText('Observed pitches').textContent).toBe('G · B · D · F');
    });

    it.each(['G7/B', 'G7/G', 'G'])('preserves an observed G7 alongside the supplied %s', supplied => {
        renderScore('100023', supplied);
        expect(screen.getByRole('button', { name: supplied + ', supplied chord' }).title).not.toMatch(/matches/i);
        expect(screen.getAllByRole('button', { name: 'G7, chord annotation' })).toHaveLength(2);
    });

    it('returns keyboard focus to the adopted name while the alternate remains available', async () => {
        renderScore('01020-');
        await userEvent.click(screen.getAllByRole('button', { name: 'C6 · Am7, chord annotation' })[0]);
        await userEvent.click(screen.getByRole('button', { name: 'Use Am7 at position 1' }));
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Am7, supplied chord' }));
        expect(screen.getByRole('button', { name: 'C6, chord annotation' }).textContent).toBe('C6?');
    });

    it('keeps an assigned name without a verification claim on a single-note position', async () => {
        renderScore('1-----', 'G7');
        const supplied = screen.getByRole('button', { name: 'G7, supplied chord' });
        expect(supplied.title).not.toMatch(/matches/i);
        await userEvent.click(supplied);
        expect(within(screen.getByRole('dialog')).queryByText('✓ G7')).toBeNull();
    });

    it('retains alternate interpretations and their full evidence for an ambiguous set', async () => {
        renderScore('01020-', 'C6');
        const other = screen.getByRole('button', { name: 'Am7, chord annotation' });
        expect(other.textContent).toBe('Am7?');
        expect(screen.getByRole('button', { name: 'C6 · Am7, chord annotation' })).toBeTruthy();
        await userEvent.click(other);
        expect(screen.getByRole('note', { name: 'Annotation detail' }).textContent).toContain('C6');
        expect(screen.getByRole('note', { name: 'Annotation detail' }).textContent).toContain('Am7');
    });
});
