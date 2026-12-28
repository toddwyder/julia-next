---
name: julia-handoff
description: "Hand the Julia supervising session over to a fresh thread so that exactly one supervisor exists afterwards. Use when the supervising thread passes about 450 items, or when told to hand off."
---

# Hand off the Julia supervisor

There is exactly one supervising thread. When it is replaced, everything that belongs to it moves with the job, in this order. A leftover supervisor wakes on its old reviewers' results, merges and messages Todd: that has happened.

## Old thread, in order

1. Write `/home/ubuntu/julia-handoff-<date>-<letter>.md`: what is open (each PR with its head, builder thread, reviewer thread, next step), the queue, what Todd is waiting on, and Todd's rules. Update `/home/ubuntu/julia-supervisor-state.md`.
2. Launch the new thread (`t3_thread_launch`, pinned) with a first message that says: read the handoff file and the state file, run the one-supervisor check, then do a normal pass.
3. Rebind BOTH schedules to the new thread: `scheduled-task:d222620d-f736-4711-b4b6-8f0c4cf70218` (supervisor, every 20 minutes) and `scheduled-task:ef9b8f46-1126-4a57-bfaa-9f4b16b2a27c` (daily check). Keep each prompt and interval.
4. Unpin and archive the old thread. If it has running delegated tasks, cancel them or wait; an old thread must not be left able to wake.

## New thread, first

1. `list_scheduled_tasks`: both schedules bound here, else rebind.
2. `t3_thread_list` with no status filter: archive and unpin every other thread titled like "Julia: continue from handoff" or "Julia supervisor".
3. Start every builder and reviewer from this thread, never from an old one.
4. Tell Todd only what changed for him, in Pacific time, plain words.

The 20-minute supervisor task repeats the one-supervisor check every run, so a missed step is caught within 20 minutes.
