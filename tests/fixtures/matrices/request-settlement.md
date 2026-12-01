# Request Settlement

Tracks how `StudyRequest` settles once and propagates failure attribution to `StudyControl`.

## Reading

- Each row concludes `to`, `outcome`, and `cause` for one ticket `from` state, lifecycle `event`, and optional `usage` and `budget` guards.
- Blank `usage` or `budget` cells admit every value along that axis.

## Axes

| column  | part      | from                                                                                                          |
| ------- | --------- | ------------------------------------------------------------------------------------------------------------- |
| from    | condition | Current ticket state (`open`, `settled`)                                                                      |
| event   | condition | Lifecycle operation (`finish`, `fail`, `abort`)                                                               |
| usage   | condition | Usage shape validity (`valid`, `invalid`)                                                                     |
| budget  | condition | Budget and deadline state (`within`, `over`, `expired`)                                                       |
| to      | outcome   | Next ticket state (`settled`)                                                                                 |
| outcome | outcome   | Operation disposition (`accepted`, `refused`, `ignored`)                                                      |
| cause   | outcome   | Resulting control failure cause (`clear`, `capacity`, `deadline`, `infrastructure`, `content`, `interrupted`) |

## Transitions

| id                   | from    | event  | usage   | budget  | to      | outcome  | cause          | why                                                                                     | state |
| -------------------- | ------- | ------ | ------- | ------- | ------- | -------- | -------------- | --------------------------------------------------------------------------------------- | ----- |
| request-settlement-1 | open    | finish | valid   | within  | settled | accepted | clear          | Valid usage within budget completes settlement without latching a failure.              | holds |
| request-settlement-2 | open    | finish | valid   | over    | settled | refused  | capacity       | Valid usage over admitted capacity latches a capacity failure and throws.               | holds |
| request-settlement-3 | open    | finish | valid   | expired | settled | refused  | deadline       | Valid usage after an expired deadline latches a deadline failure and throws.            | holds |
| request-settlement-4 | open    | finish | invalid |         | settled | refused  | infrastructure | Invalid usage settles once, latches an infrastructure failure, and throws.              | holds |
| request-settlement-5 | open    | fail   |         |         | settled | accepted | content        | Explicit failure settles the ticket once and latches the supplied failure.              | holds |
| request-settlement-6 | open    | abort  |         |         | settled | accepted | interrupted    | Parent signal abort settles an open ticket conservatively as interrupted.               | holds |
| request-settlement-7 | settled | finish |         |         | settled | refused  | infrastructure | Repeating finish on a settled ticket latches infrastructure and refuses.                | holds |
| request-settlement-8 | settled | fail   |         |         | settled | refused  | infrastructure | Repeating fail on a settled ticket latches infrastructure and refuses.                  | holds |
| request-settlement-9 | settled | abort  |         |         | settled | ignored  | interrupted    | Signal abort after clean settlement leaves the ticket ignored while control interrupts. | holds |
