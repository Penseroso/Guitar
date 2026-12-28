import { autoUpdate, computePosition, flip, offset, shift, type Placement } from '@floating-ui/react-dom';

// Anchor the editor to the actual control, even when the score scrolls inside the page.
export function anchorScorePopup(anchor: HTMLElement, popup: HTMLElement, placement: Placement) {
    let revision = 0;
    const stop = autoUpdate(anchor, popup, async () => {
        const request = ++revision;
        const { x, y } = await computePosition(anchor, popup, {
            strategy: 'fixed', placement,
            middleware: [offset(4), flip({ padding: 6 }), shift({ padding: 6, crossAxis: true })],
        });
        if (request !== revision) return;
        popup.style.left = `${x}px`;
        popup.style.top = `${y}px`;
    });
    return () => { revision++; stop(); };
}
