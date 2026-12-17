(() => {
    'use strict';

    const find = id => document.getElementById(id);
    const select = find('version');
    const artifact = find('artifact');
    const manifest = window.SugarcaneReleaseManifest;
    const feedback = find('feedback');

    function showBuild({ version, latest }) {
        const hasHash = /^[0-9a-f]{64}$/i.test(latest.sha256 || '');
        artifact.href = manifest.artifactUrl(version, latest);
        artifact.download = latest.file;
        artifact.querySelector('span').textContent = 'Download JAR · ' + latest.size;
        find('details').textContent = 'Build #' + latest.number + ' · ' + latest.date;
        find('hash').hidden = !hasHash;
        find('hash').open = false;
        find('digest').textContent = hasHash ? latest.sha256 : '';
        find('command').textContent = 'java -jar ' + latest.file + ' --nogui';
        find('java').textContent = version.startsWith('1.21.') ? 'Java 21' : 'Java 25';
        feedback.textContent = '';
    }

    for (const button of document.querySelectorAll('[data-copy]')) {
        button.addEventListener('click', async () => {
            const code = find(button.dataset.copy);
            const value = code.textContent;
            try {
                await navigator.clipboard.writeText(value);
                if (code.textContent === value) {
                    feedback.textContent = code.id === 'command' ? 'Launch command copied.' : 'Checksum copied.';
                }
            } catch {
                const selection = window.getSelection();
                selection.selectAllChildren(code);
                feedback.textContent = 'Text selected. Use your device’s Copy command.';
            }
        });
    }

    async function loadBuilds() {
        try {
            const { versions } = await manifest.load();
            for (const { version } of versions) {
                select.add(new Option(version, version));
            }
            select.addEventListener('change', () => showBuild(versions[select.selectedIndex]));
            showBuild(versions[select.selectedIndex]);
            const first = versions[0];
            find('release').textContent = 'Paper edition · Minecraft ' + first.version + ' · Build #' + first.latest.number;
            find('picker').hidden = false;
            find('fallback').hidden = true;
        } catch {
            find('availability').textContent = 'Couldn’t load the latest builds here. Try the download archive.';
        }
    }

    loadBuilds();
})();
