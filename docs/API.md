# API

The API answers under `/api` on the website's address. Bodies and answers are JSON.

The four endpoints of the evaluation contract, with examples to copy, are in [EVALUATION.md](EVALUATION.md). They are marked with ★ here.

## Signing in

Every request needs one of these, except where "nobody" is noted:

- `Authorization: Bearer <token>`: tokens from `POST /api/eval/session`
- the cookie `mirro_session`: set by the sign-in endpoints. It is HttpOnly, so scripts in the page can't read it. Requests that change something with it must come from the website itself.

A token says who you are. The role is looked up for each request.

## Errors

Every error has this form, with a message that can be shown to a person:

```json
{
  "error": {
    "code": "invalid_request",
    "message": "x: Invalid input: expected number, received string",
    "details": [{ "path": "x", "message": "Invalid input: expected number, received string" }]
  }
}
```

| Status | `code`                                                                                                                                                                          | Meaning                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| 400    | `invalid_request`                                                                                                                                                               | The body or address is wrong. `details` names every field    |
| 401    | `unauthenticated`, `invalid_credentials`                                                                                                                                        | No token, an expired one, or a wrong password                |
| 403    | `forbidden`, `bad_origin`                                                                                                                                                       | The role doesn't allow this, or it came from another website |
| 404    | `board_not_found`, `object_not_found`, `comment_not_found`, `job_not_found`, `workspace_not_found`, `member_not_found`, `user_not_found`, `invite_not_found`, `route_not_found` | It doesn't exist                                             |
| 409    | `board_archived`, `last_owner`, `email_taken`, `already_member`                                                                                                                 | It doesn't fit the present state                             |
| 413    | `invalid_request`                                                                                                                                                               | The body is larger than 256 KB                               |
| 429    | `rate_limited`, `ai_limit_reached`                                                                                                                                              | Too many requests                                            |
| 500    | `internal_error`                                                                                                                                                                | Our fault. The details are in the log only                   |
| 503    | `realtime_unavailable`, `board_unavailable`, `not_stored`, `ai_queue_unavailable`                                                                                               | A part is away for the moment. Try again                     |

After a `503` with `not_stored` or `realtime_unavailable`, the change may still have been made. Repeat a create with the same `Idempotency-Key`, and nothing appears twice.

**Limits a minute:** 6,000 for each token, 20 for register and login, 300 for guest and session. AI: 30 jobs an hour for each person.

## Evaluation

| Endpoint                   | Who    | Body | Answer                                                                       |
| -------------------------- | ------ | ---- | ---------------------------------------------------------------------------- |
| ★ `POST /api/eval/session` | nobody |      | `201 { board_id, owner_token, editor_token, commenter_token, viewer_token }` |

Exists only where `ENABLE_EVAL_API` is `true`.

## Objects

| Endpoint                                      | Role          | Body         | Answer                   |
| --------------------------------------------- | ------------- | ------------ | ------------------------ |
| ★ `GET /api/boards/{board_id}/objects`        | everyone      |              | `200 { objects: [...] }` |
| ★ `POST /api/boards/{board_id}/objects`       | owner, editor | a new object | `201 { id }`             |
| ★ `PATCH /api/boards/{board_id}/objects/{id}` | owner, editor | what changes | `200`, the whole object  |
| `DELETE /api/boards/{board_id}/objects/{id}`  | owner, editor |              | `204`                    |

| Property   | Values                                                                                                                                                                                                                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`     | `sticky`, `rect`, `ellipse`, `text`, `connector`, `frame`. Required, can't be changed later                                                                                                                                                                                                                            |
| `x`, `y`   | Top left corner, up to ±10,000,000. Required                                                                                                                                                                                                                                                                           |
| `w`, `h`   | Size, up to 100,000. Without them, each type has its own size. Above 0, only connectors may be 0 or negative                                                                                                                                                                                                           |
| `text`     | Up to 10,000 characters. For a frame, its name                                                                                                                                                                                                                                                                         |
| `z`        | Stacking order. New objects go on top, frames to the bottom. Only in `PATCH`                                                                                                                                                                                                                                           |
| `style`    | `fill`, `stroke`, `textColor` (`#RRGGBB` or `transparent`), `strokeWidth` 0 to 20, `strokeStyle` (`solid`, `dashed`, `dotted`), `fontSize` 8 to 200, `textAlign` (`left`, `center`, `right`), `bold`. Connectors: `route` (`straight`, `elbow`), `arrow` (`none`, `end`, `both`), `labelAt` (`start`, `middle`, `end`) |
| `metadata` | `sourceId`, `targetId`: the objects a connector joins. `authorName`, `aiJobId`                                                                                                                                                                                                                                         |

In a `PATCH`, `style` and `metadata` are merged with what is there. Deleting an object also deletes the connectors attached to it.

## Accounts

| Endpoint                  | Who    | Body                                         | Answer                                                         |
| ------------------------- | ------ | -------------------------------------------- | -------------------------------------------------------------- |
| `POST /api/auth/register` | nobody | `{ name, email, password }`, 8 characters up | `201 { user }`, cookie                                         |
| `POST /api/auth/login`    | nobody | `{ email, password }`                        | `200 { user }`, cookie                                         |
| `POST /api/auth/guest`    | nobody | `{ name? }`                                  | `201 { user, boardId }`, cookie. Comes with a sample board     |
| `POST /api/auth/session`  | nobody | `{ token }`                                  | `200 { user }`, cookie. Turns a token into a browser's sign-in |
| `POST /api/auth/logout`   | nobody |                                              | `204`                                                          |
| `GET /api/auth/me`        | person |                                              | `200 { user }`                                                 |
| `PATCH /api/auth/me`      | person | `{ name }`                                   | `200 { user }`                                                 |

