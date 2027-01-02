# Coding standards

For the builder and the one reviewer. The plan the owner approved on 1 January 2027:

**Proof**
- e2e: one test per feature, as a made-up household member, on the test site: the screen, again after a reload, and the stored document.
- Integration: one test per connection between services, with the real other side. Call a real outside service when that connection changes and in the daily check; elsewhere it answers from saved answers.
- Amounts only: examples worked out by hand, and every saved recipe compared before and after, at every change to amounts code, on this server.
- Other unit tests are never proof.

**Each change that reaches the household, and each import into their data** (a tools change shows its tool working)
1. The done list, by the Chief of Staff; the owner approves a feature's.
2. A test written from the list, not from the code, with the likeliest failure of that feature in it.
3. Written, mended and repeated on the emulators until it passes there; a bug fix's test fails on the old version first. Then the test site, only for the recording that counts and its replay. If that fails, mend it on the emulators before the next run there.
4. The run is saved in the map of tests, the `goals` folder of `verify-julia`, as they come.
5. The whole map is replayed before a merge: on this server until GitHub runs it.
6. One reviewer who did not build it reads the code and the test: does it follow the done list, and would it fail if Julia were wrong?
7. A change to what is stored: the version now live reads what the new one stores.
8. The Chief of Staff's release yes names that commit.
9. The owner tries a feature.
10. Live, then smoke and observe. A fault: go back to the previous version.

Phone: finger and screen on GitHub's emulated phone with a throwaway database; saving for real is the desktop test; both together is the owner's own try. Two people: ordinary use only. An old browser test goes only when each thing it checks is covered elsewhere.

Each thing is checked once: the builder runs the test files it touched and the card's own case, GitHub runs the suites, type check and lint, the reviewer reads the proof and runs cases of its own. Nobody repeats another's check.

## Reviewer checks

The reviewer records evidence, or why a check does not apply; missing evidence is not a pass.

1. **a clean browser console** — during the affected journey, no unexpected console errors or unhandled failures. Changes with no browser surface may be marked not applicable with a reason.
2. **logging good enough to find a root cause** — lasting logs/measurements identify the failing operation and useful context, connect related events, and expose no secrets. Inspect failure-path evidence; temporary debugging or a silent non-zero exit is insufficient. Each connection between services records its own trace; a connection whose trace shows errors or calls to the wrong account fails.

## Tool and design documentation (reviewer checks)

- Read the applicable official docs matched to the installed version before coding and post a framework map (need → tool or framework feature → exact documentation page) on the card. This check covers every tool used by the change, not only application frameworks.
- Fail the change when any framework-map job lacks a cited applicable documentation page. A top-level site, search result, `llms.txt`, or `llms-full.txt` is not the cited job page; `llms.txt` is only the index used to find that page.
- Start from the tool or framework's own example and change as little as possible.
- Use the built-in feature of the applicable tool before building a workaround; if one is missing, state the gap, the exact docs page checked, and the consequence.

## Integrity (reviewer checks that protect approval and merge)

- A classification or verdict reads the whole record, never a filtered view built for display. A review verdict accounts for every changed file; a skipped reviewable file fails the verdict closed.
- A verdict or approval over a mutable revision re-reads the revision after the deciding agent finishes, so a change landed mid-decision cannot be approved under a stale result.
- A production check measures the real artifact, never an injected fake; an unknown measurement is not reported as zero.
- A scheduled operational action runs the real supported feature, not a read-only check behind a flag that claims the feature is configured.
