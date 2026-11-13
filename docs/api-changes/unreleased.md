# API changes in Unreleased

What a program driving CozyVTT may notice in the next release. The HTTP routes and live-table events are not a versioned public API, but programs do drive them with a signed-in account. These are the changes such a program may notice; the changelog's entries explain each one for everyone else.

- *Admin.* `GET /api/admin/settings` and `PUT /api/admin/settings` no longer carry `timezone` in `settings`: the column that held it is gone. It was `UTC`, or what a version before 1.5.4 stored, and nothing read it. A `timezone` sent to `PUT /api/admin/settings` or `POST /api/setup/init` is ignored, as before.

- *Game systems.* Nothing changes for a request. The database now keeps each game system as a row of a table, and a campaign, character, character template and creature names one by its id; the values are the same. `gameSystem` is still `FIFTH_EDITION`, `FANTASY_D20`, `HORROR_D100` or `null` in every answer, archive, character file and event, every route takes the same values, the value an older version gave a system is still read, and any other value is still answered 400 "CozyVTT does not support that game system." A write that names a system whose row the database does not hold is answered 400 "That game system is not installed on this server." (a campaign's import: 400 "The archive names a game system that is not installed on this server, so nothing was imported."); it was a 500. That can only happen when the row goes between the request's check and the write.

- *Dice.* Nothing changes for a request. A stored roll has two new columns, the target it was rolled against and how it was judged, which nothing writes yet; `GET /api/campaigns/:campaignId/dice-rolls`, `dice.rolled` and `dice.rolled.secret` carry the fields they did.
