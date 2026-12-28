import { TAB_TUNINGS, type TabDocument, type TabFraction, type TabMoment } from './types';
import { normalizeTabFraction, sanitizeTabLinks } from './input-capabilities';
export { setTabMeter, setTabBeatOffset, setTabDuration, setTabRest, setTabMute, setTabSustain, canSustainFromPrevious } from './input-capabilities';

export const MAX_EDITABLE_TAB_MOMENTS = 1_024;

export function createEmptyTabDocument(count = 1, measureCount = 1): TabDocument {
    const length = Number.isInteger(count) ? Math.max(1, Math.min(MAX_EDITABLE_TAB_MOMENTS, count)) : 1;
    const measures = Number.isInteger(measureCount) ? Math.max(1, Math.min(length, measureCount)) : 1;
    return {
        format: 'authored', timing: 'order-only', source: '',
        tuningMidi: [...TAB_TUNINGS[0].midi], capo: 0, measureCount: measures,
        moments: Array.from({ length }, (_, index) => ({
            id: `edit-moment-${index}`, index, measure: Math.floor(index * measures / length) + 1, column: index + 1, notes: [],
        })),
    };
}

function replaceMoments(document: TabDocument, moments: TabMoment[], invalidated: ReadonlySet<string> = new Set()): TabDocument {
    return {
        ...document, format: 'authored',
        moments: sanitizeTabLinks(moments, invalidated).map((moment, index) => moment.index === index ? moment : { ...moment, index }),
        measureCount: Math.max(document.measureCount, 1, ...moments.map(moment => moment.measure)),
    };
}

/** Invalid input and no-op edits return the original document without losing its provenance. */
export function setTabFret(document: TabDocument, momentId: string, string: number, fret: number | null, noteId: string, entryDuration?: TabFraction): TabDocument {
    if (!Number.isInteger(string) || string < 0 || string >= 6) return document;
    if (fret !== null && (!Number.isInteger(fret) || fret < 0 || fret > 36)) return document;
    const index = document.moments.findIndex(moment => moment.id === momentId);
    if (index < 0) return document;
    const moment = document.moments[index];
    const old = moment.notes.find(note => note.string === string);
    const hasMute = moment.mutes?.some(mute => mute.string === string);
    const originalNotes = new Map(document.moments.flatMap(item => item.notes).map(note => [note.id, note]));
    const hasSustain = moment.sustains?.some(sustain => originalNotes.get(sustain.noteId)?.string === string);
    if ((fret === null && !old && !hasMute && !hasSustain && !moment.rest) || old?.fret === fret) return document;
    const midi = document.tuningMidi[string] + document.capo + (fret ?? 0);
    if (!Number.isInteger(midi) || midi < 0 || midi > 127) return document;
    if (fret !== null && !old && document.moments.some(item => item.notes.some(note => note.id === noteId))) return document;
    const notes = moment.notes.filter(note => note.string !== string);
    // Correcting a fret leaves even an unknown duration untouched.
    const duration = old ? old.duration : entryDuration && normalizeTabFraction(entryDuration);
    if (fret !== null) notes.push({ id: old?.id ?? noteId, string, fret, midi, pitchClass: midi % 12, source: null,
        ...(duration ? { duration } : {}) });
    notes.sort((a, b) => a.string - b.string);
    const changed = { ...moment, notes };
    const mutes = moment.mutes?.filter(mute => mute.string !== string);
    const sustains = moment.sustains?.filter(sustain => originalNotes.get(sustain.noteId)?.string !== string);
    if (mutes?.length) changed.mutes = mutes; else delete changed.mutes;
    if (sustains?.length) changed.sustains = sustains; else delete changed.sustains;
    delete changed.rest;
    return replaceMoments(document, document.moments.map((item, offset) => offset === index ? changed : item), old ? new Set([old.id]) : new Set());
}

/** A timed but empty position can receive pasted events at its original onset. */
export function isEmptyTabMoment(moment: TabMoment): boolean {
    return !moment.notes.length && !moment.rest && !moment.mutes?.length && !moment.sustains?.length;
}

function hasPositionContent(moment: TabMoment): boolean {
    return !isEmptyTabMoment(moment) || !!moment.beatOffset;
}

function clearPosition(moment: TabMoment): TabMoment {
    const changed = { ...moment, notes: [] };
    delete changed.rest; delete changed.mutes; delete changed.sustains; delete changed.beatOffset;
    return changed;
}

export function insertTabMoment(document: TabDocument, afterId: string, momentId: string): TabDocument {
    if (document.moments.length >= MAX_EDITABLE_TAB_MOMENTS || document.moments.some(moment => moment.id === momentId)) return document;
    const index = document.moments.findIndex(moment => moment.id === afterId);
    if (index < 0) return document;
    const after = document.moments[index];
    const moment: TabMoment = { id: momentId, index: index + 1, measure: after.measure, column: index + 2, notes: [] };
    const moments = [...document.moments];
    moments.splice(index + 1, 0, moment);
    return replaceMoments(document, moments);
}

