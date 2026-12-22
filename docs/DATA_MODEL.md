# Data model

PostgreSQL. The schema is in `packages/database/prisma/schema.prisma`, the migrations next to it.

There are two kinds of data. **Accounts, boards and roles** are ordinary tables. **What is on a board** is one Yjs document, stored as a log of small updates and compacted snapshots.

```mermaid
erDiagram
  users ||--o{ workspaces : owns
  users ||--o{ workspace_members : ""
  workspaces ||--o{ workspace_members : ""
  workspaces ||--o{ boards : ""
  boards ||--o{ board_members : ""
  users ||--o{ board_members : ""
  boards ||--o{ board_invites : ""
  boards ||--o{ board_updates : "content: log"
  boards ||--o{ board_snapshots : "content: full states"
  boards ||--o{ ai_jobs : ""
  users ||--o{ ai_jobs : "asked for"
  boards ||--o{ board_activity : ""
```

## Tables

| Table               | Holds                                                                                | Unique                       |
| ------------------- | ------------------------------------------------------------------------------------ | ---------------------------- |
| `users`             | name, email, scrypt hash of the password (empty for guests and evaluation users)     | `email`                      |
| `workspaces`        | name, owner                                                                          |                              |
| `workspace_members` | a person's role in a workspace                                                       | `workspace_id, user_id`      |
| `boards`            | title, workspace, creator, last change, archive date                                 |                              |
| `board_members`     | a role on one board. It wins over the one from the workspace                         | `board_id, user_id`          |
| `board_invites`     | share links: role, expiry, and the SHA-256 of the token, never the token             | `token_hash`                 |
| `board_updates`     | the log: one binary Yjs update in each row (`bytea`)                                 |                              |
| `board_snapshots`   | the full document as `bytea`, with a version that counts up. The newest two are kept | `board_id, document_version` |
| `ai_jobs`           | type, status, input, result, error, attempts, tokens used, times                     | `dedupe_key` while active    |
| `board_activity`    | who did what and when                                                                |                              |

`_prisma_migrations` is the eleventh table and records which migrations ran.

The title of a board is in the document, so it can be edited live and offline. The column in `boards` is a copy for the dashboard.

## Choices

**`bytea` for content, not JSON.** A Yjs update holds the history that merging needs. JSON would lose it, and storing the whole board for every change would write a lot for little.

**Random ids (UUID)** for everything that appears in an address, so nobody can count or guess them. **Growing numbers** for the log, snapshots and activity, which stay inside and are read in order.

**Deleting** a board deletes its content, roles, links and jobs with it (`ON DELETE CASCADE`). A deleted user leaves their boards in shared workspaces behind, without a creator (`SET NULL`).

**Times** have a time zone and milliseconds.

## Indexes, and the question each one answers

| Index                                                    | For                                                                                    |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `board_updates (board_id, id)`                           | Load a board's log, in order. The most important one                                   |
| `board_snapshots (board_id, document_version)`           | The newest snapshot of a board, and two snapshots can't get the same number            |
| `boards (workspace_id, updated_at desc)`                 | The dashboard: boards of a workspace, last changed first                               |
| `workspace_members (user_id)`, `board_members (user_id)` | "Which workspaces and boards are mine?" The unique pairs only help the other way round |
| `ai_jobs (board_id, created_at desc)`                    | The history in the AI panel                                                            |
| `ai_jobs (status, created_at)`                           | The worker's search for jobs that got lost                                             |
| `ai_jobs (dedupe_key)` where status is active            | The same question can't run twice at once, but can be asked again later                |
| `board_activity (board_id, created_at desc)`             | The history of a board                                                                 |

The index on active jobs covers only part of the table. Prisma's schema can't describe that, so it is written by hand in the migration.

**Not indexed on purpose:** titles. The dashboard's search looks through the boards of one person, and those are few.

## Transactions

| Where                         | Why                                                                                                            |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Loading a board               | `REPEATABLE READ`: snapshot and log from the same moment. Otherwise a compaction in between would hide changes |
| Making a snapshot             | A lock for each board, so two never run at once                                                                |
| Changing or removing a member | Locks the board or the owners' rows, so two owners can't remove each other at the same moment and leave nobody |
| A new account                 | The user and their first workspace appear together or not at all                                               |

## Migrations

`pnpm db:migrate` runs Prisma's own tool while developing. The free deployment runs the same files at its start with `packages/database/src/migrate.ts`, which keeps the same records. A lock makes a second start wait, and a migration that fails is undone completely.
