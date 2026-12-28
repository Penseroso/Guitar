import { addExactTimes, compareExactTimes, fromTabFraction, type ExactTime } from './exact-time';
import { normalizeTabFraction } from './input-capabilities';
import type { TabDocument, TabFraction, TabMoment } from './types';

function sharedDuration(moment: TabMoment): ExactTime | null {
    if (moment.rest) return fromTabFraction(moment.rest.duration, false);
    const events = [...moment.notes, ...moment.sustains ?? []];
    const duration = fromTabFraction(events[0]?.duration, false);
    if (!duration) return null;
    for (const event of events.slice(1)) {
        const other = fromTabFraction(event.duration, false);
        if (!other || compareExactTimes(other, duration) !== 0) return null;
    }
    return duration;
}

/** Optional contiguous placement, in quarter notes from this bar's origin. Never writes to the score. */
export function suggestedBeatOffset(document: TabDocument, momentId: string): TabFraction | undefined {
    const { moments, meter } = document;
    const target = moments.find(moment => moment.id === momentId);
    if (!target || target.beatOffset) return;

    // Walk back only to the nearest written start or barline. Never bridge a blank,
    // a mute-only position, a missing duration or a chord with different note lengths.
    let offset: ExactTime = { numerator: 0n, denominator: 1n };
    for (let i = target.index - 1; i >= 0 && moments[i].measure === target.measure; i--) {
        const duration = sharedDuration(moments[i]);
        if (!duration) return;
        offset = addExactTimes(offset, duration);
        if (moments[i].beatOffset) {
            const start = fromTabFraction(moments[i].beatOffset, true);
            if (!start) return;
            offset = addExactTimes(offset, start);
            break;
        }
    }
    if (meter) {
        const length = fromTabFraction({ numerator: 4 * meter.numerator, denominator: meter.denominator }, false);
        if (!length || compareExactTimes(offset, length) >= 0) return;
    }
    for (let i = target.index + 1; i < moments.length && moments[i].measure === target.measure; i++) {
        if (!moments[i].beatOffset) continue;
        const next = fromTabFraction(moments[i].beatOffset, true);
        if (!next || compareExactTimes(offset, next) >= 0) return;
        break;
    }
    // Exact derived sums can exceed the authored fraction limits.
    return normalizeTabFraction({ numerator: Number(offset.numerator), denominator: Number(offset.denominator) }, true) ?? undefined;
}
