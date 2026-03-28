<?php

namespace BookStack\Console\Commands;

use BookStack\Entities\Models\Book;
use BookStack\Entities\Models\Bookshelf;
use BookStack\Entities\Models\Page;
use BookStack\Entities\Repos\BookRepo;
use BookStack\Entities\Repos\BookshelfRepo;
use BookStack\Entities\Repos\PageRepo;
use BookStack\Users\Models\Role;
use BookStack\Users\Models\User;
use Illuminate\Console\Command;
use JsonException;

class SyncSurvivalFunWikiCommand extends Command
{
    protected $signature = 'survivalfun:sync-wiki
                            {--source=/var/www/survivalfun/site/wiki : Path to the tracked wiki content directory}
                            {--user=69998586+castledking@users.noreply.github.com : Email of the BookStack user to attribute synced edits to}';

    protected $description = 'Sync repo-backed SurvivalFun wiki files into BookStack shelves, books, and pages';

    public function handle(
        BookshelfRepo $bookshelfRepo,
        BookRepo $bookRepo,
        PageRepo $pageRepo,
    ): int {
        $sourcePath = rtrim(strval($this->option('source')), '/');
        $manifestPath = $sourcePath . '/manifest.json';

        if (!is_file($manifestPath)) {
            $this->error("Manifest not found at {$manifestPath}");
            return self::FAILURE;
        }

        $actingUser = $this->resolveActingUser();
        if (!$actingUser) {
            $this->error('No eligible BookStack user was found for the requested sync user email.');
            return self::FAILURE;
        }

        try {
            $manifest = json_decode(file_get_contents($manifestPath), true, 512, JSON_THROW_ON_ERROR);
        } catch (JsonException $exception) {
            $this->error('Failed to parse manifest.json: ' . $exception->getMessage());
            return self::FAILURE;
        }

        if (!is_array($manifest) || !isset($manifest['shelves']) || !is_array($manifest['shelves'])) {
            $this->error('manifest.json must contain a top-level "shelves" array.');
            return self::FAILURE;
        }

        auth()->login($actingUser);

        try {
            foreach ($manifest['shelves'] as $shelfSpec) {
                $this->syncShelf($sourcePath, $shelfSpec, $bookshelfRepo, $bookRepo, $pageRepo);
            }
        } finally {
            auth()->logout();
        }

        $this->info('SurvivalFun wiki content synced successfully.');
        return self::SUCCESS;
    }

    protected function resolveActingUser(): ?User
    {
        $requestedEmail = trim(strval($this->option('user')));
        $adminRole = Role::getSystemRole('admin');

        if ($requestedEmail !== '') {
            $user = User::query()
                ->where('email', '=', $requestedEmail)
                ->first();

            if ($user) {
                return $user;
            }

            $this->warn("Requested sync user not found: {$requestedEmail}. Falling back to the first admin user.");
        }

        return $adminRole?->users()->first();
    }

    protected function syncShelf(
        string $sourcePath,
        array $shelfSpec,
        BookshelfRepo $bookshelfRepo,
        BookRepo $bookRepo,
        PageRepo $pageRepo,
    ): void {
        $shelfName = trim(strval($shelfSpec['name'] ?? ''));
        $shelfSlug = trim(strval($shelfSpec['slug'] ?? ''));
        $shelfDescription = trim(strval($shelfSpec['description'] ?? ''));

        if ($shelfName === '' || $shelfSlug === '') {
            throw new \RuntimeException('Each shelf entry requires non-empty "name" and "slug" values.');
        }

        $shelfInput = [
            'name' => $shelfName,
            'description' => $shelfDescription,
        ];

        $shelf = Bookshelf::query()
            ->where('slug', '=', $shelfSlug)
            ->orWhere('name', '=', $shelfName)
            ->first();

        if ($shelf) {
            $this->line("Updating shelf: {$shelfName}");
        } else {
            $this->line("Creating shelf: {$shelfName}");
            $shelf = $bookshelfRepo->create($shelfInput, []);
        }

        $bookIds = [];
        foreach (($shelfSpec['books'] ?? []) as $bookSpec) {
            $book = $this->syncBook($sourcePath, $bookSpec, $bookRepo, $pageRepo);
            $bookIds[] = $book->id;
        }

        $bookshelfRepo->update($shelf, $shelfInput, $bookIds);
    }

    protected function syncBook(
        string $sourcePath,
        array $bookSpec,
        BookRepo $bookRepo,
        PageRepo $pageRepo,
    ): Book {
        $bookName = trim(strval($bookSpec['name'] ?? ''));
        $bookSlug = trim(strval($bookSpec['slug'] ?? ''));
        $bookDescription = trim(strval($bookSpec['description'] ?? ''));

        if ($bookName === '' || $bookSlug === '') {
            throw new \RuntimeException('Each book entry requires non-empty "name" and "slug" values.');
        }

        $bookInput = [
            'name' => $bookName,
            'description' => $bookDescription,
        ];

        $book = Book::query()
            ->where('slug', '=', $bookSlug)
            ->orWhere('name', '=', $bookName)
            ->first();

        if ($book) {
            $this->line("  Updating book: {$bookName}");
            $book = $bookRepo->update($book, $bookInput);
        } else {
            $this->line("  Creating book: {$bookName}");
            $book = $bookRepo->create($bookInput);
        }

        foreach (($bookSpec['pages'] ?? []) as $index => $pageSpec) {
            $this->syncPage($sourcePath, $book, $pageSpec, $index, $pageRepo);
        }

        return $book;
    }

    protected function syncPage(
        string $sourcePath,
        Book $book,
        array $pageSpec,
        int $index,
        PageRepo $pageRepo,
    ): void {
        $pageName = trim(strval($pageSpec['name'] ?? ''));
        $pageSlug = trim(strval($pageSpec['slug'] ?? ''));
        $pageSource = trim(strval($pageSpec['source'] ?? ''));

        if ($pageName === '' || $pageSlug === '' || $pageSource === '') {
            throw new \RuntimeException('Each page entry requires non-empty "name", "slug", and "source" values.');
        }

        $pageSourcePath = $sourcePath . '/' . ltrim($pageSource, '/');
        if (!is_file($pageSourcePath)) {
            throw new \RuntimeException("Page source not found at {$pageSourcePath}");
        }

        $markdown = trim(strval(file_get_contents($pageSourcePath)));
        $pageInput = [
            'name' => $pageName,
            'markdown' => $markdown,
            'editor' => 'markdown',
            'priority' => $index,
            'summary' => 'Synced from repo',
        ];

        $page = Page::query()
            ->where('book_id', '=', $book->id)
            ->where(function ($query) use ($pageSlug, $pageName) {
                $query->where('slug', '=', $pageSlug)
                    ->orWhere('name', '=', $pageName);
            })
            ->first();

        if ($page) {
            $this->line("    Updating page: {$pageName}");
            $pageRepo->update($page, $pageInput);
            return;
        }

        $this->line("    Creating page: {$pageName}");
        $draft = $pageRepo->getNewDraftPage($book);
        $pageRepo->publishDraft($draft, $pageInput);
    }
}
