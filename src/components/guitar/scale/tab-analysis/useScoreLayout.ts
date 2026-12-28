import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { TabDocument, TabMoment } from '@/domain/tab/types';

const STRING_GUTTER = 44;
const INSERT_OVERHANG = 22;
const MAX_BARS = 4;
const RESERVED_POSITIONS = 4;

interface ScoreMeasure {
    number: number;
    moments: { moment: TabMoment; index: number }[];
}

interface ScoreSystem {
    measures: ScoreMeasure[];
    sheetStyle: CSSProperties & { '--score-columns': string; '--score-step': string };
}

/** Unused space belongs to the end of a bar. Only real positions enter the grid or the score. */
export function layoutScore(document: TabDocument, width: number): ScoreSystem[] {
    const measures = Array.from({ length: Math.max(1, document.measureCount) }, (_, index): ScoreMeasure => ({
        number: index + 1, moments: [],
    }));
    document.moments.forEach((moment, index) => measures[moment.measure - 1].moments.push({ moment, index }));

    // A zero width is the unmeasured initial render. Wrap by bar count until the container is visible.
    const margins = STRING_GUTTER + INSERT_OVERHANG;
    const available = width > 0 ? width - margins : Infinity;
    const step = Math.max(48, Math.min(72, Math.floor(available / (MAX_BARS * RESERVED_POSITIONS))));
    const capacity = Math.max(1, Math.floor(available / step));
    const reserve = Math.min(RESERVED_POSITIONS, capacity);
    const systems: ScoreSystem[] = [];
    let row: ScoreMeasure[] = [];
    let tracks: string[] = [];
    let used = 0;

    function finishRow() {
        // The final track may stretch, but each fret, header and insertion handle stays one step wide.
        const last = tracks.length - 1;
        tracks[last] = `minmax(${tracks[last]}, 1fr)`;
        systems.push({
            measures: row,
            sheetStyle: {
                minWidth: margins + used * step,
                paddingRight: INSERT_OVERHANG,
                '--score-step': `${step}px`,
                '--score-columns': `${STRING_GUTTER}px ${tracks.join(' ')}`,
            },
        });
        row = [];
        tracks = [];
        used = 0;
    }

    for (const measure of measures) {
        const count = Math.max(1, measure.moments.length);
        const slots = Math.max(reserve, count);
        if (row.length && (row.length === MAX_BARS || used + slots > capacity)) finishRow();
        row.push(measure);
        if (count > 1) tracks.push(`repeat(${count - 1}, ${step}px)`);
        tracks.push(`${(slots - count + 1) * step}px`);
        used += slots;
    }
    finishRow();
    return systems;
}

export function useScoreLayout(document: TabDocument, editing: boolean) {
    const scoreRef = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(0);
    useLayoutEffect(() => {
        const score = scoreRef.current;
        // Moving an input to another system would discard its native selection and IME session.
        if (!score || editing) return;
        const measure = () => setWidth(score.clientWidth);
        measure();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', measure);
            return () => window.removeEventListener('resize', measure);
        }
        const observer = new ResizeObserver(measure);
        observer.observe(score);
        return () => observer.disconnect();
    }, [editing]);
    const systems = useMemo(() => layoutScore(document, width), [document, width]);
    return { scoreRef, systems };
}
