import { useMemo, type Ref } from 'react';
import { ClipboardPaste, Copy, CopyPlus, Music2, Plus, Trash2 } from 'lucide-react';
import type { TonalFrame } from '@/domain/harmony/types';
import type { TabMoment } from '@/domain/tab/types';
import { compareTabChordAtPosition, formatTabChordSymbol } from '@/domain/tab/chord-symbol';
import type { SuppliedChordRow } from '@/domain/tab/supplied-harmony';
import { scoreChordChoices } from './score-chord-choices';
import styles from './score-edit-tools.module.css';

export type ScoreCommand = 'copy' | 'duplicate' | 'paste' | 'delete' | 'name' | { adopt: string };

export function ScoreEditTools({ moment, string, count, continuous, toggleContinuous, onInsert,
    canPaste, canDuplicate, onCommand, editorId, editing, trigger, onNotation,
    chord, frame, allowChords, message, onPointerDown }: {
    moment: TabMoment; string: number; count: number;
    continuous: boolean; toggleContinuous: () => void;
    onInsert?: () => void; canPaste: boolean; canDuplicate: boolean;
    onCommand: (command: ScoreCommand, origin: HTMLButtonElement) => void;
    editorId: string; editing: boolean; trigger: Ref<HTMLButtonElement>; onNotation: () => void;
    chord?: SuppliedChordRow; frame: TonalFrame | null; allowChords: boolean;
    message: string; onPointerDown: React.PointerEventHandler;
}) {
    const position = moment.index + 1;
    const suggestions = useMemo(() => allowChords && !chord && count === 1
        ? scoreChordChoices(moment, frame) : [], [allowChords, chord, count, moment, frame]);
    const comparison = chord && count === 1 ? compareTabChordAtPosition(moment, chord.entry.chord) : null;
    const differences = comparison?.hasNotes ? [
        ...comparison.extra.map(tone => tone.name + ' outside'),
        ...comparison.missing.map(tone => tone.name + ' unplayed'),
        comparison.bassDifference && 'Different bass',
    ].filter(Boolean).join(' · ') : '';
    return <div className={styles.tools} role="group" aria-label="TAB editing tools" onPointerDownCapture={onPointerDown}>
        <div className={styles.primary}>
            <button type="button" aria-pressed={continuous} title="After a fret, Right or Enter adds a position at the end of the bar"
                onClick={toggleContinuous}><span className={styles.dot} />Continuous</button>
            <button type="button" disabled={!onInsert} onClick={onInsert} title="Insert a position after the cursor (Insert)">
                <Plus size={16} aria-hidden />Next note
            </button>
            <button type="button" ref={trigger} data-position-trigger aria-controls={editorId} aria-expanded={editing}
                aria-label={`Edit position ${position}, bar ${moment.measure}, string ${string + 1}${count > 1 ? `, rhythm for ${count} positions` : ''}`} onClick={onNotation}>
                <Music2 size={15} aria-hidden />Note &amp; rhythm
            </button>
        </div>
        <div className={styles.secondary}>
            {allowChords && <button type="button" onClick={event => onCommand('name', event.currentTarget)}
                aria-label={chord ? `Edit named chord at position ${position}` : `Name chord at position ${position}`}>
                {chord ? `Edit ${formatTabChordSymbol(chord.entry.chord)}` : 'Name chord'}
            </button>}
            <button type="button" disabled={!canDuplicate} title="Duplicate positions (Ctrl+D)" aria-label="Duplicate positions"
                onClick={event => onCommand('duplicate', event.currentTarget)}><CopyPlus size={17} aria-hidden /></button>
            <button type="button" title="Copy positions (Ctrl+C)" aria-label="Copy positions"
                onClick={event => onCommand('copy', event.currentTarget)}><Copy size={16} aria-hidden /></button>
            <button type="button" title="Paste positions (Ctrl+V)" aria-label="Paste positions" disabled={!canPaste}
                onClick={event => onCommand('paste', event.currentTarget)}><ClipboardPaste size={17} aria-hidden /></button>
            <button type="button" title="Delete positions" aria-label="Delete positions"
                onClick={event => onCommand('delete', event.currentTarget)}><Trash2 size={16} aria-hidden /></button>
        </div>
        {suggestions.length > 0 && <div className={styles.choices} role="group" aria-label="Suggested chords">
            <span>Suggested</span>
            {suggestions.map(choice => <button type="button" key={choice.key}
                aria-label={`Adopt ${choice.name} at position ${position}`}
                onClick={event => onCommand({ adopt: choice.key }, event.currentTarget)}>{choice.name}</button>)}
        </div>}
        <span role="status" aria-label="Position feedback" className={styles.feedback}>{message || differences}</span>
    </div>;
}
