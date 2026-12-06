# Delivering an installer to him

How a build gets from a passing gate into his hands, and the traps found the
hard way.

## Never publish the release

The installer has the TMDB key baked inside it. A published release asset is
readable by anyone, so the gate build stays on a DRAFT release and the file
travels by an anyone-with-link page instead. He has said those links stay alive,
so they are not to be deleted on our own initiative.

## The share page, not just the upload

A Gofile guest account's root folder is private by default, and a folder page
inherits that. Uploading both exes into one folder produced a page that answered
"This content is not publicly accessible" even though the upload API returned
`status: ok` with a `downloadPage`. One file per page is the shape that works:
upload with no `folderId`, so each file gets its own content page.

A share link is not delivered until an anonymous visitor has rendered it. Open it
in the browser, see the public badge and a Download button, and keep the
screenshot. The upload API's `downloadPage` is not evidence that the page works.

## Check the bytes, every time

- The asset downloaded from the draft must hash to the sha256 the gate run
  printed, and be the same byte count.
- The host's own md5 of the file it received must equal the local md5. That is
  what rules out a truncated or re-encoded upload.
- Report the name, the byte size and the sha256 with the link.

## It expires

A guest upload is deleted after a period of inactivity. The link is good for the
day it is sent, not forever. A build he is meant to keep needs a home that does
not rot.

## Gating one tree: the run, from tag to draft

Everything below is what a run needs if the agent that started it is gone.

**The tag carries the version.** Tag the exact commit `v<version>-gate-<sha7>`,
for example `v1.2.6-gate-dd4121e`. The workflow reads the expected version out of
that tag (strip the leading `v`, strip `-gate-<hex>`) and then refuses to go on
unless `dist\Cinema-Setup-<version>.exe` exists after the build. So the tag's
version and `package.json`'s version at that commit must be the same number, and
a run tagged for a version the tree does not carry dies in the build step rather
than gating a tree nobody asked for. Do not bump `package.json` from this side:
version is the app side's field.

**The release tag is the tag without `-gate-`.** `v1.2.6-gate-dd4121e` attaches
to `v1.2.6`. The plain tag is created first, at the gated commit, and the release
is created on it with `--verify-tag`, never with `--target`: GitHub answers 403
"Resource not accessible by integration" for a release whose target is not a
branch tip when the compare range touches a workflow file, and a job token
cannot hold the workflows scope. Drafts only, always.

**The probe runs from main, not from the tag.** The workflow checks the app out
at the tag and the probe at `main`, so a probe change applies to the next run
without being tagged. That is why gates 14, 15 and 16 can be added the day of a
gate.

**Dispatch:**

```
gh workflow run verify-build.yml --repo thekiller28th-png/nova-player \
  --ref v1.2.6-gate-dd4121e -f tag=v1.2.6-gate-dd4121e
```

The dispatch passes the tag twice on purpose: the run must be *on* the tag it
builds. Leave `override_refusal` empty unless main says otherwise; when it is
set the run attaches anyway and writes `REFUSAL OVERRIDDEN: <reason>` with the
failing gates into the log, `out3\override.txt` and the draft's notes.

**The refusal is the verdicts, not the exit code.** `out3\verdicts.json` must
carry gates 1 through 16. Any `FAIL` refuses. `NOT MEASURED` does not refuse and
must never be reported as a pass. A gate whose own press could not land is
downgraded to `NOT MEASURED` with the covering element's box, by `Gate-Line`
itself, so a probe that misses cannot manufacture a defect.

**One gate per candidate.** If a gate fails, report it and stop. Do not re-run
to see whether it clears.

## What gates 14, 15 and 16 judge

**14 a YouTube trailer plays inside the installed app.** The embed is a
cross-origin iframe, so the page cannot be asked about its playback. The app's
own instrument answers instead: launched with `NOVA_SELFTEST=trailer`, the
installed exe mounts two known YouTube ids (once on the packaged `file://` page,
once on a loopback http origin), waits for a playing state and writes
`selftest-trailer.txt` into its own profile (`%APPDATA%\Cinema`). The gate runs
that on the installed exe and judges the file:

- `playing=yes` on any pass -> **PASS**.
- the harness never mounted a player (`error=renderer-not-ready`, `error=no-window`,
  `error=script-...`) -> **NOT MEASURED**.
- the video refuses embedding (YouTube error `101`/`150`) -> **NOT MEASURED**:
  that is the video owner's setting, not the app failing.
- the embed never answered at all (`msgs=0` and no state change) -> **NOT MEASURED**.
- the embed answered (messages came back, or states were recorded) and never
  reached playing in its 30 s window -> **FAIL**. That is the only FAIL.

The gate stops any running `Cinema` process first: one profile, one process.

**15 the hover panel at 1920x1080, 1280x960 and 1000x600.** Rest the pointer on a
home poster, wait past the fade, then record: the poster's box, the panel's box,
which of the poster's edges the panel shares (its leading edge, or its trailing
edge when the window would clip it), how many pixels the panel's bottom sits past
the poster's, and whether the panel is inside the page. Then the press: the
panel's More info button, checked against the title the panel itself says it is
showing. PASS needs the sheet to open on that same title. A press that cannot
land reads NOT MEASURED with the covering element's box.

**16 the aspect pill at the same three sizes.** Play from the sheet so the
player bar is up, then size the page and read the bar: the pill's label, whether
a ratio mark exists beside it and sits inside the pill, the pill's height against
the round controls beside it (within 2 px), and whether the pill stays inside the
page. No pill in the bar reads NOT MEASURED with what the bar does hold.

