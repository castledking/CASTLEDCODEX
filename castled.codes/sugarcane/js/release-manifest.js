(() => {
    'use strict';

    const MANIFEST_URL = '/sugarcane/dl/builds.json';
    // Builds before 16 were released in the older Paper repository.
    const releasesUrl = build => 'https://github.com/castledking/' + (build.number < 16 ? 'Sugarcane-paper' : 'Sugarcane') + '/releases';
    // Minecraft versions are two or more numeric components ("26.2", "1.21.11").
    const VERSION_PATTERN = /^\d+(?:\.\d+)+$/;
    // Anything interpolated into a download path must be a safe single segment.
    const SAFE_SEGMENT_PATTERN = /^[0-9A-Za-z._-]+$/;
    let releasePromise;

    function validateString(value, field, pattern = null) {
        if (typeof value !== 'string' || value.length === 0) {
            throw new Error(`Invalid Sugarcane release manifest field: ${field}`);
        }
        if (pattern && !pattern.test(value)) {
            throw new Error(`Unsafe Sugarcane release manifest field: ${field}`);
        }
        return value;
    }

    // "26.2" sorts above "26.1.2", which sorts above "1.21.11". Plain string
    // comparison gets this wrong, so compare component-wise as numbers.
    function compareVersions(a, b) {
        const left = a.split('.').map(Number);
        const right = b.split('.').map(Number);
        const length = Math.max(left.length, right.length);
        for (let i = 0; i < length; i++) {
            const diff = (right[i] ?? 0) - (left[i] ?? 0);
            if (diff !== 0) {
                return diff;
            }
        }
        return 0;
    }

    function validateBuild(value, version, index) {
        if (!value || typeof value !== 'object') {
            throw new Error(`Invalid Sugarcane build at ${version}[${index}]`);
        }

        if (!Number.isInteger(value.number) || value.number < 0) {
            throw new Error(`Invalid build number at ${version}[${index}]`);
        }
        const number = value.number;
        const file = validateString(value.file, `${version}[${index}].file`, SAFE_SEGMENT_PATTERN);
        const date = validateString(value.date, `${version}[${index}].date`);
        const size = validateString(value.size, `${version}[${index}].size`);

        // The jar name encodes version and build, so a mismatch means the manifest
        // and the file on disk have drifted - fail rather than link to a 404.
        if (file !== `sugarcane-${version}-${number}.jar`) {
            throw new Error(`Sugarcane filename does not match ${version} build ${number}: ${file}`);
        }

        // sha256 is optional and may legitimately be the placeholder "pending".
        const sha256 = typeof value.sha256 === 'string' && value.sha256 !== 'pending'
            ? value.sha256
            : null;

        // Only accept the named release host. The manifest cannot supply an arbitrary URL.
        const source = value.source ?? 'site';
        if (source !== 'site' && source !== 'github') {
            throw new Error(`Unknown Sugarcane download source at ${version}[${index}]`);
        }
        return Object.freeze({ number, file, date, size, sha256, source });
    }

    function validateManifest(value) {
        if (!value || typeof value !== 'object' || !value.versions || typeof value.versions !== 'object') {
            throw new Error('Unsupported Sugarcane release manifest');
        }

        const versions = Object.keys(value.versions)
            .map(version => {
                validateString(version, 'version', VERSION_PATTERN);
                const entry = value.versions[version];
                if (!entry || !Array.isArray(entry.builds) || entry.builds.length === 0) {
                    throw new Error(`Sugarcane version ${version} contains no builds`);
                }

                const builds = entry.builds
                    .map((build, index) => validateBuild(build, version, index))
                    .sort((a, b) => b.number - a.number);

                const seen = new Set();
                for (const build of builds) {
                    if (seen.has(build.number)) {
                        throw new Error(`Duplicate Sugarcane build ${build.number} in ${version}`);
                    }
                    seen.add(build.number);
                }

                // Trust the builds we actually validated over a hand-edited "latest".
                const latest = builds[0];
                return Object.freeze({ version, latest, builds: Object.freeze(builds) });
            })
            .sort((a, b) => compareVersions(a.version, b.version));

        if (versions.length === 0) {
            throw new Error('Sugarcane release manifest contains no versions');
        }

        return Object.freeze({
            versions: Object.freeze(versions),
            latestVersion: versions[0].version,
        });
    }

    async function load() {
        if (!releasePromise) {
            const cacheBuster = Math.floor(Date.now() / 60000);
            releasePromise = fetch(`${MANIFEST_URL}?v=${cacheBuster}`, { cache: 'no-store' })
                .then(response => {
                    if (!response.ok) {
                        throw new Error(`Sugarcane release manifest returned HTTP ${response.status}`);
                    }
                    return response.json();
                })
                .then(validateManifest)
                .catch(error => {
                    releasePromise = null;
                    throw error;
                });
        }
        return releasePromise;
    }

    function artifactUrl(version, build) {
        validateString(version, 'version', SAFE_SEGMENT_PATTERN);
        if (build.source === 'github') {
            return `${releasesUrl(build)}/download/build-${encodeURIComponent(build.number)}/${encodeURIComponent(build.file)}`;
        }
        return `/sugarcane/dl/${encodeURIComponent(version)}/${encodeURIComponent(build.number)}/${encodeURIComponent(build.file)}`;
    }

    function notesUrl(build) {
        return `${releasesUrl(build)}/tag/build-${encodeURIComponent(build.number)}`;
    }

    window.SugarcaneReleaseManifest = Object.freeze({
        load,
        artifactUrl,
        notesUrl,
        compareVersions,
        manifestUrl: MANIFEST_URL,
    });
})();
