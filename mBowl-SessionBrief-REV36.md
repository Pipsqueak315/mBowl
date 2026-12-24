# mBowl -- Session Brief REV36
**Full spec:** mBowl-SPEC.md. **Audit + item list:** `docs/V2.1-AUDIT.md`. **Rollback:** `docs/ROLLBACK.md`.
**Older history, hard rules, architecture notes, Mac rebuild steps:** `mBowl-SessionBrief-REV35.md` (still valid; this brief only replaces its START HERE).
**Last updated:** December 24, 2026 (Thu)

---

## START HERE (Dec 24, 2026)

**One-line status:** v2.1 Batches 2, 3 and 4a **SHIPPED Dec 24 ~13:20** (Marcus: "yep ship it"). `master` @ `7527245`, OTA run 51668470822 -> **update group `a2b613df-1484-40d0-88d5-f25dcabf369a`**, runtime 2.0.0. No storage key or data-shape change. **Rollback target:** `65139eb1-2d20-4295-95a2-f5b5657c67d3` (Batch 1), safe (`docs/ROLLBACK.md`).

**STILL TO DO: the rest of Batch 4 (4b) and Batch 5. Scheduled for AFTER THE NEXT LEAGUE SESSION (Marcus, Dec 24).** Nothing new gets built or shipped before then, so any problem on league night is easy to trace to this update. The list is under "Still to do" below.

**Backup gate (export 2026-12-24 21:09Z):** 50 sessions / 155 games / avg 176.0 / high 253 / 98 framed games / 860 pinned frames / 10 balls / goals 190 + 630. = the Nov 24 baseline (46 / 143) + the 4 league nights 11/28-12/19. No duplicate ids; all 98 framed games re-score to their saved score. Winners 26: 13 nights, 182.5.

**Next, in order:**
1. **Marcus:** open mBowl, swipe it closed, reopen (downloads on one launch, applies on the next).
2. **Marcus, before the next league night:** the device checks below, plus the 13 Batch 1 checks in REV35 if not done. Anything off -> roll back, then fix on a branch.
3. **Marcus: bowl the next league session on this version**, then Export Backup and attach it. `backup-check` should show 50 sessions / 155 games plus the new night.
4. **Claude, after that session:** Batch 4b, then Batch 5 ("Still to do" below), each on its own branch with review and "ship it".

**`CELL_BANDS` (Dec 24, 10-frame rule; `npm run bands -- <file>`):**

| Stat | Orange from | Green from | Was (orange / green) |
|---|---|---|---|
| First Ball | 8.6 | 8.9 | same |
| Strike % | 39 | 46 | 39 / 48 |
| Doubles % | 36 | 38 | 36 / 42 |
| Clean % | 8 | 15 | 7 / 20 |
| Spare % | 61 | 65 | 60 / 67 |
| Opens/G (lower better) | <= 2.3 | <= 1.9 | 2.2 / 1.6 |
| Bounce-Back % | 76 | 82 | 75 / 80 |

Green = his own 27 framed games scoring 180-200; orange = his all-time level (98 framed games).

## What was built (Dec 21)

**Batch 2 -- plumbing (Level 2; no storage key or data-shape change)**
| ID | What |
|---|---|
| P13 | Backup file is compact JSON; one write at a time (`src/coalesce.ts`). Submit / edit / delete write at once (`writeBackup`), Settings / Reference / launch use `scheduleBackup` (~1 s, bursts share one write, flushed when the app leaves the foreground). Old-file ids are remembered while its time + size match |
| P14 | Kept copies carry their session count in the name (`mBowl-kept-<stamp>-n46.json`); older names still work |
| P15 | Parse cache in `src/storage.ts`: unchanged text returns the SAME object. **Never mutate a value from `readX()`** (frozen in dev) |
| P16 | Only the on-screen Stats copy reloads, and only the key that changed |
| P17 | Reference saves only real changes, and on leaving the app |
| P18 / P19 | Last-backup time from the file date; sessions serialized once |
| P20 | Note typing in Log Frames waits 300 ms (flushed on Done / background / unmount, dropped on Discard); throws still save at once; that key's reads and writes run in order |

**Batch 3 -- stats + scoring truth (read-time only)**
- P40 `src/scoring.ts`, P41 `src/stats.ts`: moved unchanged, now under real checks. `phase24-verify.mjs` runs the real code, no copy.
- P42 / D2 `src/frames.ts`: one frame rule -- all 10 frames, the 10th is one frame, fill balls don't count. Used by Stats, History + share card, CSV, Tilt cost. Old vs new compared on 3,000 random sessions: identical apart from this rule.
- P21 charts: no per-point gridlines, dots only up to 30 points, about 5 date labels. P24 filters reset in one step. P25 leaves list adds 20 at a time.