/**
 * Copy ordered positions from an immutable score snapshot into one target bar.
 * Bar-local starts and source coordinates belong to the original score. Keep
 * only links with both endpoints in the copy, even when pasting into that score.
 */
export function pasteTabMoments(
    document: TabDocument, afterId: string, source: readonly TabMoment[], nextId: number, mode: 'duplicate' | 'paste',
) {
    const target = document.moments.find(moment => moment.id === afterId);
    if (!target || !source.length) return null;
    const replace = mode === 'paste' && isEmptyTabMoment(target);
    const start = replace ? target.index : target.index + 1;
    if (document.moments.length + source.length - (replace ? 1 : 0) > MAX_EDITABLE_TAB_MOMENTS) return null;

    const copies = structuredClone([...source]);
    const noteIds = new Map<string, string>();
    for (const [offset, copy] of copies.entries()) {
        const reuse = replace && offset === 0;
        copy.id = reuse ? target.id : `edit-moment-${nextId++}`;
        copy.measure = target.measure;
        copy.index = start + offset;
        copy.column = reuse ? target.column : copy.index + 1;
        if (reuse && target.beatOffset) copy.beatOffset = target.beatOffset;
        else delete copy.beatOffset;
        for (const mute of copy.mutes ?? []) delete mute.source;
        for (const note of copy.notes) {
            const midi = document.tuningMidi[note.string] + document.capo + note.fret;
            if (!Number.isInteger(midi) || midi < 0 || midi > 127 || noteIds.has(note.id)) return null;
            const id = `edit-note-${nextId++}`;
            noteIds.set(note.id, id);
            note.id = id;
            note.source = null;
            note.midi = midi;
            note.pitchClass = midi % 12;
        }
    }
    // Allocate every ID first: ties point backward and technique links point forward.
    for (const copy of copies) {
        for (const note of copy.notes) {
            if (!note.techniques) continue;
            note.techniques = note.techniques.filter(item => !('toNoteId' in item) || noteIds.has(item.toNoteId));
            for (const item of note.techniques) {
                delete item.source;
                if ('toNoteId' in item) item.toNoteId = noteIds.get(item.toNoteId)!;
            }
            if (!note.techniques.length) delete note.techniques;
        }
        if (copy.sustains) {
            copy.sustains = copy.sustains.filter(link => noteIds.has(link.noteId));
            for (const link of copy.sustains) link.noteId = noteIds.get(link.noteId)!;
            if (!copy.sustains.length) delete copy.sustains;
        }
    }
    const moments = [...document.moments];
    moments.splice(start, replace ? 1 : 0, ...copies);
    return { document: replaceMoments(document, moments), nextId, selection: { start, end: start + copies.length - 1 } };
}

/** Keep every measure editable: deleting its final position clears that position. */
export function deleteTabMoment(document: TabDocument, momentId: string): TabDocument {
    const moment = document.moments.find(item => item.id === momentId);
    if (!moment) return document;
    if (document.moments.filter(item => item.measure === moment.measure).length === 1) return hasPositionContent(moment)
        ? replaceMoments(document, document.moments.map(item => item.id === momentId ? clearPosition(item) : item)) : document;
    return replaceMoments(document, document.moments.filter(item => item.id !== momentId));
}

/** Delete positions atomically, retaining one empty stable position in every explicit measure. */
export function deleteTabMoments(document: TabDocument, momentIds: readonly string[]): TabDocument {
    const selectedIds = new Set(momentIds);
    if (!document.moments.some(moment => selectedIds.has(moment.id))) return document;
    const measures = new Map<number, TabMoment[]>();
    for (const moment of document.moments) {
        const entries = measures.get(moment.measure) ?? [];
        entries.push(moment);
        measures.set(moment.measure, entries);
    }
    const retainedIds = new Set([...measures.values()]
        .filter(entries => entries.every(moment => selectedIds.has(moment.id)))
        .map(entries => entries[0].id));
    let changed = false;
    const moments = document.moments.flatMap(moment => {
        if (!selectedIds.has(moment.id)) return [moment];
        if (!retainedIds.has(moment.id)) {
            changed = true;
            return [];
        }
        if (!hasPositionContent(moment)) return [moment];
        changed = true;
        return [clearPosition(moment)];
    });
    if (!changed) return document;
    const columns = new Map<number, number>();
    return replaceMoments(document, moments.map(moment => {
        const column = (columns.get(moment.measure) ?? 0) + 1;
        columns.set(moment.measure, column);
        return moment.column === column ? moment : { ...moment, column };
    }));
}

