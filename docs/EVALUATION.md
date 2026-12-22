# Evaluating Mirro

Replace `SITE` with the live link. The API answers on the same address as the website.

**The server may be asleep.** It runs on a free plan that stops after 15 minutes without a visitor. The first request then takes about a minute and succeeds, so please allow up to two minutes for the first call. After that, answers take their normal time.

## The four endpoints

**1. A board and four users**

```bash
curl -X POST SITE/api/eval/session
```

```json
{
  "board_id": "d1b0…",
  "owner_token": "eyJ…",
  "editor_token": "eyJ…",
  "commenter_token": "eyJ…",
  "viewer_token": "eyJ…"
}
```

Status `201`. Needs no body and no sign-in. Every call makes a new board. Tokens are valid for 72 hours.

**2. Read the objects**

```bash
curl SITE/api/boards/$BOARD/objects -H "Authorization: Bearer $OWNER"
```

```json
{
  "objects": [
    { "id": "7ef5…", "type": "sticky", "x": 100, "y": 100, "w": 200, "h": 150, "text": "Example" }
  ]
}
```

Status `200`, for all four roles. Each object also has `z`, `style`, `metadata`, `createdAt`, `updatedAt` and `createdBy`.

**3. Create an object**

```bash
curl -X POST SITE/api/boards/$BOARD/objects \
  -H "Authorization: Bearer $EDITOR" -H "Content-Type: application/json" \
  -d '{"type":"sticky","x":100,"y":100,"w":200,"h":150,"text":"New sticky note"}'
```

```json
{ "id": "7ef57486-4393-4800-af77-61d6398d2cce" }
```

Status `201`, for owner and editor. `type` is one of `sticky`, `rect`, `ellipse`, `text`, `connector`, `frame`. `type`, `x` and `y` are required.

**4. Change an object**

```bash
curl -X PATCH SITE/api/boards/$BOARD/objects/$ID \
  -H "Authorization: Bearer $EDITOR" -H "Content-Type: application/json" \
  -d '{"x":250,"text":"Updated content"}'
```

Status `200` with the full object. Only the properties that are sent change.

## Open the board in a browser

Put a role's token behind the `#`:

```
SITE/board/<board_id>#token=<owner_token>
```

The page takes the token out of the address at once and signs in with it. The part after `#` never reaches a server. Several browsers can be open with different tokens. **In one browser, all tabs share one sign-in**, so use separate profiles or private windows for separate people.

The board's address without a token asks for a sign-in and has a field for the token there.

## What to expect

| Try                                               | Result                                                                                         |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Create through the API while two browsers look on | It appears in both without a reload                                                            |
| Draw in a browser, then `GET`                     | It is there as soon as the top bar says "Synced"                                               |
| 100 creations at once from several users          | Each gets its own id, all are in the next `GET`. On the free server this takes 3 to 10 seconds |
| Create as commenter or viewer                     | `403`                                                                                          |
| No token, or a wrong one                          | `401`                                                                                          |
| A board or object that doesn't exist              | `404`                                                                                          |
| A wrong type, a missing `x`, a width of 0         | `400` with the name of the field                                                               |
| Go offline in one browser, edit in both, return   | Both sets of changes are there                                                                 |

**A create whose answer was lost** can be repeated safely with a header `Idempotency-Key: <any text>`. The same key gives the same object. Without the header, each request creates one object.

**Limits:** 6,000 requests a minute for each token. `POST /api/eval/session` has no limit of its own.

## Check everything at once

With the repository, Node 22.18 and pnpm:

```bash
pnpm install
pnpm check:live SITE
```

This does the steps above, with 100 creations by two people at the same moment, and says what passed.
