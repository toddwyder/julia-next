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
<!-- One file or link per line, as "- /full/path" or "- https://...". Raw output a script wrote,
     not retyped. Each must name the Head commit, in its file name or inside. -->

Made by: <!-- the command that produced it -->

### Why this proves it is done
<!-- The card's sentence, and why this evidence shows it. Would it have caught the bug? -->

### Not proven
<!-- What this does not show. "Nothing" is a claim a reviewer will test. -->

### Observability
<!-- What can fail, which event reports it, and that event as `pnpm observe` printed it
     (add --tests for one you caused). If there is truly none: "No event: why". -->

### Recurrence check
<!-- For a bug fix: the check in code that would catch it again, as early as possible, one per line,
     "- path/to/file.test.ts :: test name", then the check failing on the broken code. Otherwise the
     line: Not a bug fix -->

Red when broken: <!-- /full/path or link to that failing output; it names the Head commit -->
