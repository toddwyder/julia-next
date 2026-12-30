<!-- A card closes on this Proof section (`pnpm close-card`). CI fails a pull request without it. -->

## Why

## Proof

### Real action
<!-- What was really done on the real surface, and what was seen. Passing tests are not this. -->

### Evidence
<!-- One per line. Before the pull request, run the card's real case on the live site before the work
     and on your change (`pnpm live-check --card JUL-n`, commit scripts/card-runs/JUL-n); after the
     merge, run it on the live site again:
     - /full/path/shot.png https://julia-next-hazel.vercel.app/page <commit the live site was serving>
     - /full/path/observe.txt   (saved `pnpm observe` output) -->

### Done list
<!-- A "Julia product" card: each line of its frozen done list with its picture from Evidence, or
     "Only Todd can show this: why" (scripts/ready-for-todd.ts has the layout). -->

### Failures reported
<!-- It reports its failures, proven in `pnpm observe`: what can fail, which event reports it, and
     the line `pnpm observe` showed when you made it fail. -->

### Why this proves it is done
<!-- The card's sentence, and why this evidence shows it. -->

### Not proven
<!-- What this does not show. -->
