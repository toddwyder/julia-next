---
name: julia-handoff
description: "Hand the Julia supervising session over to a fresh thread so that exactly one supervisor exists afterwards. Use when the supervising thread passes about 450 items, or when told to hand off."
---

# Hand off the Julia supervisor

There is exactly one supervising thread, and the daily check's schedule shows which: the thread that `scheduled-task:ef9b8f46-1126-4a57-bfaa-9f4b16b2a27c` is bound to. When it is replaced, everything that wakes it moves with the job, in this order. A leftover supervisor wakes on its old reviewers' results, merges and messages Todd: that has happened.

## Old thread, in order

1. Write `/home/ubuntu/julia-handoff-<date>-<letter>.md`: what is open (each PR with its head, builder thread, reviewer thread, whether it is watched or has auto-merge on, next step), the queue, what Todd is waiting on, and Todd's rules. Update `/home/ubuntu/julia-supervisor-state.md`.
2. Launch the new thread (`t3_thread_launch`, pinned) with a first message that says: read [supervisor-rules.md](supervisor-rules.md), the handoff file and the state file, run the one-supervisor check, watch every open pull request, then do a normal pass.
3. Rebind the daily check's schedule to the new thread, at every handoff: the Chief of Staff's schedule finds the supervisor through the thread it is bound to. Keep its prompt and time. If the 20-minute timer `scheduled-task:d222620d-f736-4711-b4b6-8f0c4cf70218` is still enabled, rebind it too.
4. Stop every pull request watch here (`unwatch_pull_request` for each in `list_thread_pull_requests`), so that no event comes back to this thread.
5. Unpin and archive the old thread. If it has running delegated tasks, cancel them or wait; an old thread must not be left able to wake.

## New thread, first

1. Read [supervisor-rules.md](supervisor-rules.md).
2. One-supervisor check: `list_scheduled_tasks` and look at the daily check's schedule alone. Bound here, else rebind.
3. `t3_thread_list` with no status filter: archive and unpin every other thread titled like "Julia: continue from handoff" or "Julia supervisor".
4. `watch_pull_request` on every open pull request, with `until: "merged"`.
5. Start every builder and reviewer from this thread, never from an old one.
6. Tell Todd only what changed for him, in Pacific time, plain words.
