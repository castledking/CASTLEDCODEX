(() => {
    'use strict';

    const find = id => document.getElementById(id);

    for (const button of document.querySelectorAll('[data-copy]')) {
        const feedback = button.closest('.installer').querySelector('[role=status]');
        button.addEventListener('click', async () => {
            const code = find(button.dataset.copy);
            const value = code.textContent;
            try {
                await navigator.clipboard.writeText(value);
                if (code.textContent === value) {
                    feedback.textContent = code.id.endsWith('command') ? 'Launch command copied.' : 'Checksum copied.';
                }
            } catch {
                const selection = window.getSelection();
                selection.selectAllChildren(code);
                feedback.textContent = 'Text selected. Use your device’s Copy command.';
            }
        });
    }
})();
