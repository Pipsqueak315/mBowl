# mBowl -- Session Brief REV36
**Full spec:** mBowl-SPEC.md. **Audit + item list:** `docs/V2.1-AUDIT.md`. **Rollback:** `docs/ROLLBACK.md`.
**Older history, hard rules, architecture notes, Mac rebuild steps:** `mBowl-SessionBrief-REV35.md` (still valid; this brief only replaces its START HERE).
**Last updated:** December 24, 2026 (Thu)

---

## START HERE (Dec 24, 2026)

**One-line status:** v2.1 Batches 2, 3 and part of 4 are **BUILT and READY on branch `v2.1-batch4`** (it contains 2 + 3 + 4a). CI green, two independent reviews PASS WITH WARNINGS (no blockers), backup gate done, color bands re-tuned. **NOT merged, NOT shipped: waiting on Marcus's "ship it".** `master` = `6e6c21c` (app code `f9c54dd`, Batch 1), live group `65139eb1-2d20-4295-95a2-f5b5657c67d3` = the **rollback target**.

**Backup gate (export 2026-12-24 21:09Z):** 50 sessions / 155 games / avg 176.0 / high 253 / 98 framed games / 860 pinned frames / 10 balls / goals 190 + 630. = the Nov 24 baseline (46 / 143) + the 4 league nights 11/28-12/19. No duplicate ids; all 98 framed games re-score to their saved score. Winners 26: 13 nights, 182.5.

**Next, in order:**
1. **Marcus: "ship it"** -> Claude fast-forwards `master` to `v2.1-batch4`, confirms it moved, dispatches `ota.yml`, adds the group to ROLLBACK.md.
2. **Marcus:** open mBowl, swipe closed, reopen. Device checks below, plus the 13 Batch 1 checks in REV35 if not done. Then an Export -> `backup-check` should still say 50 / 155 (plus anything new).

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

## Still open (v2.1) -- each needs the phone, or isn't worth the risk yet
| Item | Why left |
|---|---|
| P22 compiler bail-outs | Touches the draft / kill-safety code in Log + Log Frames for no speed you'd feel at this size |
| P23 deferred filter | Would flash All-Time on load; revisit around 500 sessions |
| P26, P27 (rest) | Not noticeable today |
| P21 thinning long charts | Game by game still plots every game |
| P28 drag-to-dismiss sheets, P30 sub-tab scroll, P32 share card, P33 native menus, P34 compact date picker, P35 splash hold | Need eyes on the Duo |
| P38, P43, P44 | Do as files are touched |
| P45, P46, D3 | Dead code + unused packages; needs npm (Claude Code on the PC) and the next Mac rebuild |

## Session Notes
| Session | Phase | Completed | Notes |
|---|---|---|---|
| 53 | v2.1 Batches 2, 3, 4a (Claude.ai project cloud session) | Dec 21 | Built on stacked branches `v2.1-batch2` / `3` / `4`; CI green; review PASS WITH WARNINGS, fixed. Not shipped: waiting on cert refresh, export, bands, "ship it". REV36. |
| 54 | v2.1 backup gate + bands (same chat) | Dec 24 | Export verified (50 / 155 / 176.0), bands re-tuned (`abfe554`), narrow review. Not shipped: waiting on "ship it". |
