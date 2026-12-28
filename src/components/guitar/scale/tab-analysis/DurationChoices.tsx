import { useState, type KeyboardEvent } from 'react';
import type { TabFraction } from '@/domain/tab/types';
import styles from './duration-choices.module.css';

// Buttons show fractions of a whole note. Written time uses quarter notes.
const choices = [
    { key: 'U', label: 'Unknown', short: '?', value: undefined },
    { key: 'W', label: 'Whole', short: '1/1', value: { numerator: 4, denominator: 1 } },
    { key: 'H', label: 'Half', short: '1/2', value: { numerator: 2, denominator: 1 } },
    { key: 'Q', label: 'Quarter', short: '1/4', value: { numerator: 1, denominator: 1 } },
    { key: 'E', label: 'Eighth', short: '1/8', value: { numerator: 1, denominator: 2 } },
    { key: 'S', label: 'Sixteenth', short: '1/16', value: { numerator: 1, denominator: 4 } },
    { key: 'T', label: 'Thirty-second', short: '1/32', value: { numerator: 1, denominator: 8 } },
    { key: 'D', label: 'Dotted quarter', short: '1/4·', value: { numerator: 3, denominator: 2 } },
    { key: 'R', label: 'Triplet eighth', short: '1/8T', value: { numerator: 1, denominator: 3 } },
];
const compactRows = [choices.slice(0, 6)];
const fullRows = [choices.slice(0, 5), choices.slice(5)];

/** null clears duration. Unrecognized keys are left to the fret editor. */
export function durationShortcut(key: string): TabFraction | null | undefined {
    const choice = choices.find(option => option.key === key.toUpperCase());
    return choice ? choice.value ?? null : undefined;
}

function choiceFor(value?: TabFraction | null) {
    return value === null ? undefined : choices.find(option =>
        option.value?.numerator === value?.numerator && option.value?.denominator === value?.denominator);
}

export function durationLabel(value?: TabFraction | null): string {
    if (!value) return value === null ? 'Mixed' : '?';
    return choiceFor(value)?.short ?? `${value.numerator}/${value.denominator} qn`;
}

export function durationName(value?: TabFraction) {
    if (!value) return 'Unknown';
    return choiceFor(value)?.label ?? `${value.numerator}/${value.denominator} quarter notes`;
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
    const index = buttons.findIndex(button => button === event.target);
    const next = event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1
        : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    buttons[Math.min(buttons.length - 1, Math.max(0, next))].focus();
}

export function DurationChoices({ value, onChange, compact = false }: {
    value?: TabFraction | null;
    onChange: (duration?: TabFraction) => void;
    compact?: boolean;
}) {
    const [focused, setFocused] = useState<typeof choices[number]>();
    const current = choiceFor(value);
    const groups = compact ? compactRows : fullRows;
    const stop = focused ?? (current && (!compact || groups[0].includes(current)) ? current : choices[0]);
    return <div className={styles.choices} role="toolbar" aria-label="Duration" onKeyDown={moveFocus}
        onBlur={() => setFocused(undefined)}>
        {groups.map(group => <div className={styles.row} key={group[0].key}>
            {group.map(choice => <button type="button" key={choice.key} aria-label={choice.label}
                aria-pressed={current === choice} tabIndex={choice === stop ? 0 : -1} onFocus={() => setFocused(choice)}
                title={`${choice.label} (${choice.key})`} onClick={() => onChange(choice.value)}>
                {choice.short}
            </button>)}
        </div>)}
    </div>;
}
