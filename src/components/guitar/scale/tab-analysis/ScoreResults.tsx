import { useState } from 'react';
import type { TabScoreAnnotation } from '@/domain/tab/annotations';
import type { TabDocument } from '@/domain/tab/types';
import styles from './tab-score-editor.module.css';

const kinds = {
    chord: 'Chord', roman: 'Roman numeral', scale: 'Reference scale', interval: 'Interval',
    melody: 'Melody', repeat: 'Repetition', arpeggio: 'Broken chord', progression: 'Progression',
};

export function annotationLocation(document: TabDocument, item: TabScoreAnnotation) {
    const start = document.moments[item.start].measure;
    const end = document.moments[item.end].measure;
    const bars = start === end ? `Bar ${start}` : `Bars ${start}–${end}`;
    return `${bars} · P${item.start + 1}${item.end === item.start ? '' : '–' + (item.end + 1)}`;
}

export function ScoreResults({ document, annotations, selected, onReveal }: {
    document: TabDocument;
    annotations: readonly TabScoreAnnotation[];
    selected?: TabScoreAnnotation;
    onReveal: (annotation: TabScoreAnnotation, origin: HTMLButtonElement) => void;
}) {
    const [open, setOpen] = useState(false);
    return <details className={styles.results} onToggle={event => setOpen(event.currentTarget.open)}>
        <summary>Results by bar · {annotations.length}</summary>
        {open && <>
            <p>P = position · ? = possible reading · Select a result to highlight its frets.</p>
            <ol>
                {[...annotations].sort((a, b) => a.start - b.start || a.end - b.end).map(item =>
                    <li key={item.id}>
                        <button type="button" aria-pressed={selected === item}
                            onClick={event => onReveal(item, event.currentTarget)}>
                            <span>{annotationLocation(document, item)}</span>
                            <span>{kinds[item.kind]}</span>
                            <strong>{item.kind === 'interval' ? item.label.replace(/^(\d+) st$/, (_, count) =>
                                `${count} ${count === '1' ? 'semitone' : 'semitones'}`) : item.label}
                                {item.source === 'candidate' && !item.label.endsWith('?') && ' ?'}</strong>
                        </button>
                    </li>)}
            </ol>
        </>}
    </details>;
}
