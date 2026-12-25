# mBowl -- putting a previous OTA back (Phase 26A.7, Nov 15)

**When:** an over-the-air update misbehaves on the Duo and you want the last good version back *now*, before a fix is ready.

**How (Claude in a cloud session, or Marcus in the GitHub app/site):**
1. Pick the update group to go back to -- the newest one that ran fine on the phone (table below, or the `Update group ID` line in that OTA run's log).
2. Actions -> **Rollback** -> Run workflow (branch `master`) -> paste the **full** group ID -> Run.
   Cloud session: `env -u GH_TOKEN gh api -X POST repos/Pipsqueak315/mBowl/actions/workflows/rollback.yml/dispatches -f ref=master -f 'inputs[group]=<full-id>'`
3. On the Duo: swipe mBowl closed and reopen once or twice (it downloads on launch, applies on the next).
4. Then fix forward on a branch as usual. The next normal OTA from `master` replaces the rollback.

**What it does:** `eas update:republish --group <id>` on the production branch -- the old bundle becomes the newest update. Nothing is built or checked, so only republish a group that already ran fine on the phone. **Data:** a rollback changes code, not saved data -- but code from before a data-shape change could misread newer data. Part A/B (Nov 15) add no data-shape change (one new transient key, `mbowl_frames_in_progress`, which older code simply ignores), so rolling back across them is safe.

**Dry run: done Dec 24, 2026** (run 51732000667). It republished the live group `a2b613df` as `0d1e3587-794b-42e6-b58e-1e0ed88776d0`; the app opened with all 50 sessions. Repeat it (never on league day) after changing `rollback.yml` or the pinned eas-cli version: republish the group that is live -> no visible change.

**Right target today:** to go back past the Dec 24 update, use **`65139eb1-2d20-4295-95a2-f5b5657c67d3`**. Not `e7cd0dff` or older: their Submit and edit sheet drop miss tags, line / speed / switch, house and lanes from any session they save.

**Fallback (still valid):** revert the bad commit on `master` + a normal OTA (`ota.yml`).

## Known update groups (runtime 2.0.0, production)

| Group ID | App code | What | Ran fine on the Duo? |
|---|---|---|---|
| `ee0882ee-f884-41a4-b8d7-c6c69d0f69a5` | `20bfa97` | Pre-league batch (M2, S17-S20), Nov 11 | Yes -- league Week 10 + 11/7 makeup, Nov 14-15 |
| `766e68a8-fbdc-4a50-955f-18e294806e60` | `a8b3dca` | After-league batch A-D (data safety, mid-game save, Reference trim), Nov 18 (OTA run 44336666836) | Yes -- Marcus, Nov 20: "all on my phone, I think we're good" |
| `e7cd0dff-5bfa-455a-bd90-943e5c3a0d61` | `02db869` | Phase 29: Path to goal + Spare leak on Stats, Nov 21 (OTA run 44958332762). Rollback-safe: older code ignores the new optional `Season.weeks` | Yes -- Marcus, Nov 22: "everything checks out" |
| `814db029-5007-4f67-9069-1934733e5df7` | `492209a` | Phase 30A: 190 recipe, Leave -> fix, Tilt cost on Stats, Nov 23 (OTA run 45277551319). Read-only; rollback-safe | Superseded the next day |
| `7ac39a2a-3932-4e0e-a3f1-3ea2b7dcc0f9` | `d9121f3` | Phase 30B: Reference restyle + right-handed content + one-time REFERENCE upgrade, Nov 24 (OTA run 45445539433). **Data:** the upgrade rewrites REFERENCE once (stamp `referenceVersion: 2`); rolling back to 814db029 is safe -- older code ignores the stamp and shows the upgraded text as-is (it won't revert it) | Superseded the same day |
| `f6e4a8ef-8d6d-41cd-ac3a-0fd2f86c00ae` | `684e8eb` | Phase 31A: v2 close-out (Settings restyle, goal save, split colors, Log Frames N16/N19/N24, History N21/N27/N1, frames param N23), Nov 24 (OTA run 45454847061). Level 1, no data change; rollback-safe to 7ac39a2a | Superseded the same day |
| `1c64459a-d8f2-4e10-8191-e628b8d4931f` | `72936ba` | Phase 31B: miss tags, line / speed / ball switch, house + lanes, spare drill, ball care, data health, CSV, 5 Stats cards, Nov 24 (OTA run 45457301222). **Data:** new optional fields; rolling back to f6e4a8ef is safe to read, but that version's Submit / edit sheet drop the new fields on any session it saves -- restore the 18:09Z export if needed | Superseded the same day |
| `65139eb1-2d20-4295-95a2-f5b5657c67d3` | `f9c54dd` | **v2.1 Batch 1 (Feel):** first-tap fix (keyboardShouldPersistTaps + score-override hold), haptics map, 44pt controls, Discard confirm, steady Log Frames card, Reference keeps its place, copy, History season / empty state, Nov 24 (OTA run 45552986586). Level 1, no data change; rollback-safe to 1c64459a | **Yes** -- live for the four league nights 11/28-12/19 |
| `a2b613df-1484-40d0-88d5-f25dcabf369a` | `7527245` | **v2.1 Batches 2, 3, 4a:** backup + storage plumbing, 10-frame stats rule + re-tuned colors, capsules / animations / swipe rows, My Data fix, Dec 24 (OTA run 51668470822). No storage key or data-shape change; rollback-safe to 65139eb1 (older code reads the compact backup file and the new kept-copy names). Backup before: 50 sessions / 155 games | Opens fine, all 50 sessions (Dec 24); league night still to come |
| `0d1e3587-794b-42e6-b58e-1e0ed88776d0` | `7527245` | **Rollback dry run:** the same code as `a2b613df`, republished, Dec 24 (Rollback run 51732000667) | Same as above |

Add a row after every OTA (the `Update group ID` from the run log). Settings -> bottom of the page shows the start of the **update** ID, a different number from the group ID: note both.