/** Append explicitly authored measures. Positions establish order, never meter or duration. */
export function appendTabMeasures(document: TabDocument, count: number, momentIds: string[], positionsPerMeasure = 1): TabDocument {
    if (!Number.isInteger(count) || count < 1 || !Number.isInteger(positionsPerMeasure) || positionsPerMeasure < 1
        || momentIds.length !== count * positionsPerMeasure || document.moments.length + momentIds.length > MAX_EDITABLE_TAB_MOMENTS
        || document.measureCount + count > MAX_EDITABLE_TAB_MOMENTS
        || new Set(momentIds).size !== momentIds.length || momentIds.some(id => document.moments.some(moment => moment.id === id))) return document;
    const added = momentIds.map((id, offset): TabMoment => ({
        id, index: document.moments.length + offset, column: offset % positionsPerMeasure + 1,
        measure: document.measureCount + Math.floor(offset / positionsPerMeasure) + 1, notes: [],
    }));
    return replaceMoments({ ...document, measureCount: document.measureCount + count }, [...document.moments, ...added]);
}

/** Moving timed positions to a new bar needs an explicitly supplied new timing origin. */
export function hasTabSplitTimingConflict(document: TabDocument, afterId: string): boolean {
    const index = document.moments.findIndex(moment => moment.id === afterId);
    return index >= 0 && document.moments.slice(index + 1).some(moment => moment.measure === document.moments[index].measure && moment.beatOffset);
}

/** A join also changes the following bar's timing origin. Never guess that origin. */
export function hasTabJoinTimingConflict(document: TabDocument, afterId: string): boolean {
    const index = document.moments.findIndex(moment => moment.id === afterId);
    const next = index >= 0 ? document.moments[index + 1] : undefined;
    return !!next && next.measure !== document.moments[index].measure
        && document.moments.some(moment => moment.measure === next.measure && moment.beatOffset);
}

/** Remove the boundary after a position, preserving IDs, durations and authored links. */
export function joinTabMeasure(document: TabDocument, afterId: string): TabDocument {
    const index = document.moments.findIndex(moment => moment.id === afterId);
    const next = index >= 0 ? document.moments[index + 1] : undefined;
    if (!next || next.measure !== document.moments[index].measure + 1 || hasTabJoinTimingConflict(document, afterId)) return document;
    const moments = document.moments.map(moment => moment.measure >= next.measure ? { ...moment, measure: moment.measure - 1 } : moment);
    const columns = new Map<number, number>();
    return replaceMoments({ ...document, measureCount: document.measureCount - 1 }, moments.map(moment => {
        const column = (columns.get(moment.measure) ?? 0) + 1;
        columns.set(moment.measure, column);
        return { ...moment, column };
    }));
}

/** Insert a barline without discarding or silently rebasing authored timing. */
export function splitTabMeasure(document: TabDocument, afterId: string, emptyMomentId: string): TabDocument {
    const index = document.moments.findIndex(moment => moment.id === afterId);
    if (index < 0 || document.measureCount >= MAX_EDITABLE_TAB_MOMENTS) return document;
    if (hasTabSplitTimingConflict(document, afterId)) return document;
    const measure = document.moments[index].measure;
    const hasTrailing = document.moments[index + 1]?.measure === measure;
    if (!hasTrailing && (document.moments.length >= MAX_EDITABLE_TAB_MOMENTS || document.moments.some(moment => moment.id === emptyMomentId))) return document;
    const moments = document.moments.map((moment, offset) => {
        return moment.measure > measure || (moment.measure === measure && offset > index)
            ? { ...moment, measure: moment.measure + 1 } : moment;
    });
    if (!hasTrailing) moments.splice(index + 1, 0, { id: emptyMomentId, index: index + 1, measure: measure + 1, column: 1, notes: [] });
    return replaceMoments({ ...document, measureCount: document.measureCount + 1 }, moments);
}

export function retuneTabDocument(document: TabDocument, tuningMidi: readonly number[], capo: number): TabDocument {
    if (tuningMidi.length !== 6 || tuningMidi.some(midi => !Number.isInteger(midi) || midi < 0 || midi > 127)
        || !Number.isInteger(capo) || capo < 0 || capo > 12) return document;
    if (document.capo === capo && document.tuningMidi.every((midi, index) => midi === tuningMidi[index])) return document;
    if (document.moments.some(moment => moment.notes.some(note => tuningMidi[note.string] + capo + note.fret > 127))) return document;
    return {
        ...document, format: 'authored', tuningMidi: [...tuningMidi], capo,
        moments: document.moments.map(moment => ({ ...moment, notes: moment.notes.map(note => {
            const midi = tuningMidi[note.string] + capo + note.fret;
            return { ...note, midi, pitchClass: midi % 12 };
        }) })),
    };
}
