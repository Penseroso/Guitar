import { describe, expect, it } from 'vitest';
import { createEmptyTabDocument } from '@/domain/tab/editing';
import { parseAsciiTab } from '@/domain/tab/ascii';
import { analyzeTabSelection } from '@/domain/tab/analysis';
import { createTabAnalysisState, reduceTabAnalysis, type TabAnalysisAction, type TabAnalysisState } from './state';
import { decodeTabProject, encodeTabProject } from './project';

const body = '5h7p5-7/9\\7-10~~-5b7r5-x';
const source = ['e', 'B', 'G', 'D', 'A', 'E'].map((label, index) => `${label}|${index ? '-'.repeat(body.length) : body}|`).join('\n');
function imported() {
    const parsed = parseAsciiTab(source);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    return reduceTabAnalysis(reduceTabAnalysis(createTabAnalysisState(), { type: 'set-source', source, name: 'techniques.tab' }), { type: 'parsed', result: parsed });
}
function edit(state: TabAnalysisState, action: TabAnalysisAction) { return reduceTabAnalysis(state, action); }
const quarter = { numerator: 1, denominator: 1 };
const eighth = { numerator: 1, denominator: 2 };

describe('rhythm entry', () => {
    it('remembers a normalized duration on an empty cell without altering the score, history or analysis', () => {
        const base = edit(createTabAnalysisState(), { type: 'analyze' });
        const state = edit(base, { type: 'choose-duration', duration: { numerator: 2, denominator: 4 } });
        expect(state.entryDuration).toEqual(eighth);
        expect(state.document).toBe(base.document);
        expect(state.past).toBe(base.past);
        expect(state.analysisStatus).toBe('fresh');
        expect(edit(state, { type: 'choose-duration', duration: eighth })).toBe(state);
        expect(edit(state, { type: 'choose-duration', duration: { numerator: 0, denominator: 1 } })).toBe(state);
        const project = decodeTabProject(encodeTabProject(state));
        expect(project).not.toHaveProperty('entryDuration');
        expect(edit(state, { type: 'open-project', project }).entryDuration).toBeUndefined();
        const example = edit(state, { type: 'load-example', name: 'example', result: parseAsciiTab(source) });
        expect(example.entryDuration).toBeUndefined();
        expect(example.document!.moments[0].notes[0].duration).toBeUndefined();
    });

    it('uses the preference only on new frets, including continuous entry, and never writes a start', () => {
        let state = createTabAnalysisState();
        const momentId = state.activeCell!.momentId;
        state = edit(state, { type: 'set-fret', momentId, string: 1, fret: 3 });
        state = edit(state, { type: 'choose-duration', duration: eighth });
        state = edit(state, { type: 'set-fret', momentId, string: 0, fret: 0 });
        state = edit(state, { type: 'set-fret', momentId, string: 1, fret: 5 });
        expect(state.document!.moments[0].notes.map(n => n.duration)).toEqual([eighth, undefined]);
        state = edit(state, { type: 'choose-duration', duration: quarter });
        expect(state.document!.moments[0].notes.map(n => n.duration)).toEqual([quarter, undefined]);
        state = edit(state, { type: 'set-duration', momentId, string: 0, duration: eighth });
        state = edit(state, { type: 'set-fret', momentId, string: 0, fret: 12 });
        const next = edit(state, { type: 'insert-moment', afterId: momentId, input: { string: 2, fret: 7 } });
        expect(next.document!.moments[0].notes.map(n => n.duration)).toEqual([eighth, undefined, quarter]);
        expect(next.document!.moments.every(m => !m.beatOffset)).toBe(true);
        expect(edit(next, { type: 'undo' }).document).toBe(state.document);
    });

    it('commits a pending fret and chosen duration in one undo step with stable selection and IDs', () => {
        const base = createTabAnalysisState();
        const input = { ...base.activeCell!, fret: 12 };
        const state = edit(base, { type: 'choose-duration', duration: eighth, input });
        const note = state.document!.moments[0].notes[0];
        expect(note).toMatchObject({ id: `edit-note-${base.nextId}`, fret: 12, duration: eighth });
        expect(state.nextId).toBe(base.nextId + 1);
        expect(state.selection).toEqual(base.selection);
        expect(edit(state, { type: 'undo' }).document).toBe(base.document);
        const unchanged = edit(state, { type: 'choose-duration', duration: quarter, input });
        expect(unchanged.nextId).toBe(state.nextId);
        expect(unchanged.document!.moments[0].notes[0]).toMatchObject({ id: note.id, duration: quarter });
        const invalid = edit(state, { type: 'choose-duration', duration: quarter, input: { ...input, fret: 37 } });
        expect(invalid).toBe(state);
    });

    it('applies or clears the whole selection in one edit, preserving starts, links and unselected events', () => {
        let state: TabAnalysisState = { ...createTabAnalysisState(), document: createEmptyTabDocument(5), nextId: 5 };
        const [a, b, c, d, e] = state.document!.moments.map(m => m.id);
        state = edit(state, { type: 'set-fret', momentId: a, string: 0, fret: 5 });
        state = edit(state, { type: 'set-fret', momentId: a, string: 1, fret: 5 });
        state = edit(state, { type: 'set-sustain', momentId: b, string: 0, enabled: true });
        state = edit(state, { type: 'set-rest', momentId: c, enabled: true });
        state = edit(state, { type: 'set-beat-offset', momentId: c, offset: quarter });
        state = edit(state, { type: 'set-mute', momentId: d, string: 3, enabled: true });
        state = edit(state, { type: 'set-fret', momentId: e, string: 2, fret: 4 });
        state = edit(state, { type: 'select', selection: { start: 3, end: 0 } });
        state = edit(state, { type: 'analyze' });
        const timed = edit(state, { type: 'choose-duration', duration: eighth });
        const moments = timed.document!.moments;
        expect(moments[0].notes.map(n => n.duration)).toEqual([eighth, eighth]);
        expect(moments[1].sustains).toEqual([{ noteId: moments[0].notes[0].id, duration: eighth }]);
        expect(moments[2]).toMatchObject({ beatOffset: quarter, rest: { duration: eighth } });
        expect(moments[3]).toBe(state.document!.moments[3]);
        expect(moments[4]).toBe(state.document!.moments[4]);
        expect(timed.analysisStatus).toBe('stale');
        expect(edit(timed, { type: 'choose-duration', duration: eighth })).toBe(timed);
        const undo = edit(timed, { type: 'undo' });
        expect(undo.document).toBe(state.document);
        expect(edit(undo, { type: 'redo' }).document).toBe(timed.document);
        const cleared = edit(timed, { type: 'choose-duration' });
        expect(cleared.entryDuration).toBeUndefined();
        expect(cleared.document).toEqual(state.document);
    });
});

