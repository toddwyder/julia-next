<!-- A card closes on this Proof section and nothing else (`pnpm close-card`). Fill in every part.
     CI fails a pull request without it. Delete none of the headings. -->

## Why

## Proof

Card: <!-- JUL-n -->
Head: <!-- the full commit the evidence was made at; it must be the head that gets merged -->

### Real action
<!-- What was really done, on the real surface: a browser on an address, a real request, a real run
     on the server. Passing tests are not this. -->

### Evidence
<!-- Screenshots or recordings, and saved `pnpm observe` output. One per line:
     - /full/path/shot.png https://julia-next-hazel.vercel.app/page <commit the live site was serving>
     - /full/path/observe.txt
     Before the pull request, show it on the real surface you can reach; after the merge, make these
     lines show the deployed site. `pnpm close-card` refuses test output, green CI, a local server or
     an emulator. -->

Made by: <!-- the command that produced it -->

### Why this proves it is done
<!-- The card's sentence, and why this evidence shows it. Would it have caught the bug? -->

### Not proven
<!-- What this does not show. "Nothing" is a claim a reviewer will test. -->

### Observability
<!-- What can fail, which event reports it, and that event as `pnpm observe` printed it
     (add --tests for one you caused). If there is truly none: "No event: why". -->

### Recurrence check
<!-- For a bug fix: "- path/to/file.test.ts :: test name". The gate runs it itself: it must pass at
     the merged head and fail with your changes put back. Otherwise the line: Not a bug fix -->
