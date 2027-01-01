// Shows what is behind a bar on hover, touch and keyboard focus. The same numbers are in the tables.
(() => {
    'use strict';

    const tip = document.createElement('div');
    tip.className = 'tip';
    tip.hidden = true;
    document.body.append(tip);

    function show(bar) {
        tip.textContent = bar.dataset.tip;
        tip.hidden = false;
        const box = bar.getBoundingClientRect();
        const left = Math.min(box.left + scrollX, scrollX + document.documentElement.clientWidth - tip.offsetWidth - 12);
        const above = box.top - tip.offsetHeight - 8;
        tip.style.left = Math.max(12, left) + 'px';
        tip.style.top = scrollY + (above > 0 ? above : box.bottom + 8) + 'px';
    }

    for (const bar of document.querySelectorAll('.bar[data-tip]')) {
        bar.tabIndex = 0;
        bar.setAttribute('role', 'img');
        bar.setAttribute('aria-label', bar.dataset.tip.replaceAll('\n', ', '));
        for (const event of ['pointerenter', 'focus']) bar.addEventListener(event, () => show(bar));
        for (const event of ['pointerleave', 'blur']) bar.addEventListener(event, () => { tip.hidden = true; });
    }
    addEventListener('keydown', event => { if (event.key === 'Escape') tip.hidden = true; });
})();
