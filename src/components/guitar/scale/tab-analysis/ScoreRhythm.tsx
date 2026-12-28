import type { TabFraction, TabMoment } from '@/domain/tab/types';
import { DurationChoices, durationLabel } from './DurationChoices';
import styles from './score-edit-tools.module.css';

type TimedEvent = { duration?: TabFraction };

/** Unknown + known is mixed, even when the known values all agree. */
export function commonDuration(moments: readonly TabMoment[]) {
    let first: TimedEvent | undefined;
    for (const moment of moments) {
        for (const event of moment.rest ? [moment.rest] : [...moment.notes, ...moment.sustains ?? []]) {
            first ??= event;
            if (event.duration?.numerator !== first.duration?.numerator
                || event.duration?.denominator !== first.duration?.denominator) return null;
        }
    }
    return first?.duration;
}

export function ScoreRhythm({ range, event, entryDuration, onChoose }: {
    range?: readonly TabMoment[];
    event?: TimedEvent;
    entryDuration?: TabFraction;
    onChoose: (duration?: TabFraction) => void;
}) {
    const value = range ? commonDuration(range) : event ? event.duration : entryDuration;
    const target = range ? `${range.length} positions` : event ? 'Duration' : 'Note length';
    return <div className={styles.rhythm} role="group" aria-label="Quick rhythm" data-timing-controls
        onPointerDown={e => e.preventDefault()}>
        <span>{target} {value !== undefined && <strong>{durationLabel(value)}</strong>}</span>
        <DurationChoices compact value={value} onChange={onChoose} />
    </div>;
}
