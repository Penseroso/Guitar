import { useId, useMemo, useState } from 'react';
import { Minus, Pencil, Check, MoveDownRight, MoveUpRight, MoveRight } from 'lucide-react';
import { formatAccidentals } from '@/domain/shared/spelling';
import type { ExactTime } from '@/domain/tab/exact-time';
import type { PlacedChord } from '@/domain/tab/progression-observation';
import type { analyzeSuppliedMelody } from '@/domain/tab/supplied-melody';
import type { TabDocument } from '@/domain/tab/types';
import type { TabEvidenceTarget } from './tab-evidence';
import { PageControls } from './PageControls';
import styles from './score-reading.module.css';

type Melody = ReturnType<typeof analyzeSuppliedMelody>;
type Note = Melody['notes'][number];
type Motion = Melody['motions'][number];
interface Column { position: number; chord: PlacedChord | null; notes: Note[] }
const PAGE_SIZE = 8;

function scoreColumns(chords: readonly PlacedChord[], notes: readonly Note[]): Column[] {
    const byPosition = new Map<number, Column>();
    for (const chord of chords) {
        if (chord.placement.kind === 'positions') {
            byPosition.set(chord.placement.first, { position: chord.placement.first, chord, notes: [] });
        }
    }
    for (const note of notes) {
        const column = byPosition.get(note.position);
        if (!column) {
            byPosition.set(note.position, { position: note.position, chord: note.chord, notes: [note] });
        } else {
            column.notes.push(note);
            column.chord ??= note.chord;
        }
    }
    return [...byPosition.values()].sort((a, b) => a.position - b.position);
}

function motionText(motion: Motion) {
    const distance = Math.abs(motion.semitones);
    return `${motion.from.name} → ${motion.to.name} · ${motion.semitones > 0 ? '+' : ''}${motion.semitones} ${distance === 1 ? 'semitone' : 'semitones'}`;
}

function exactLabel(value: ExactTime) {
    return value.denominator === 1n ? value.numerator.toString() : `${value.numerator}/${value.denominator}`;
}

function WrittenChordRanges({ chords, collapsed }: { chords: readonly PlacedChord[]; collapsed: boolean }) {
    const [page, setPage] = useState(0);
    const pages = Math.ceil(chords.length / PAGE_SIZE);
    const current = Math.min(page, pages - 1);
    const ranges = <>
        <ul className={styles.ranges} aria-label="Written chord ranges in quarter notes">
            {chords.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(({ entry, chord, placement }) =>
                placement.kind === 'written-time' && <li key={entry.id}>
                    <strong>{chord.name}</strong>
                    <span>{exactLabel(placement.start)}–{exactLabel(placement.end)}</span>
                </li>)}
        </ul>
        <PageControls name="Written chord range pages" count={pages} page={current} onChange={setPage} />
    </>;
    return collapsed ? <details><summary>Written ranges · quarter notes</summary>{ranges}</details>
        : <><h4 className={styles.rangeTitle}>Written ranges · quarter notes</h4>{ranges}</>;
}