## The signed-out share check

The uploader's own browser is not evidence that a link is public. Use a second
browser profile with no Gofile session: a profile whose sidebar offers only
"Add account" gets its own auto-created guest identity on first visit, which is
exactly what a stranger sees. Open `/d/<code>` there and require all of: the
page lists one item, the file name, the word `public`, and a Download button.
Keep the screenshot, and report the site outcome for the lease.

Upload shape: one file per page, no `folderId`, then check the host's own md5 of
what it received against the local md5, and the byte size against the gate run.

## Open probe gaps, written down at the 1.2.6 gate

The 1.2.6 gate (run 47651803491, tag `v1.2.6-gate-65c51bd`) refused on two FAILs
and left four NOT MEASURED lines. What each of them means for the next run:

1. **Gate 2 (series) and gate 4 FAIL on "Trailer unavailable".** Both were
   written against the old behaviour, where a Trailer press played the film's own
   opening seconds. That stand-in is gone: when the embed is refused the sheet now
   says the trailer cannot play in the app. Read the sheet's own controls at that
   moment before calling it an app defect. If the modal carries a browser control
   and the probe never pressed it, this is a probe fix; if there is no browser
   control, it is a real defect.
2. **Gate 15 needs to scroll the poster into view.** At 1280x960 and 1000x600 the
   recorded poster rect was from a scrolled page, so the pointer landed outside
   the viewport and no panel opened. The 1920x1080 measurement is valid.
3. **Gate 16 needs the sheet to open at 1000x600.** At that size the sheet for
   Inception did not open, so the player bar was never reached. 1920 and 1280 both
   measured and held.
4. **Gate 14 is capped by the ids, not the app.** Both default self-test ids
   (`aqz-KE-bpKQ`, `M7lc1UVf-VE`) answer YouTube error 150 - the owner does not
   allow embedding. The embed answered (7 and 9 messages, player state 3), so the
   app's handshake works. Point `NOVA_SELFTEST_VIDEO` at ids that allow embedding
   if this question must be answered on real hardware.

The tag is not the problem: `v1.2.6-gate-65c51bd` still points at 65c51bd and may
be re-dispatched once the criteria are right. Do not move it, and do not move the
plain `v1.2.6` tag, which was never created because the attach step never ran.

## Probe fixes for the next candidate, written at 15:20 on the 1.2.6 day

The 1.2.6 gate's four NOT MEASURED lines and two FAILs were read against the
probe, and three of them were the probe. What changed, and what it now measures:

**Gate 15 scrolls the poster into view before it hovers.** `Panel-AtSize` read
`rects.card0` (which only reports a card already inside the viewport) and fell
back to `rects.poster0` (which does not), so at 1280x960 it pressed a poster
recorded at y=1717 in a 960 px page: the page had been left scrolled by the
Trending gate, the pointer landed outside the viewport and no panel opened. It
now calls `Sel-Point '#view-home .poster'`, which scrolls the element into the
viewport and returns the centre it scrolled to, and takes the poster's box from
that same call. The 1920x1080 measurement is unchanged by this.

**Gate 16 opens the sheet at the size it judges.** `Pill-AtSize` now sets the
page size first and calls `Open-Detail -NoPin`, so 1000x600 is a sheet opened at
1000x600 and not a 1280x960 sheet resized afterwards. The 1.2.6 run never got
that far: at 1000x600 the `insert` action went unanswered while the page was
still reflowing from the resize, the search box kept the previous query, and the
gate reported "no card to click anywhere". `Open-Detail` now types again once,
says so, checks the box, and falls back to scrolling the first home poster into
view instead of pressing a rect read off a scrolled page. The sheet's own play
control is scrolled into view before its box is hit-tested.

**Gates 2 and 4 wait for the sheet's browser control instead of sampling once.**
The control is not on screen at +1s: the app builds it once the embed attempt has
settled, which on 1.2.6 was between +7s and +12s. The probe now polls the trailer
state for up to 20 s for a control whose text mentions a browser, records how long
it waited, and presses it. The criterion is unchanged.

**The renderer hook records the app's real route to the shell.** `measure-driver`
hooked `window.API.open`, which the app does not have; the app's route is
`API.openExternal` (api.js) landing on `open:external` -> `shell.openExternal`.
Both names and `nova.open` are wrapped now, so "the renderer asked for nothing"
cannot be a hook that was watching the wrong name.

**Gate 14 is unchanged.** Both default self-test ids still answer YouTube error
150, so the gate reads NOT MEASURED with that evidence; it needs
`NOVA_SELFTEST_VIDEO` pointed at ids that allow embedding.

**Gate 10 is still open and not touched here.** It reads NOT MEASURED at both
sizes with "no card caption on the home screen", which is a caption the driver
never found rather than a clamp that failed. It was not changed in this pass.

**Gates 2 and 4 judge the browser offer by the URL it hands, not by the button.**
The sheet's honest second state is "this trailer cannot play here, here is the
one route that works", so a PASS now needs both halves: the caption or the stage
text says the trailer cannot play in the app, and a press on the offer hands the
shell a youtube watch URL. A control that is present and hands nothing stays a
FAIL, which is exactly what 1.2.6 shipped: the modal's button called `API.open`,
which does not exist, and the throw was swallowed by its own catch. Gate 4
reuses the same verdict, so the second title is judged the same way.