## Workspaces

| Endpoint                                     | Role   | Body              | Answer                    |
| -------------------------------------------- | ------ | ----------------- | ------------------------- |
| `GET /api/workspaces`                        | person |                   | `200 { workspaces }`, own |
| `POST /api/workspaces`                       | person | `{ name }`        | `201 { workspace }`       |
| `PATCH /api/workspaces/{id}`                 | owner  | `{ name }`        | `200 { workspace }`       |
| `GET /api/workspaces/{id}/members`           | member |                   | `200 { members }`         |
| `POST /api/workspaces/{id}/members`          | owner  | `{ email, role }` | `201 { member }`          |
| `PATCH /api/workspaces/{id}/members/{user}`  | owner  | `{ role }`        | `200`                     |
| `DELETE /api/workspaces/{id}/members/{user}` | owner  |                   | `204`                     |

`role` is `owner`, `editor`, `commenter` or `viewer`, here and below.

## Boards

| Endpoint                                 | Role                             | Body                                                | Answer                                                         |
| ---------------------------------------- | -------------------------------- | --------------------------------------------------- | -------------------------------------------------------------- |
| `GET /api/boards`                        | person                           | in the address: `workspaceId`, `search`, `archived` | `200 { boards }`, the 200 changed last                         |
| `POST /api/boards`                       | owner or editor of the workspace | `{ workspaceId, title? }`                           | `201 { board }`                                                |
| `GET /api/boards/{id}`                   | everyone                         |                                                     | `200 { board }`, with your role                                |
| `PATCH /api/boards/{id}`                 | editor, or owner to archive      | `{ title?, archived? }`                             | `200 { board }`                                                |
| `DELETE /api/boards/{id}`                | owner                            |                                                     | `204`                                                          |
| `GET /api/boards/{id}/activity`          | everyone                         |                                                     | `200 { activity }`, the last 50                                |
| `GET /api/boards/{id}/members`           | everyone                         |                                                     | `200 { members }`. `inherited`: the role is from the workspace |
| `POST /api/boards/{id}/members`          | owner                            | `{ email, role }`                                   | `201 { member }`                                               |
| `PATCH /api/boards/{id}/members/{user}`  | owner                            | `{ role }`                                          | `200`                                                          |
| `DELETE /api/boards/{id}/members/{user}` | owner                            |                                                     | `204`                                                          |
| `POST /api/boards/{id}/invites`          | owner                            | `{ role }`, not `owner`                             | `201 { invite }`. The only time the token is shown. 30 days    |
| `DELETE /api/boards/{id}/invites`        | owner                            |                                                     | `204`. Turns off all links                                     |
| `POST /api/invites/accept`               | person                           | `{ token }`                                         | `200 { boardId }`. Never lowers a role you already have        |
| `POST /api/boards/{id}/realtime-token`   | everyone                         |                                                     | `200 { token, url }` for the live connection, 5 minutes        |

"Everyone" means everyone with a role on the board.

## Comments

| Endpoint                                | Role                        | Body                  | Answer             |
| --------------------------------------- | --------------------------- | --------------------- | ------------------ |
| `GET /api/boards/{id}/comments`         | everyone                    |                       | `200 { comments }` |
| `POST /api/boards/{id}/comments`        | owner, editor, commenter    | `{ text, objectId? }` | `201 { comment }`  |
| `PATCH /api/boards/{id}/comments/{id}`  | the author, or an editor up | `{ resolved }`        | `200`              |
| `DELETE /api/boards/{id}/comments/{id}` | the author, or an editor up |                       | `204`              |

## AI jobs

| Endpoint                             | Role          | Body      | Answer                                                             |
| ------------------------------------ | ------------- | --------- | ------------------------------------------------------------------ |
| `POST /api/boards/{id}/ai-jobs`      | owner, editor | see below | `202 { job }`, or `200 { job }` if the same one is already running |
| `GET /api/boards/{id}/ai-jobs`       | everyone      |           | `200 { jobs }`, the last 20                                        |
| `GET /api/boards/{id}/ai-jobs/{job}` | everyone      |           | `200 { job }`                                                      |

```json
{ "type": "cluster", "objectIds": [] }
{ "type": "diagram", "prompt": "A web app with an API, a database and a cache" }
{ "type": "summary", "objectIds": [] }
```

`objectIds` limits the job to these objects. Empty means the whole board. `status` goes from `queued` to `processing` to `completed` (then `result` is filled) or `failed` (then `error` says why). A finished job changes nothing on the board: the browser shows the result, and applying it creates ordinary objects.

The shape of each `result` is in `packages/schemas/src/ai.ts`.

## Health

| Endpoint          | Answer                                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| `GET /api/health` | `200 { status, service, database, databaseMs, redis }`, or `503` when the database can't be reached |
| `GET /health`     | Only on the server's own address: the process is up. Never asks the database, so it can sleep       |

## Live connection

`wss://…/collab`, at the `url` that `realtime-token` returns. It speaks the Hocuspocus protocol, with the board's id as the document name and the realtime token (or a token from `POST /api/eval/session`) in the first message. A client needs the packages `@hocuspocus/provider` and `yjs`: `tests/integration/harness.ts` has a small example, `connect()`.