**Batch 4a -- native finish**
- D4 capsules (Resume, Done, Confirm / Strike / Spare, Settings Save, drill buttons); P29 same expand animation in Log, Log Frames, Edit, Settings; P31 max text width in Reference; P32 one open swipe row, closes on scroll; P35 black root; P36 text-size limits in scorecard / keypad / pins; P37 pin labels for VoiceOver.
- **Bug fixed:** Pocket Diagnostics -> My Data stayed a session behind (since Batch 1).

**Checks:** new `plumbing` (46, real storage + backup code on an in-memory phone in `scripts/checks/stubs/`), `scoring` (29), `stats` (22).

**Review:** PASS WITH WARNINGS. Fixed: default house after a backfilled session; launch backup vs an immediate restore. Second narrow pass (Dec 24): PASS WITH WARNINGS, docs only.

## Device checks (~10 min)
1. Settings -> Export Backup works; session count right; "backed up today" shows.
2. Log Frames: 3 frames, type a frame note, swipe the app closed at once -> reopen -> Resume -> frames AND note are back.
3. Log Frames: type a note, tap Done -> the note is saved. Another game: change something, ✕ -> Discard -> open it again: empty.
4. Submit a practice session -> History, Stats and Reference -> Diagnostics -> My Data all include it. Delete it -> gone from all three.
5. Settings with Stats behind it: change Target Average -> Stats follows. Open screen: edit in History -> Stats beside it follows.
6. Reference: edit a field, go straight to the home screen without tapping Done, reopen: the edit stayed.
7. Restore from File with the fresh export -> data shows without a relaunch.
8. Stats All-Time: chart dates don't overlap; Show more adds leaves; Strike / Spare / Opens moved slightly (10th frame).
9. History: swipe one row, then another -> the first closes; scrolling closes it.
10. Look: capsule buttons on cover + open screen; Reference not stretched on the open screen.

## Still to do -- after the next league session (Marcus, Dec 24)

**Batch 4b -- rest of native finish** (needs Marcus's eyes on the Duo)
| Item | What |
|---|---|
| P28 | Sheets follow the finger on drag-down (Edit keeps its discard guard) |
| P30 | Reference sub-tabs keep scroll and open cards |
| P31 (rest) | Bigger Reference body text, multiline cue titles |
| P32 (rest) | History share card built only when sharing; spinner timing |
| P33 | Native confirms and long-press menus |
| P34 | Compact date picker |
| P35 (rest) | Hold the splash until Log is ready |
| P37 (rest) | Reduce Motion, SeasonMenu label |
| P38 | Color / size tokens, sliding segmented control |

**Batch 5 -- cleanup**
| Item | What | Needs |
|---|---|---|
| P43 | One session-form builder for Log + Edit | Level 2: fresh backup first |
| P44 | Split the biggest files | -- |
| P45 | Dead code, unused JS packages | npm (Claude Code on the PC) |
| P46 | Small type / date helpers | -- |
| D3 | Drop expo-image, expo-screen-orientation, expo-web-browser (keep @expo/ui) | next Mac rebuild |

**Left over from Batch 3 -- parked, not scheduled**
| Item | Why |
|---|---|
| P22 compiler bail-outs | Touches the draft / kill-safety code in Log + Log Frames for no speed you'd feel at this size |
| P23 deferred filter | Would flash All-Time on load; revisit around 500 sessions |
| P21 thinning, P26, P27 (rest) | Not noticeable today |

## Session Notes
| Session | Phase | Completed | Notes |
|---|---|---|---|
| 53 | v2.1 Batches 2, 3, 4a (Claude.ai project cloud session) | Dec 21 | Built on stacked branches `v2.1-batch2` / `3` / `4`; CI green; review PASS WITH WARNINGS, fixed. Not shipped: waiting on cert refresh, export, bands, "ship it". REV36. |
| 54 | v2.1 backup gate + bands + ship (same chat) | Dec 24 | Export verified (50 / 155 / 176.0), bands re-tuned (`abfe554`), narrow review. Marcus: "yep ship it" -> `master` @ `7527245`, OTA run 51668470822, update group a2b613df. Batch 4b + Batch 5 scheduled for after the next league session. |
