# SurvivalFun Wiki Source

This directory is the repo-backed content source for the live BookStack wiki.

- `manifest.json` defines the shelf/book/page structure.
- Markdown files hold the page bodies.
- The deploy workflow uploads this directory to `/var/www/survivalfun/site/wiki`.
- BookStack then runs `php artisan survivalfun:sync-wiki --source=/var/www/survivalfun/site/wiki` to sync this content into the database.

This directory is intentionally separate from `survivalfun/site/bookstack`, which holds the actual BookStack application code.
