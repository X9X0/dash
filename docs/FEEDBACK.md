# Feedback: feature requests and bug reports

Every signed-in user, viewers included, can open **Feedback** in the sidebar
and ask for a feature or report a bug. Submissions stay on the instance and
go to its administrators, who are notified in-app. Nothing is sent anywhere
else unless an admin chooses to forward it.

The page the user was on, their browser and the Dash version are attached
to each submission so admins can reproduce bugs. Users see their own items,
their status, and the upstream issue link once one is forwarded.

## Admin triage

Admins see the full queue with filters, set a status (open, under review,
planned, forwarded, done, declined; the submitter is notified of changes),
keep an internal note nobody else sees, and delete items.

## Where forwarded items go

The **Destination** card at the top of the Feedback page (admins) chooses:

| Mode | Meaning |
|------|---------|
| **Dash project** | Issues are filed against `X9X0/dash`, where Dash is developed. The default. |
| **A fork** | Issues go to an `owner/repo` you name. For teams developing Dash privately, so their users' requests reach *their* tracker. |
| **Local only** | No forwarding. The Forward button disappears; requests are handled by this instance's admins. |

`UPSTREAM_REPO` in `server/.env` seeds the default for installs configured
the old way; once a choice is saved in the UI it takes precedence.

## How forwarding works

**Forward upstream** on an item opens a dialog with the exact issue title and
body. The body never includes the submitter's name or email: just the
request, the type, the Dash version it was reported on and, for bugs, the
page and browser. The admin can edit both before sending.

- Without configuration, GitHub's "new issue" page opens in the admin's
  browser, pre-filled. The admin submits it under their own GitHub account
  and pastes the issue link back so the item is marked as forwarded.
- With `GITHUB_TOKEN` set in `server/.env` (a fine-grained token with
  *Issues: read and write* on the destination repo), the server creates the
  issue itself and records the link.

## API

| Method | Path | Who |
|--------|------|-----|
| `GET` | `/api/feedback` | any user: own items; admins: all (`?status=`, `?type=`) |
| `POST` | `/api/feedback` | any user (rate limited) |
| `GET` | `/api/feedback/:id` | owner or admin |
| `PATCH` | `/api/feedback/:id` | owner while open (title, description); admin (status, adminNote, upstreamUrl) |
| `DELETE` | `/api/feedback/:id` | owner while open; admin |
| `GET` | `/api/feedback/:id/forward-preview` | admin |
| `POST` | `/api/feedback/:id/forward` | admin |
| `GET` / `PUT` | `/api/settings/feedback` | admin (PUT needs a session) |
