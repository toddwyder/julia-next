# Mutation audit (JUL-515): backup and restore, partly counted

**This is not an audit of all of backup and restore.** About a third of the changes were counted. The
checks of what a restore writes, the "recipes went missing" check, the backup command, file names, the
deleting of old backups and the lock were not.

Stryker changes the code one small way at a time and runs the tests. A change that no test fails on was
missed.

## Counted, on 30 Dec 2026 at commit 46c9cf6d

| What | Changes | Caught | Missed |
| --- | --- | --- | --- |
| Reading and checking a backup file (`scripts/backup-format.ts`, lines 1 to 126) | 323 | 191 | 132 |
| `scripts/restore.ts` | 76 | 60 | 16 |
| `scripts/backup-firestore.ts` | 159 | 114 | 45 |
| Together | 558 | 365 | 193 |

Of the 193 missed, 29 now fail a new or stronger test and 164 have a reason below. 6 more changes in
`restore.ts` only change what is printed and were left out. A change that made a run hang counts as caught.

**There is no count after the new tests.** The 29 were checked one at a time, by making the change by
hand and running the new and stronger tests. Those tests were not measured against anything else.

## Not counted

| What | Changes |
| --- | --- |
| Checks of what a restore writes, and moving references (`backup-format.ts`, lines 127 to 291) | 453 |
| "Recipes went missing" (`backup-format.ts`, lines 267 to 268 and 368 to 402) | 53 |
| The backup command (`scripts/backup.ts`) | about 206 |
| File names, never replacing a file, which old backups expire (`backup-format.ts`, lines 303 to 367) | 101 |
| The record and the deleting of old backups (`backup-format.ts`, lines 403 to 511) | 133 |
| One backup at a time (`scripts/backup-lock.ts`) | 36 |

A later, smaller count is planned for the first three rows. File names, the deleting of old backups and
the lock (270 changes) are left out of it too: lower risk for the time they take.

The copy of the backup to GitHub (`scripts/backup-copy*.ts`, JUL-486) is not in the audit at all.

## Missed changes that now fail a test

**a backup saved before still reads** (2)

- `scripts/backup-format.ts:39` `!step \|\| !items.length` to `!step && !items.length`
- `scripts/backup-format.ts:39` `!step` to `step`

**a capture time that no calendar has is refused** (3)

- `scripts/backup-format.ts:97` `time !== undefined && !Number.isNaN(time.getTime()) && time.` to `time !== undefined && !Number.isNaN(time`
- `scripts/backup-format.ts:97` `time !== undefined && !Number.isNaN(time.getTime())` to `time !== undefined \|\| !Number.isNaN(time`
- `scripts/backup-format.ts:97` `time.toISOString() === value` to `true`

**a backup an earlier version wrote, which names how it was saved, still reads** (4)

- `scripts/backup-format.ts:116` `savedAs !== undefined && typeof savedAs !== 'string'` to `false`
- `scripts/backup-format.ts:116` `typeof savedAs !== 'string'` to `true`
- `scripts/backup-format.ts:116` `typeof savedAs !== 'string'` to `typeof savedAs === 'string'`
- `scripts/backup-format.ts:116` `'string'` to `""`

**the household library can be put back, told to and one file at a time** (3)

- `scripts/restore.ts:32` `positionals.length !== 1` to `false`
- `scripts/restore.ts:35` `project !== TEST_SITE_FIREBASE_CONFIG.projectId \|\| values['r` to `true`
- `scripts/restore.ts:38` `'really-household'` to `""`

**a file is checked against the project it came from and the one it goes into** (2)

- `scripts/restore.ts:47` `checkDocuments(documents, backup.project);` to `;`
- `scripts/restore.ts:49` `checkDocuments(documents, project);` to `;`

**a restore that cannot reach the database ends 2 and says it failed, never that it restored** (3)

