# Custody Lifecycle

Tracks the caller-driven lifecycle transitions and outcomes of a `StudyResultStore` session.

## Reading

- Each row concludes `to` and `outcome` for one current `from` phase, store `event`, and optional `readiness` and `fault` guards.
- A blank `readiness` or `fault` cell applies across every value of that axis.

## Axes

| column    | part      | from                                                         |
| --------- | --------- | ------------------------------------------------------------ |
| from      | condition | Current custody phase (`new`, `ready`, `sealed`, `failed`)   |
| event     | condition | Caller store operation (`create`, `start`, `finish`, `seal`) |
| readiness | condition | Terminal trial completeness (`incomplete`, `complete`)       |
| fault     | condition | Disk custody integrity (`clear`, `conflict`)                 |
| to        | outcome   | Next custody phase (`new`, `ready`, `sealed`, `failed`)      |
| outcome   | outcome   | Operation disposition (`accepted`, `refused`)                |

## Transitions

| id                   | from   | event  | readiness  | fault    | to     | outcome  | why                                                                              | state |
| -------------------- | ------ | ------ | ---------- | -------- | ------ | -------- | -------------------------------------------------------------------------------- | ----- |
| custody-lifecycle-1  | new    | create |            | clear    | ready  | accepted | A clear destination lets creation write the manifest and ready the store.        | holds |
| custody-lifecycle-2  | new    | create |            | conflict | failed | refused  | A directory conflict during creation fails the store permanently.                | holds |
| custody-lifecycle-3  | new    | start  |            |          | new    | refused  | Starting a trial before creation fails custody without leaving phase new.        | holds |
| custody-lifecycle-4  | new    | finish |            |          | new    | refused  | Finishing a trial before creation fails custody without leaving phase new.       | holds |
| custody-lifecycle-5  | new    | seal   |            |          | new    | refused  | Sealing before creation fails custody without leaving phase new.                 | holds |
| custody-lifecycle-6  | ready  | create |            |          | ready  | refused  | Repeated creation after ready refuses custody while staying ready.               | holds |
| custody-lifecycle-7  | ready  | start  |            | clear    | ready  | accepted | A clear trial directory lets start open an append-only evidence sink.            | holds |
| custody-lifecycle-8  | ready  | start  |            | conflict | failed | refused  | A disk conflict while opening a trial directory moves the store to failed.       | holds |
| custody-lifecycle-9  | ready  | finish |            | clear    | ready  | accepted | A clear started trial lets finish drain evidence and write its attempt record.   | holds |
| custody-lifecycle-10 | ready  | finish |            | conflict | failed | refused  | A disk conflict while writing an attempt fails custody permanently.              | holds |
| custody-lifecycle-11 | ready  | seal   | incomplete |          | ready  | refused  | An incomplete schedule refuses sealing before modifying phase ready.             | holds |
| custody-lifecycle-12 | ready  | seal   | complete   | clear    | sealed | accepted | A complete schedule with a clear execution tree seals custody deterministically. | holds |
| custody-lifecycle-13 | ready  | seal   | complete   | conflict | failed | refused  | A disk conflict across a complete execution fails custody during sealing.        | holds |
| custody-lifecycle-14 | sealed | create |            |          | sealed | refused  | A sealed store refuses creation permanently.                                     | holds |
| custody-lifecycle-15 | sealed | start  |            |          | sealed | refused  | A sealed store refuses starting another trial.                                   | holds |
| custody-lifecycle-16 | sealed | finish |            |          | sealed | refused  | A sealed store refuses finishing another attempt.                                | holds |
| custody-lifecycle-17 | sealed | seal   |            |          | sealed | refused  | A sealed store refuses repeated sealing.                                         | holds |
| custody-lifecycle-18 | failed | create |            |          | failed | refused  | A failed store refuses creation permanently.                                     | holds |
| custody-lifecycle-19 | failed | start  |            |          | failed | refused  | A failed store refuses starting another trial.                                   | holds |
| custody-lifecycle-20 | failed | finish |            |          | failed | refused  | A failed store refuses finishing another attempt.                                | holds |
| custody-lifecycle-21 | failed | seal   |            |          | failed | refused  | A failed store refuses sealing permanently.                                      | holds |