export function ScoreReadingStrip({ document, melody, chords, conflict, written, onToggleNote, onRevealEvidence }: {
    document: TabDocument; melody: Melody; chords: readonly PlacedChord[]; conflict: boolean; written: boolean;
    onToggleNote: (id: string) => void;
    onRevealEvidence?: (target: TabEvidenceTarget, origin: HTMLElement) => void;
}) {
    const [page, setPage] = useState(0);
    const [editing, setEditing] = useState(false);
    const descriptionId = useId();
    const columns = useMemo(() => scoreColumns(chords, melody.notes), [chords, melody.notes]);
    const motions = useMemo(() => new Map(melody.motions.map(motion => [motion.to.id, motion])), [melody.motions]);
    const pages = Math.ceil(columns.length / PAGE_SIZE);
    const current = Math.max(0, Math.min(page, pages - 1));
    const hasNotes = melody.notes.length > 0;

    const ranges = written && chords.length > 0 && <WrittenChordRanges chords={chords} collapsed={hasNotes} />;
    if (!columns.length) return ranges || null;
    const visible = columns.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
    return <>
        {hasNotes && <div className={styles.stripHeader}>
            <h4>Chord & melody</h4>
            {motions.size > 0 && <small className={styles.facts}>Motion · semitones</small>}
            <button className={styles.icon} type="button" aria-pressed={editing} aria-label="Edit melody selection"
                title={editing ? 'Done' : 'Edit melody selection'} onClick={() => setEditing(!editing)}>
                {editing ? <Check size={15} /> : <Pencil size={15} />}
            </button>
        </div>}
        <div className={styles.viewport} role="region" aria-label="Score positions" tabIndex={0}>
            <ol className={styles.columns} aria-label={hasNotes ? 'Selected melody notes' : 'Supplied chord positions'}>
                {visible.map((column, index) => {
                    const bar = document.moments[column.position].measure;
                    const newBar = index === 0 || document.moments[visible[index - 1].position].measure !== bar;
                    const source = `Bar ${bar} · Position ${column.position + 1}`;
                    const placement = column.chord?.placement;
                    const rangeEnd = placement?.kind === 'positions' && placement.first === column.position && placement.last > placement.first
                        ? placement.last + 1 : null;
                    const unknown = written && column.notes.some(note => !note.writtenStart);
                    const noChord = conflict ? 'Chord placement unresolved' : unknown ? 'Written start unknown' : 'No chord at onset';
                    const motion = column.notes.length === 1 ? motions.get(column.notes[0].id) : undefined;
                    const motionId = `${descriptionId}-motion-${index}`;
                    const Direction = motion && motion.semitones > 0 ? MoveUpRight : motion && motion.semitones < 0 ? MoveDownRight : MoveRight;
                    const description = motion && [motionText(motion),
                        motion.guide ? 'Guide-tone motion' : motion.commonChordTone ? 'Shared chord tone' : ''].filter(Boolean).join(' · ');
                    return <li key={column.position} className={styles.column}>
                        <span className={styles.location} title={source} aria-label={source}>{newBar && `Bar ${bar} · `}P{column.position + 1}</span>
                        <strong className={styles.chord} title={column.chord?.chord.name ?? noChord}>
                            {column.chord?.chord.name ?? <><span aria-hidden="true">{conflict ? 'Unplaced' : unknown ? 'Start ?' : '—'}</span><span className="sr-only">{noChord}</span></>}
                            {rangeEnd && <small className={styles.facts}> · P{column.position + 1}–{rangeEnd}</small>}
                        </strong>
                        {hasNotes && <div className={styles.tones}>
                            {column.notes.map((note, noteIndex) => {
                                const roleId = `${descriptionId}-role-${index}-${noteIndex}`;
                                const sourceName = `${note.name}, position ${note.position + 1}, string ${note.string + 1}`;
                                const missingStart = written && !note.writtenStart;
                                const role = note.degree ? formatAccidentals(note.degree) : note.chord ? 'Outside' : column.chord && missingStart ? 'Start ?' : '';
                                const roleDescription = note.chord ? `${note.chord.chord.name} · ${note.degree ? 'Degree ' + role : 'Outside chord formula'}`
                                    : missingStart ? 'Written start unknown' : conflict ? 'Chord placement unresolved' : 'No chord at onset';
                                const title = `${sourceName} · ${roleDescription}`;
                                const label = <>{editing && <Minus size={12} aria-hidden="true"/>}{note.name}
                                    {role && <small>{role}</small>}</>;
                                return editing || onRevealEvidence
                                    ? <button className={styles.note} key={note.id} type="button" title={title} aria-describedby={roleId}
                                        data-evidence-action={editing ? undefined : true}
                                        aria-label={editing ? `Remove ${note.name} from melody, position ${note.position + 1}, string ${note.string + 1}` : `Show on tab: ${sourceName}`}
                                        onClick={event => editing ? onToggleNote(note.id) : onRevealEvidence?.({ noteIds: [note.id] }, event.currentTarget)}>{label}<span id={roleId} hidden>{roleDescription}</span></button>
                                    : <span key={note.id} className={styles.note} title={title}>{label}</span>;
                            })}
                            {!column.notes.length && <span className={styles.empty} aria-label="No selected note">—</span>}
                        </div>}
                        {motion && <button type="button" className={styles.motion} title={description} aria-describedby={motionId} disabled={!onRevealEvidence}
                            data-evidence-action="true" aria-label={`Show on tab: ${motion.from.name} to ${motion.to.name}`}
                            onClick={event => onRevealEvidence?.({ noteIds: [motion.from.id, motion.to.id] }, event.currentTarget)}>
                            {motion.from.position !== visible[index - 1]?.position && <small>{motion.from.name}</small>}
                            <Direction size={13} aria-hidden="true"/> {Math.abs(motion.semitones)}
                            {motion.guide && <small>Guide tone</small>}{motion.commonChordTone && !motion.guide && <small>Common tone</small>}
                            <span id={motionId} hidden>{description}</span>
                        </button>}
                    </li>;
                })}
            </ol>
        </div>
        <PageControls name="Score position pages" count={pages} page={current} onChange={setPage} />
        {ranges}
        {hasNotes && melody.timing === 'conflicting-time' && <p>Conflicting written starts · Score order</p>}
        {hasNotes && melody.timing === 'missing-time' && <p>Incomplete written timing · Score order</p>}
        {hasNotes && melody.sameOnset && <p>Choose one melody note per position to read its movement.</p>}
    </>;
}
