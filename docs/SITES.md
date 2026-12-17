# Sites

A site is a place where machines live: a lab, a venue, a customer's floor.
One Dash instance can run a company with several locations; machines are
assigned to a site and can move between them.

Single-location installs need no sites. Nothing changes until the first one
is created.

## Managing sites

**Sites** in the sidebar (admins): create, rename, add an address, time zone
and notes, delete. Deleting a site keeps its machines, unassigned.

## Assigning and moving machines

- Add Machine / Edit Machine forms have a **Site** field (admins).
- On a machine's page, operators and admins can move it with the **Site**
  dropdown. Every move is recorded in the activity log with both names
  ("Moved from Boston HQ to Orlando Resort: Season opening") and shows up
  under Jobs & Logs → Activity.
- API: `PATCH /api/machines/:id/site` with `{ "siteId": "…" | null, "note": "…" }`
  (operator+), or `siteId` on `POST`/`PATCH /api/machines`.

## Scoping the UI to a site

Once sites exist, a selector appears at the top of the sidebar. Picking a
site scopes the Dashboard, Machines, Maintenance, Calendar and Jobs & Logs
to that site's machines. The choice is remembered per browser. Machines
without a site appear only under **All sites**.

## Kiosk per site

`/?site=<siteId>` turns the public kiosk into a per-site display, for
example one screen per venue. A site switcher appears in the kiosk header
when sites exist.

## API

| Method | Path | Who |
|--------|------|-----|
| `GET` | `/api/sites` | any user; includes `machineCount` |
| `GET` | `/api/sites/public` | public; id and name only, for the kiosk |
| `GET` | `/api/sites/:id` | any user |
| `POST` | `/api/sites` | admin |
| `PATCH` | `/api/sites/:id` | admin |
| `DELETE` | `/api/sites/:id` | admin |
| `GET` | `/api/machines?siteId=…` and `/api/machines/public?siteId=…` | filter by site |
| `PATCH` | `/api/machines/:id/site` | operator |
