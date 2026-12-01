# Keyed Replay Routing

Classifies how `StudyOllamaKeyedReplay.fetch` routes a request from replay state, request identity, and live sender availability.

## Reading

- Each row concludes `disposition` and `source` from `closed`, `fault`, `role`, `origin`, `hit`, and `live`.
- Blank condition cells admit every value along that axis.

## Axes

| column      | part      | from                                                               |
| ----------- | --------- | ------------------------------------------------------------------ |
| closed      | condition | Replay close state (`open`, `closed`)                              |
| fault       | condition | Prior latched replay fault (`clear`, `latched`)                    |
| role        | condition | Requested role membership (`listed`, `unlisted`)                   |
| origin      | condition | Request origin match (`match`, `foreign`)                          |
| hit         | condition | Recorded exchange lookup (`recorded`, `absent`)                    |
| live        | condition | Live fallback sender (`present`, `absent`)                         |
| disposition | outcome   | Fetch routing outcome (`serve-recorded`, `forward-live`, `refuse`) |
| source      | outcome   | Response provenance (`replay`, `live`, `unanswered`)               |

## Rules

| id                     | closed | fault   | role     | origin  | hit      | live    | disposition    | source     | why                                                                                   | state |
| ---------------------- | ------ | ------- | -------- | ------- | -------- | ------- | -------------- | ---------- | ------------------------------------------------------------------------------------- | ----- |
| keyed-replay-routing-1 | closed |         |          |         |          |         | refuse         | unanswered | A closed keyed replay refuses every fetch immediately.                                | holds |
| keyed-replay-routing-2 | open   | latched |          |         |          |         | refuse         | unanswered | An open replay with a latched fault refuses fetch before reading any exchange.        | holds |
| keyed-replay-routing-3 | open   | clear   | listed   | match   | recorded |         | serve-recorded | replay     | An open clear replay serves a listed matching recorded exchange from replay.          | holds |
| keyed-replay-routing-4 | open   | clear   | unlisted |         |          | present | forward-live   | live       | An open clear replay forwards an unlisted role to the present live sender.            | holds |
| keyed-replay-routing-5 | open   | clear   | unlisted |         |          | absent  | refuse         | unanswered | An open clear replay refuses an unlisted role when the live sender is absent.         | holds |
| keyed-replay-routing-6 | open   | clear   | listed   | foreign |          | present | forward-live   | live       | An open clear replay forwards a listed role on a foreign origin to the live sender.   | holds |
| keyed-replay-routing-7 | open   | clear   | listed   | foreign |          | absent  | refuse         | unanswered | An open clear replay refuses a listed role on a foreign origin when live is absent.   | holds |
| keyed-replay-routing-8 | open   | clear   | listed   | match   | absent   | present | forward-live   | live       | An open clear replay forwards a matching absent miss when the live sender is present. | holds |
| keyed-replay-routing-9 | open   | clear   | listed   | match   | absent   | absent  | refuse         | unanswered | An open clear replay refuses a matching absent miss when the live sender is absent.   | holds |
