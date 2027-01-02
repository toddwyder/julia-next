---
name: julia-handoff
description: "Restart the Julia supervising thread with an empty memory, in the same thread. Use when the end-of-turn check says so, or when told to hand off."
---

# Restart the Julia supervisor

The thread stays: same address, schedule, pull request watches and children. Launch no new one.

1. Overwrite `/home/ubuntu/julia-supervisor-state.md` with only what is open: each pull request with its head, builder thread and next step; the queue; what Todd is waiting on and was already told; the rules not in [supervisor-rules.md](supervisor-rules.md). It is the only handoff file.
2. Wait until no command of yours runs in the background.
3. `t3_thread_send` to your own thread id with `freshContext: true` and `mode: "queue"`: "You are the Julia supervisor, restarted. Read `.agents/skills/julia-handoff/supervisor-rules.md` and `/home/ubuntu/julia-supervisor-state.md`, then go on." End your turn.
