(() => {
    'use strict';

    const find = id => document.getElementById(id);
    const manifest = window.SugarcaneReleaseManifest;

    function element(name, text, className) {
        const node = document.createElement(name);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function link(text, href, label) {
        const node = element('a', text);
        node.href = href;
        node.setAttribute('aria-label', label);
        return node;
    }

    function row(version, build, latest) {
        const line = element('tr', undefined, build === latest ? 'latest' : '');
        const name = element('th', '#' + build.number);
        name.scope = 'row';
        const notes = element('td');
        notes.append(link('Notes', manifest.notesUrl(build), 'Release notes of build ' + build.number));
        const jar = element('td');
        const download = link('Download', manifest.artifactUrl(version, build), 'Download build ' + build.number + ' for Minecraft ' + version);
        download.download = build.file;
        jar.append(download);
        line.append(name, element('td', build.date), element('td', build.size, 'size'), notes, jar);
        return line;
    }

    function show({ version, latest, builds }) {
        for (const button of find('versions').children) {
            button.setAttribute('aria-pressed', String(button.textContent === version));
        }
        find('title').textContent = 'Minecraft ' + version;
        find('number').textContent = '#' + latest.number;
        find('date').textContent = latest.date;
        find('java').textContent = version.startsWith('1.21.') ? '21 or newer' : '25 or newer';
        find('notes').href = manifest.notesUrl(latest);
        find('artifact').href = manifest.artifactUrl(version, latest);
        find('artifact').download = latest.file;
        find('artifact').querySelector('span').textContent = 'Download JAR · ' + latest.size;
        find('checksum').hidden = !latest.sha256;
        find('digest').textContent = latest.sha256 || '';
        find('command').textContent = 'java -jar ' + latest.file + ' --nogui';
        find('feedback').textContent = '';
        find('builds-title').textContent = 'All builds for ' + version;
        find('builds').replaceChildren(...builds.map(build => row(version, build, latest)));
    }

    async function start() {
        try {
            const { versions } = await manifest.load();
            const chosen = () => versions.find(entry => '#' + entry.version === location.hash) || versions[0];
            for (const entry of versions) {
                const button = element('button', entry.version);
                button.type = 'button';
                button.addEventListener('click', () => {
                    history.replaceState(null, '', '#' + entry.version);
                    show(entry);
                });
                find('versions').append(button);
            }
            addEventListener('hashchange', () => show(chosen()));
            show(chosen());
            find('content').hidden = false;
            find('fallback').hidden = true;
        } catch {
            find('availability').textContent = 'Couldn’t load the build list. All builds are on GitHub as well.';
        }
    }

    start();
})();