- `scripts/restore.ts:75` `{` to `{}`
- `scripts/backup-firestore.ts:137` `{` to `{}`
- `scripts/backup-firestore.ts:138` `throw new Error(`${(thrown as Error).message}. ${written} of` to `;`

**the test household's collections and Julia's own counts and sync records are never saved, counted or restored** (4)

- `scripts/backup-firestore.ts:11` `'usage'` to `""`
- `scripts/backup-firestore.ts:11` `'keepSync'` to `""`
- `scripts/backup-firestore.ts:11` `'keepImported'` to `""`
- `scripts/backup-firestore.ts:11` `'keepSignIn'` to `""`

**a wrong --emulator is a wrong command** (2)

- `scripts/backup-firestore.ts:26` `/^(?:127\.0\.0\.1\|localhost):(\d{1,5})$/` to `/(?:127\.0\.0\.1\|localhost):(\d{1,5})$/`
- `scripts/backup-firestore.ts:26` `/^(?:127\.0\.0\.1\|localhost):(\d{1,5})$/` to `/^(?:127\.0\.0\.1\|localhost):(\d{1,5})/`

**the household backup signs in as this machine, and says so when it has no sign-in** (2)

- `scripts/backup-firestore.ts:36` `emulator === undefined` to `false`
- `scripts/backup-firestore.ts:36` `{ project, origin: 'https://firestore.googleapis.com', token` to `{}`

**a write the database refuses says why and how far it got** (3)

- `scripts/backup-firestore.ts:48` `!response.ok` to `false`
- `scripts/backup-firestore.ts:48` `{` to `{}`
- `scripts/backup-firestore.ts:138` ``${(thrown as Error).message}. ${written} of ${documents.len` to ````

**a database with more collections than one answer lists is read whole** (1)

- `scripts/backup-firestore.ts:70` `pageToken` to `false`

## Missed changes left without a test

### Only changes words that are printed (121)

The file is still refused, or the run still fails, as before.

- `scripts/backup-format.ts` lines 55 to 82: finding the byte where a file stops being JSON, for the error message (94)
- `scripts/backup-format.ts` line 89: a shortened id in an error message (1)
- `scripts/backup-format.ts` lines 117 to 122: the words of a refusal (5)
- `scripts/restore.ts` line 32: the words of a refusal (1)
- `scripts/restore.ts` line 39: the words of a refusal (1)
- `scripts/restore.ts` line 52: the words of a refusal (1)
- `scripts/restore.ts` line 56: the error's cause, which nothing prints (1)
- `scripts/restore.ts` lines 72 to 73: the two lines printed after a restore (2)
- `scripts/restore.ts` line 76: the line a failed restore prints; it still ends 2 (1)
- `scripts/backup-firestore.ts` line 20: the words of a refusal (3)
- `scripts/backup-firestore.ts` lines 50 to 51: the database's status word in an error (8)
- `scripts/backup-firestore.ts` line 57: the words for an answer that cannot be read (1)
- `scripts/backup-firestore.ts` lines 135 to 138: the count and cause in the words of a failed write (2)

### Only changes the layout of a backup file, or the order in it (9)

It holds the same and still reads back.

- `scripts/backup-format.ts` lines 28 to 39: how the JSON is indented (3)
- `scripts/backup-format.ts` line 46: the order of documents, which have unique paths (6)

### Ends the same way (24)

Another check refuses the same input, or nothing more or less is done.

- `scripts/backup-format.ts` line 91: a document that is not an object is refused further on (6)
- `scripts/backup-format.ts` lines 96 to 97: a capture time is refused unless it reads back exactly as written (7)
- `scripts/backup-format.ts` line 119: the type check; the pattern beside it still refuses any other text, and only a file written by hand has anything but text here (1)
- `scripts/restore.ts` line 28: only when `--` is typed, and then the command is refused and writes nothing (3)
- `scripts/backup-firestore.ts` line 26: a wrong --emulator is refused all the same (1)
- `scripts/backup-firestore.ts` line 44: the same request is sent (1)
- `scripts/backup-firestore.ts` line 64: a made-up collection name is added, which matches nothing (1)
- `scripts/backup-firestore.ts` lines 67 to 68: a second page of collection names; the emulator answers the same, and Julia keeps 6 collections (2)
- `scripts/backup-firestore.ts` line 84: a collection emptied between being listed and being read would fail the run aloud, and nothing wrong is saved (1)
- `scripts/backup-firestore.ts` line 88: nothing more is read (1)

### Moves the edge of a limit that has margin around it (7)

- `scripts/backup-firestore.ts` line 27: the highest port number accepted, and its message (3)
- `scripts/backup-firestore.ts` lines 111 to 118: where a large restore is cut into write requests, 1 MB inside what Firestore takes (4)

### Only an outside service could show it (3)

The repository refuses a test that stands in for one (`scripts/check-no-fakes.mjs`).

- `scripts/backup-firestore.ts` line 36: the household project's address at Google; broken, the daily backup fails and says so (1)
- `scripts/backup-firestore.ts` line 43: the type of the request as Google reads it; refused, the backup or restore fails and says so (1)
- `scripts/backup-firestore.ts` line 55: **with this check broken, a restore answered by something other than Firestore, such as a sign-in page, would say it restored.** The real code says it failed; no test keeps it so (1)

## Running it again

`AREA=backup pnpm mutation-audit`, inside a container with no network and an empty HOME: a change can
remove what keeps a restore off the household project, so the config refuses to run anywhere a network
card is up. One worker. It needs `--mutate` on a part at a time and `--force` after a test is added.
