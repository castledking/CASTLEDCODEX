import { db, stmts } from './db.js';

// Record the release and its audience together. A restart cannot leave a recorded release
// without delivery jobs, and retrying the same version cannot send a second announcement.
export const enqueueRelease = db.transaction((release, globalSendVersion) => {
  const inserted = stmts.insertRelease.run(
    release.eventId, release.projectId, release.version, release.title, release.description,
    release.releaseUrl, release.downloadUrl, release.publishedAt,
  );
  if (inserted.changes === 0) return { accepted: false, duplicate: true, eventId: release.eventId };

  const broadcast = globalSendVersion === release.version;
  if (broadcast) {
    stmts.enqueueAllSubscribers.run(release.eventId);
  } else {
    stmts.enqueueProjectSubscribers.run(release.eventId, release.projectId);
  }
  return { accepted: true, eventId: release.eventId, broadcast };
});