describe('input metadata in the canonical TAB session', () => {
    it('copies internal technique links and durations without stale targets, source coordinates or onset guesses', () => {
        const state = imported();
        const momentId = state.document!.moments[0].id;
        const timed = edit(state, { type: 'set-duration', momentId, string: 0, duration: quarter });
        const offset = edit(timed, { type: 'set-beat-offset', momentId, offset: quarter });
        const duplicated = edit(offset, { type: 'duplicate-moments', selection: { start: 0, end: 1 } });
        const reopened = decodeTabProject(encodeTabProject(duplicated));
        const [original, , first, second] = reopened.document.moments;
        expect(original.notes[0].source).not.toBeNull();
        expect(first.beatOffset).toBeUndefined();
        expect(first.notes[0]).toMatchObject({ source: null, duration: quarter });
        expect(first.notes[0].techniques).toEqual([{ kind: 'hammer-on', notation: 'h', toNoteId: second.notes[0].id }]);
        expect(second.notes[0].techniques).toBeUndefined();
    });
    it('preserves metadata and IDs through safe split, join, append and structural undo/redo; refuses unknown origins', () => {
        let state = imported();
        const first = state.document!.moments[0].id;
        const second = state.document!.moments[1].id;
        state = edit(state, { type: 'set-meter', meter: { numerator: 6, denominator: 8 } });
        state = edit(state, { type: 'set-duration', momentId: first, string: 0, duration: quarter });
        state = edit(state, { type: 'set-beat-offset', momentId: first, offset: { numerator: 0, denominator: 1 } });
        const original = state;
        const split = edit(state, { type: 'split-measure', afterId: first });
        expect(split.document!.measureCount).toBe(2);
        expect(split.document!.moments.map(moment => moment.id)).toEqual(original.document!.moments.map(moment => moment.id));
        expect(split.document!.moments[0]).toEqual(original.document!.moments[0]);
        expect(split.document!.moments[1].notes).toEqual(original.document!.moments[1].notes);
        const joined = edit(split, { type: 'join-measure', afterId: first });
        expect(joined.document!.measureCount).toBe(1);
        expect(joined.document!.moments.map(moment => moment.notes)).toEqual(original.document!.moments.map(moment => moment.notes));
        expect(joined.document!.meter).toEqual(original.document!.meter);
        expect(edit(joined, { type: 'undo' }).document).toBe(split.document);
        expect(edit(edit(joined, { type: 'undo' }), { type: 'redo' }).document).toBe(joined.document);
        const appended = edit(joined, { type: 'add-measures', count: 1 });
        expect(appended.document!.moments.slice(0, -1)).toEqual(joined.document!.moments);
        expect(appended.document!.moments.at(-1)).toMatchObject({ notes: [], measure: 2 });
        expect(appended.document!.moments.at(-1)!.beatOffset).toBeUndefined();
        const timedSplit = edit(split, { type: 'set-beat-offset', momentId: second, offset: { numerator: 0, denominator: 1 } });
        expect(edit(timedSplit, { type: 'join-measure', afterId: first })).toBe(timedSplit);
        const timedOriginal = edit(original, { type: 'set-beat-offset', momentId: second, offset: quarter });
        expect(edit(timedOriginal, { type: 'split-measure', afterId: first })).toBe(timedOriginal);
    });
    it('retains imported connectors, bend targets and mute events through timing edits and import undo/redo', () => {
        const base = createTabAnalysisState();
        const state = imported();
        const original = state.document!;
        expect(original.moments.flatMap(moment => moment.notes).map(note => note.fret)).toEqual([5, 7, 5, 7, 9, 7, 10, 5]);
        expect(original.moments.at(-1)?.mutes).toHaveLength(1);
        expect(original.moments.at(-2)?.notes[0].techniques?.map(item => item.kind)).toEqual(['bend', 'release']);
        const changed = edit(state, { type: 'set-meter', meter: { numerator: 6, denominator: 8 } });
        expect(changed.document!.moments).toBe(original.moments);
        const undone = edit(changed, { type: 'undo' });
        expect(undone.document).toBe(original);
        const beforeImport = edit(undone, { type: 'undo' });
        expect(beforeImport.document).toEqual(base.document);
        expect(edit(beforeImport, { type: 'redo' }).document).toBe(original);
        expect(edit(edit(beforeImport, { type: 'redo' }), { type: 'redo' }).document).toBe(changed.document);
    });

    it('makes each optional input edit undoable and invalidates the explicit analysis snapshot', () => {
        let state = imported();
        state = edit(state, { type: 'analyze' });
        const id = state.document!.moments[0].id;
        const actions: TabAnalysisAction[] = [
            { type: 'set-meter', meter: { numerator: 3, denominator: 4 } },
            { type: 'set-beat-offset', momentId: id, offset: { numerator: 0, denominator: 1 } },
            { type: 'set-duration', momentId: id, string: 0, duration: quarter },
            { type: 'set-rest', momentId: id, enabled: true },
            { type: 'set-duration', momentId: id, string: 0, duration: { numerator: 3, denominator: 2 } },
            { type: 'set-mute', momentId: id, string: 0, enabled: true },
        ];
        for (const action of actions) {
            const before = state;
            state = edit(before, action);
            expect(state.analysisStatus).toBe('stale');
            expect(state.past.length).toBe(before.past.length + 1);
            expect(state.document?.timing).toBe('order-only');
            expect(edit(state, { type: 'undo' }).document).toBe(before.document);
            expect(edit(edit(state, { type: 'undo' }), { type: 'redo' }).document).toBe(state.document);
        }
        expect(state.document!.moments[0].rest).toBeUndefined();
        expect(state.document!.moments[0].notes).toEqual([]);
        expect(state.document!.moments[0].mutes).toEqual([{ string: 0 }]);
        const empty = edit(state, { type: 'set-fret', momentId: id, string: 0, fret: null });
        expect(empty.document!.moments[0].mutes).toBeUndefined();
        expect(empty.document!.moments[0].rest).toBeUndefined();
    });

    it('preserves separate chord durations and explicit tie continuity without synthesizing an attack', () => {
        let state: TabAnalysisState = { ...createTabAnalysisState(), document: createEmptyTabDocument(3), nextId: 3 };
        const [first, second, third] = state.document!.moments.map(moment => moment.id);
        state = edit(state, { type: 'set-fret', momentId: first, string: 0, fret: 5 });
        state = edit(state, { type: 'set-fret', momentId: first, string: 1, fret: 5 });
        state = edit(state, { type: 'set-duration', momentId: first, string: 0, duration: { numerator: 2, denominator: 1 } });
        state = edit(state, { type: 'set-duration', momentId: first, string: 1, duration: quarter });
        const originalId = state.document!.moments[0].notes[0].id;
        state = edit(state, { type: 'set-sustain', momentId: second, string: 0, enabled: true });
        state = edit(state, { type: 'set-sustain', momentId: third, string: 0, enabled: true });
        expect(state.document!.moments.slice(1, 3).map(moment => moment.sustains)).toEqual([[{ noteId: originalId }], [{ noteId: originalId }]]);
        expect(state.document!.moments.slice(1, 3).flatMap(moment => moment.notes)).toEqual([]);
        const beforeMute = state;
        state = edit(state, { type: 'set-mute', momentId: second, string: 0, enabled: true });
        expect(state.document!.moments[2].sustains).toBeUndefined();
        expect(edit(state, { type: 'undo' }).document).toBe(beforeMute.document);
        expect(beforeMute.document!.moments[0].notes.map(note => note.duration)).toEqual([{ numerator: 2, denominator: 1 }, quarter]);
    });

    it('keeps pitch-only analysis identical after imported timing and technique metadata is cleared or added', () => {
        const state = imported();
        const original = state.document!;
        const plain = { ...original, moments: original.moments.map(moment => ({ ...moment, notes: moment.notes.map(note => {
            const value = { ...note }; delete value.techniques; return value;
        }) })) };
        const decorated = edit(edit(state, { type: 'set-meter', meter: { numerator: 7, denominator: 8 } }), {
            type: 'set-duration', momentId: original.moments[0].id, string: 0, duration: quarter,
        }).document!;
        const summarize = (document: typeof original) => {
            const result = analyzeTabSelection(document, { start: 0, end: document.moments.length - 1 }, { scale: null, chord: null, frame: null });
            return { candidates: result.candidates, roman: result.roman, arpeggios: result.arpeggios,
                melodicRuns: result.melodicRuns, harmonicSpans: result.harmonicSpans, progression: result.progressionReadings };
        };
        expect(summarize(decorated)).toEqual(summarize(plain));
    });
});
