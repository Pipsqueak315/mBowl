# mBowl — Claude Code Instructions

**Full spec:** `mBowl-SPEC.md` in this project folder. Read it before writing any code.
**Session state:** `mBowl-SessionBrief-REV36.md` — check this for current phase and notes (START HERE + NEXT).
**v2.1 (Nov 24):** everything after the Nov 24 polish + performance audit is **v2.1** -- `docs/V2.1-AUDIT.md` (46 P items in 5 batches, D1-D5 decided). **Batch 1 (Feel) shipped Nov 24 night** (`f9c54dd`, update group 65139eb1) -- device checks pending (REV35). **Batches 2, 3, 4a shipped Dec 24** (`7527245`, update group a2b613df). **STILL TO DO: the rest of Batch 4 (4b) + Batch 5, after the next league session (Marcus, Dec 24) -- don't start them before.** List: REV36 "Still to do".
**Audit fix lists (closed):** `docs/PHASE28-AUDIT.md` (Nov 11 — M / S / N IDs; pre-league batch M2, S17–S20 shipped `20bfa97`) + `docs/AUDIT-FABLE-NOV14.md` (Nov 14 independent re-audit — F IDs; new MUST F1 backup overwrite). **After-league batch (Nov 17):** Parts A–D built on branch `after-league` (CI green, 3 reviewer passes), **shipped Nov 18** (update group 766e68a8, confirmed good on the Duo Nov 20). Both audits are **closed** (Nov 24): Part E + the leftover NICE items shipped in Phase 31A.
**Duo roadmap + design spec:** `docs/mBowl-DuoPlan.md` (v1.8) — Phases 25–28, **all complete** (Nov 24). Read the brief's START HERE section first.
**Phase 28 (v2 redesign):** `docs/mBowl-Phase28-BuildSpec.md` — WP1–WP7 all built and shipped Nov 10 night; v2 tokens + layout/page/live-game helpers in `src/v2/`, shared controls in `components/v2/`, tab pages in `components/pages/`.
**Phase 31A (Nov 24):** v2 close-out shipped (`684e8eb`, update group f6e4a8ef). **Phase 31B (Nov 24):** Tier 2 shipped (`72936ba`, update group 1c64459a) -- new optional fields (frame `missTag`; game `speed`/`feet`/`target`/`switchFrame`/`switchBall`; session `house`/`condition`/`drill`; ball `resurfacedOn`/`oilExtractedOn`), helpers in `src/extras.ts`, UI in `components/GameExtrasFields.tsx` -- REV35 START HERE. **Phase 30B (Nov 24):** Reference restyle + right-handed content v2 (`src/referenceContent.ts`) + one-time REFERENCE upgrade (`src/referenceUpgrade.ts`, stamp `referenceVersion`), update group 7ac39a2a. **Marcus is right-handed** -- Reference directions depend on it. **Phase 29 (Nov 21) + 30A (Nov 23):** Path to goal + Spare leak (`02db869`, e7cd0dff), then 190 recipe + Leave -> fix + Tilt cost (`492209a`, update group 814db029) on Stats -- REV35 START HERE. **v2.1 Phase 1 (built Dec 24, branch `v2.1-phase1`):** everything you see and touch from the Dec 24 audit + the rest of Batch 4 / 5; Level 1, no saved-data path changed. **Phase 2** (built Dec 24, branch `v2.1-phase2`: backup, launch recovery, drafts) is stacked on it. Neither ships before Marcus says so. **Status (Dec 24):** `master` = **2.0.0 / SDK 58** @ `7527245` (v2.1 Batches 1-4a), live as update group a2b613df (previous: 65139eb1 = Batch 1); every change since the v2 binary has shipped over the air (`ota.yml`, manual dispatch from `master`; history + rollback targets in `docs/ROLLBACK.md`). OTAs reach only 2.0.0 builds (runtime policy `appVersion`); the old phone stays on 1.0.0 as the fallback. Data baseline (export 2026-12-24 21:09Z): 50 sessions / 155 games. **Next:** REV36 → START HERE. Run `npm run check` (CI runs it on every push) before calling anything done.

---

## What This Is

A personal iPhone bowling tracker and reference app built in React Native via Expo. 4 tabs: Log, Stats, History, Reference. iOS-native feel, Apple dark mode only, AsyncStorage for persistence.

---

## Current Phase

**Check mBowl-SessionBrief-REV36.md for current phase before starting any session.**

At the top of each session Marcus will tell you which phase he's on. Read the Spec for full context on that phase before writing any code.

---

## Tech Stack

- **React Native via Expo** (SDK 58 / RN 0.88 / Expo Router 58)
- **AsyncStorage** (`@react-native-async-storage/async-storage`) — only storage solution
- **Expo Router** — file-based routing (NOT bare React Navigation). Since SDK 56, never import `@react-navigation/*`: use `expo-router/react-navigation` (hooks, theme) and `expo-router/js-tabs`.
- **expo-haptics** — haptic feedback
- **expo-blur** — modal overlays
- **expo-symbols** — SF Symbols icons
- **react-native-reanimated** (4.7) — animations
- **react-native-gesture-handler** (3.x) — swipe gestures via `ReanimatedSwipeable` (the legacy `Swipeable` is gone)
- **Phase 27 native add-ons** — `expo-screen-orientation` (unused since Nov 11 — the app rotates; iOS Rotation Lock is the switch), `expo-keep-awake` (Log Frames), `expo-document-picker` + `@expo/ui` (in the binary for later OTA features)
- **react-native-chart-kit** — Stats tab line charts
- **react-native-svg** — required by chart-kit + PinDeck visuals
- **@react-native-community/datetimepicker** — native iOS date pickers
- **SF Pro** — system font, no import needed on iOS

---

## Critical Architecture Notes

This is an **Expo Router** project — NOT bare React Navigation.

- File-based routing. Tabs live in `app/(tabs)/`. Screens are files, not components registered manually.
- `app/_layout.tsx` is the root layout. Seed logic and dark theme forced here.
- `app/(tabs)/_layout.tsx` controls the tab bar: `NativeTabs` from `expo-router/native-tabs` (Phase 27.4) + the Live game bottom accessory (Phase 28 WP7). NativeTabs draw no header, so each tab is a folder with its own Stack (`components/TabStack.tsx`) — pages set header buttons with `navigation.setOptions` as before (skipped when `embedded`).
- **Phase 28 WP6:** `app/(tabs)/{log,stats,history}/index.tsx` are thin route wrappers. The real pages live in `components/pages/` (`LogPage`, `StatsPage`, `HistoryPage`); `components/v2/SplitPages.tsx` shows one page (cover screen) or a pair (open screen) and keeps both mounted so fold/unfold never resets state. Pages size themselves with `usePageWidth()` / `useSideInsets()` (`src/v2/page.tsx`), never the raw window. Every page pads by the side safe-area insets (the Duo's tab rail + clock column).
- **Live game (WP7):** the button only requests (`src/v2/liveGame.ts`); `LogPage` opens Log Frames itself. Never push `/log-frames` for a draft game from anywhere else — the Log page consumes `KEYS.FRAME_RESULT` on focus.
- **Controls feel native (Marcus):** every tappable control ≥ 44pt and never inside a horizontal ScrollView (Nov 10: 28pt pills in nested scroll views were hard to tap). Use `components/v2/SegmentedControl` / `SeasonMenu` / `FilterHeader`. Header buttons: `components/v2/HeaderIconButton` (no margins — iOS 26 draws the glass pill).
- **Duo rail:** only SQUARE backgrounds run under the rail (History's plain list rows, Reference's sub-tab band); rounded cards (the Log form) stay symmetric inside the safe areas; text and controls never sit under it. History is a plain iOS list like Stats (no cards). Swipe rows use `components/v2/SwipeRow`; all motion uses `motion` in `src/v2/theme.ts` / `animateNextLayout()` in `src/v2/motion.ts`. Hidden second pages of a folded pair skip their focus reloads (`usePageVisible()`). On the rail, the Live game button is `components/v2/LiveGameRailButton` (above the tab capsule); with a bottom tab bar it's the native `NativeTabs.BottomAccessory`.
- `app/index.tsx` exists as a redirect to `/(tabs)/log` — required for Expo Go. **There is no `unstable_settings.anchor` in `app/_layout.tsx` — don't add one** (M2, Nov 11: in expo-router 58 the anchor seeds `[(tabs), index]`, and the Redirect then mints a SECOND `(tabs)` on every cold launch; the hidden copy answered Live game taps).
- **ScalePressable (S17):** the animated `Pressable` IS the box and wraps its children. Never put a Pressable beside a button's label (a tap on the Text never reaches a sibling).
- **Modals (S20):** every RN `Modal` needs `supportedOrientations={['portrait', 'landscape']}` (the app rotates; RN's default is portrait-only and snaps the app back).
- **Log form date (S19, S10):** the rules are in `src/dates.ts` (`formDateIsStale`, `shouldAskAboutDate`). The same rule (`formDateStep`) runs on focus AND in `openLogFrames`, because the Live game button beats the focus check. An EMPTY form moves to today quietly (not before 5 am, so a night past midnight keeps its date). A form or draft with only prep in it (an opponent) ASKS "Use today's date?"; keeping it pins it. A picked date, or a form with anything bowled, never moves. Submit has an in-flight guard (`submittingRef`, S18).
- React Navigation is included via Expo Router — do NOT reinstall it separately.
- **SDK 58 vendored-API rule (Nov 11):** Expo Router 58 vendors React Navigation and changed some APIs. Check the vendored source (`expo/expo` branch `sdk-58`, `packages/expo-router/src/react-navigation/...`), not React Navigation's docs. `usePreventRemove`: continue a blocked exit with the callback's `repeat()` (or the returned `disablePrevention()` then navigate) — **never** `navigation.dispatch(data.action)` (loops forever; the Nov 11 game-over hang).
- **Every exit/guard path gets one on-device run before it counts as done.**
- **Keyboard (v2.1 P1/P8, Nov 24):** a ScrollView with inputs sets `keyboardShouldPersistTaps="handled"` + `automaticallyAdjustKeyboardInsets` + `keyboardDismissMode="interactive"`. Don't use KeyboardAvoidingView with a hard-coded offset. A tap that opens a sheet / picker / screen or submits calls `Keyboard.dismiss()`. If closing the keyboard can raise a question (the score-override alerts), hold that tap first (`holdForScoreOverride()` in LogPage / EditSessionModal). A tap that unmounts a focused field saves it first (its onBlur may never run). Number pads keep `returnKeyType="done"`: RN draws the Done toolbar from it. Don't add an InputAccessoryView, which replaces that toolbar and only binds one field on Fabric. Name fields: `autoCorrect={false}`. `npm run check` fails a ScrollView with only some of the three props.
- **Labelled text fields:** `components/v2/EditableField` -- the label and the text are one tap target; `row` = label left, value right, 48pt (Log, Edit, Settings, Your numbers).
- **Dates (v2.1 P34 / P46):** all date text and week numbers come from `src/dates.ts` (local days). Date rows use `components/v2/DateRow` (native compact picker) and only its `onValueChange`: `onChange` also fires when the calendar is closed without choosing. Ball care keeps the spinner.
- **Sheets (v2.1 P28):** they follow the finger. Edit: `allowSwipeDismissal={!dirty}`. Settings: always through `components/v2/SettingsSheet` (new `key` per open, saves open fields on every way out, locked while a season is half edited).
- **Confirms (v2.1 P33):** deleting something = `confirmDestructive()` (`src/confirm.ts`, native action sheet, gives the haptic). Leave guards, Restore and anything whose text must be read stay alerts.
- **Score and frames belong together (S12, A4-3, A5-9):** a framed game never saves with a blank score (`framedScore()` fills it); re-saving the same throws keeps an overridden score (`sameThrows()`); every frame stat uses `hasFramedScore()`.
- **Native code (S5):** `npm run check` compares native package versions with `scripts/native-baseline.json`. Never `npm install` / `update` a native package for an OTA; a new direct dependency also fails until it is reviewed. Every Mac build bumps `expo.version`, then `npm run native-baseline`.

### Windows Machine Constraints

- **Never use python heredoc or bash heredoc.** They don't work on this machine.
- File writes use Node: write JS to a file with `Set-Content`, then run `node path/to/script.js`.
- PowerShell does not support `&&` — run commands one at a time.
- `python3` is NOT in PATH.

---

## How We Work

- Marcus tells you the phase at the top of each chat
- You read the Spec for that phase's full requirements
- **Audit before building:** At the start of each phase, read the relevant files and report what exists before writing code
- You write complete, working code — no placeholders, no TODOs
- You explain what each step does before running it
- You flag problems before they happen
- On error: Marcus pastes full output, you diagnose, provide full corrected command

---

## Non-Negotiable Rules

- **Platform:** Expo / React Native only. Never suggest PWA or web alternatives.
- **Storage:** AsyncStorage only. Never suggest SQLite, MMKV, or anything else.
- **Font:** SF Pro system font. No Google Fonts, no custom font imports.
- **Scope:** 4 tabs, bowling only. No scope creep.
- **Dark mode only.** No light mode in v1.

---

## Storage Keys

All keys live in the exported `KEYS` object in `src/storage.ts`. **Never write a raw key string at a call site — always `KEYS.X`.**

| `KEYS` name | Key | Contents |
|---|---|---|
| `SESSIONS` | `mbowl_sessions_v1` | Full sessions array |
| `SESSIONS_BACKUP` | `mbowl_sessions_backup_v1` | Shadow copy — written on every `writeSessions` |
| `BALLS` | `mbowl_balls_v1` | Ball roster |
| `BALLS_BACKUP` | `mbowl_balls_backup_v1` | Shadow copy — written on every `writeBalls` |
| `REFERENCE` | `mbowl_reference_v1` | Reference tab editable content |
| `SETTINGS` | `mbowl_settings_v1` | Season dates + preferences + goals |
| `DRAFT` | `mbowl_draft_v1` | In-progress Log tab draft (includes frame + pin data) |
| `SEEDED_FLAG` | `mbowl_seeded_v1` | `'true'` once seeding has been decided — seeds run at most once, ever |
| `FRAME_RESULT` | `mbowl_frame_result` | Transient log-frames → caller hand-off (see below) |
| `FRAMES_IN_PROGRESS` | `mbowl_frames_in_progress` | Transient: the Log tab's game open in Log Frames, saved on every change (S24, Nov 15) |

Write strategy: full replace on every save, delete, or edit.

`REFERENCE` and `SETTINGS` have **no shadow key** — a bad write to either is permanent. This is why `restoreBackup` shape-checks every value before writing anything, and (N7) writes the shadow keys alongside the primaries — `app/_layout.tsx` recovers from the shadows on launch.

**Reading (Phase 20):** `readSessions()` returns a plain array and is for **display-only** callers. Anything that **writes** based on what it read must use `readSessionsResult()` / `readBallsResult()`, which return `{ status, value }` where status is `'missing' | 'ok' | 'invalid' | 'error'`. A bare `[]` cannot distinguish "genuinely empty" from "corrupt" or "read failed" — **never act on `[]` alone.** Only `missing` may be seeded over. See `mBowl-SessionBrief-REV21.md` → Fix Session C.

`FRAME_RESULT` (`mbowl_frame_result`) is the log-frames → caller result hand-off: written on Done, consumed + removed by Log / History on focus. Transient, never backed up. Moved into `KEYS` in Phase 26 (N4). **Since Nov 15 (N17)** it carries `source` ('log' | 'history') and a one-time `token` passed as route params; each caller takes only its own result and removes leftovers.

`FRAMES_IN_PROGRESS` (S24, Nov 15): Log Frames (Log source only) loads it on open for the same game, writes it on every change, clears it on Discard. **Done does not clear it** — LogPage clears it only after writing the result into the draft, so a kill at any moment loses nothing. LogPage reopens that game after Resume (or, with no draft, in a fresh form: any game, dated by the `formDate` / `formWeek` stored with it), and clears it on Submit / Discard draft.

**Writes (Nov 15, Part A):** every writer returns `Promise<boolean>` (sessions/balls: true = the primary landed; a failed primary skips the shadow). Anything that writes must read with the `*Result` variant first — `readSessionsResult` / `readBallsResult` / `readSettingsResult` / `readReferenceResult` — and refuse on 'invalid' / 'error'; never write from inside a `setState` updater. After a failed sessions write call `revertSessionsCache(previous)` (AsyncStorage 2.2.0 iOS caches a value before the file write fails). After a successful write that other pages show, call `notifyDataChanged(source)` (`src/dataEvents.ts`).

**Shared reads (v2.1 P15):** `readX()` / `readXResult()` return the SAME object while the stored text is unchanged. Never mutate it -- copy before sort / push. Compare by identity to see if data changed.

**Backup writes (v2.1 P13):** `writeBackup()` = now (Submit, edit, delete, export); `scheduleBackup()` = soon, bursts share one write (Settings, Reference, launch).

**Backup file:** `writeBackup()` skips if ANY of the four reads is invalid/error, and copies the old file to `Documents/Backups/` before replacing it (`mBowl-kept-*` when a session would be dropped, `mBowl-daily-*` once a day). Every restore saves the current phone data as a kept copy first and aborts if it can't. First launch with sessions 'missing' restores from a backup file on the phone before seeding. Rollback of an OTA: `.github/workflows/rollback.yml` + `docs/ROLLBACK.md`.

**v2.1 Phase 2 (storage rules added):**
- Backup and kept copies are written to a temp file (`mBowl-writing-*.tmp`), then moved over the target. Never write straight over one.
- `Backups/mBowl-edit-*` = the phone right before a History edit, one per session per day (`keepCopyBeforeEdit`).
- Export stops when the refresh failed, and asks before sharing an older file.
- A read that throws stays `'error'` until the key is readable or written again (iOS AsyncStorage 2.2.0 answers "missing" after a failed read).
- Balls, settings or reference `'missing'` on the phone but present in the main backup file: the file keeps them, and `src/launch.ts` puts them back.
- Writes of balls / settings / reference run one at a time per key; a failed one puts the last stored text back.
- `DraftData.submitId`: written before the session is saved. A draft whose id is already in sessions is dropped at launch.

---

## Design System

```
bg:        #000000
surface:   #1C1C1E
card:      #2C2C2E
border:    #38383A
teal:      #00CEC9   <- brand accent
white:     #FFFFFF
dim:       #8E8E93
dimmer:    #48484A
green:     #30D158
orange:    #FF9F0A
yellow:    #FFD60A
bad:       #FF453A
```

- Card border radius: 13px
- Input border radius: 10px
- **Primary (teal) buttons: capsule** (`borderRadius: 999`, v2.1 D4). New ones use the `primaryButton` / `primaryButtonText` tokens in `src/v2/theme.ts`; the older ones set the same values themselves
- Standard card padding: 16px
- Tab content padding: 16px horizontal
- Active tab: teal. Inactive: dimmed.

---

## Score Color Thresholds

- Game vs session average: +5 or better -> green · within 5 -> orange · below -> red
- Series: > 550 -> green · >= 500 -> orange · below -> red
- Overall average: >= 180 -> green · >= 166 -> orange · below -> red
- Seven Stats grid cells: goal-based bands (green = 190-average level) in `CELL_BANDS`, `src/bands.ts` (every score / percentage color is there) — table in REV36. No color below 10 games with frame data.
- Makeable % (aggregate): green >= 80 · orange >= 60 — locked. Split leaves: green >= 40 · orange >= 15 · else grey (never red).

---

## iOS-Native Feel — Non-Negotiable

- Navigation transitions slide horizontally
- Modals sheet up from bottom — never pop from center
- Haptics on: session submit, delete confirm, strike entry, pin tap, filter/toggle tap -- **always through `src/haptics.ts`** (v2.1 P7): `select` pin / segment / frame / ball, `tap` a throw or a button that does a thing, `mark` strike / spare, `success` game over + saves (only after the write landed), `warning` destructive confirms. Never call expo-haptics directly in new code; never fire two for one tap
- Buttons scale down on press (ScalePressable with withSpring)
- Lists use momentum scrolling with rubber-band effect
- Blur effects on modal overlays via expo-blur

---

## File Structure (current)

```
mBowl/
├── app/
│   ├── _layout.tsx          — root layout, seed logic, DarkTheme, StatusBar
│   ├── index.tsx            — redirect to /(tabs)/log
│   ├── log-frames.tsx       — frame entry screen (scorecard + pin deck / keypad; Log Frames | Stats on the open screen)
│   └── (tabs)/
│       ├── _layout.tsx      — NativeTabs: 4 native iOS tabs (Phase 27.4) + Live game accessory (WP7)
│       ├── log/             — each tab = its own stack: _layout.tsx (TabStack header) + index.tsx (route)
│       │   └── index.tsx    — route wrapper: LogPage (open screen: Log | Stats)
│       ├── stats/index.tsx  — route wrapper: StatsPage (open screen: Stats | History)
│       ├── history/index.tsx — route wrapper: HistoryPage (open screen: Stats | History)
│       └── reference/index.tsx — Reference tab (3 sub-tabs since Nov 15; still the page itself)
├── components/
│   ├── pages/
│   │   ├── LogPage.tsx          — Log page (session form + games + submit + draft + Live game answer)
│   │   ├── StatsPage.tsx        — Stats page (metrics + charts + leave stats); `embedded` prop
│   │   └── HistoryPage.tsx      — History page (rows + filter + expand/edit/share/delete); `embedded` prop
│   ├── v2/                      — Phase 28 controls: SegmentedControl, SeasonMenu, FilterHeader, Scorecard, Keypad, SplitPages, SwipeRow, LiveGameButton, LiveGameRailButton, HeaderIconButton, EditableField, DateRow, StrengthDots, SettingsSheet, PageBoundary (v2.1)
│   ├── ScalePressable.tsx       — animated press-scale wrapper
│   ├── SettingsContent.tsx      — Settings modal content (seasons + goals + ball roster + ball care + backup card)
│   ├── GameExtrasFields.tsx     — Phase 31B: per-game Line · speed · switch rows + "Start here" (Log form + edit sheet)
│   ├── EditSessionModal.tsx     — session edit sheet (buildSession shared builder)
│   ├── SignalsTab.tsx           — Reference: Signals sub-tab
│   ├── PocketDiagnosticsTab.tsx — Reference: Pocket Diagnostics sub-tab
│   ├── PinDeck.tsx              — visual pin deck input component
│   ├── FrameGrid.tsx            — shared mini-scorecard (compact | full)
│   ├── TabStack.tsx             — per-tab native stack + header (title, Settings gear via setOptions)
│   └── ui/
│       ├── icon-symbol.ios.tsx  — SF Symbol routing (active, do not delete)
│       └── icon-symbol.tsx      — TS resolution stub; Metro resolves .ios.tsx at runtime
├── src/
│   ├── storage.ts           — AsyncStorage read/write helpers + KEYS + read states
│   ├── seasons.ts           — gapless multi-season model (Phase 24)
│   ├── sessionFilter.ts     — filterSessions, shared by Stats + History (Phase 24)
│   ├── types.ts             — canonical shared types (do not redefine locally)
│   ├── backup.ts            — writeBackup (+ Backups/ copies) / restoreBackup / restoreFromPickedJson / restoreForFirstLaunch / exportBackup
│   ├── dataEvents.ts        — notifyDataChanged / onDataChanged (pages re-read after a write elsewhere or a Restore)
│   ├── goalPath.ts          — Phase 29: Path to goal (needed league avg / series)
│   ├── spareLeak.ts         — Phase 29: pins lost to missed makeable spares
│   ├── recipe.ts            — Phase 30A: "Your 180-200 games" + pins per missed spare
│   ├── leaveFixes.ts        — Phase 30A: leave -> Pocket Diagnostics card (CARD_LEAVE_KEYS)
│   ├── tiltCost.ts          — Phase 30A: opens after an open vs chance
│   ├── referenceContent.ts  — Phase 30B: right-handed Reference text v2
│   ├── referenceUpgrade.ts  — Phase 30B: one-time REFERENCE upgrade (referenceVersion)
│   ├── extras.ts            — Phase 31B: miss tags, line/speed/switch, house/condition, drill, ball wear, recap, CSV
│   ├── referencePatterns.ts — Reference: default pattern text (not shown; data kept)
│   ├── launch.ts            — v2.1: first-launch restore / seeds + shadow recovery (from _layout.tsx)
│   ├── draft.ts             — v2.1: the Log form's draft rules
│   ├── sessionBuild.ts      — v2.1: what Submit and Edit save (both forms -> Session)
│   ├── framesParam.ts       — N23: safe frames route param
│   ├── pinLayout.ts         — N9: the one PIN_ROWS
│   ├── frames.ts            — v2.1 D2: the ONE strike / spare / open rule (10 frames, fill balls don't count)
│   ├── scoring.ts           — v2.1 P40: the scorer + pin-deck helpers (from log-frames)
│   ├── stats.ts             — v2.1 P41: Stats math (from StatsPage)
│   ├── coalesce.ts          — v2.1 P13: one job at a time, bursts share a run
│   ├── backupNames.ts       — v2.1 P13/P14: kept-copy names + what a backup holds
│   ├── dates.ts             — v2.1 P46: local dates, week numbers, the Log form's date rules
│   ├── bands.ts             — v2.1: every color rule for scores and percentages
│   ├── sessionForm.ts       — v2.1 P43: constants shared by the Log form and the Edit sheet
│   ├── cert.ts              — v2.1 S7: reads when the certificate runs out (notifications.ts sets the reminder)
│   ├── confirm.ts           — v2.1 P33: the one native delete confirm
│   ├── draftWarning.ts      — v2.1: one alert when the unfinished session can't be saved
│   ├── emptyCopy.ts         — v2.1: empty-view text shared by Stats and History
│   ├── haptics.ts           — v2.1 P7: the one haptics map (select / tap / mark / success / warning)
│   ├── v2/                  — Phase 28: theme.ts (tokens), layout.ts (useLayoutClass), page.tsx (PageContext, usePageWidth, useSideInsets, usePageVisible), motion.ts (animateNextLayout), liveGame.ts
│   ├── notifications.ts     — certificate reminder, a day before the real end date (S7)
│   ├── seeds.js             — 18 historical sessions (ids 1001–1018)
│   ├── balls.js             — 9-ball roster
│   └── leaveUtils.js        — leave extraction + named leaves + isSplit (single source of truth)
├── scripts/
│   ├── gen-assets.js        — icon/splash asset generation
│   ├── phase24-verify.mjs   — Phase 24 season/metric harness (--data <file>, --seeds)
│   ├── checks/              — npm run check (leaves, seasons, goals, insights, reference, extras, plumbing, scoring, stats, dates, bands, rules, native + seeds harness) + backup-check + bands
│   ├── mac-build.sh         — Mac build helper: setup + open Xcode, then `package` → .ipa → iCloud/GitHub (signing stays in Xcode)
│   └── ship-ota.mjs         — npm run ship:ota — the only hand-run OTA path
├── .claude/                 — hooks, skills (/feature /ship /audit /backup-check), reviewer agent
└── .github/workflows/       — ci.yml (every push: npm run check + report-only ESLint, v2.1 P39) + ota.yml (manual only) + rollback.yml
```

`_archive/` was deleted in Phase 23 (S15). Real-data files (`mBowl-backup.json`, `docs/phase24-data.json`) are gitignored — never commit them.

---

## Pin Deck System (added Phase 12)

The Log Frames screen has two input modes, toggled via a Pins/Quick segmented control:
- **Pins mode** (the default in both Live and Post-Game): visual pin deck (white = standing) — user taps pins left standing, captures `pinsStanding` boolean array
- **Quick mode**: keypad notation (X / — 0-9, ⌫ deletes the last throw; Phase 28 `components/v2/Keypad.tsx`), no pin data captured

Pin data is optional. `pinsStanding` is `null` for frames entered via chip bar. Scoring always runs on throw notation, never on pin data. Pin data is analytics-only — it powers the Leave Stats section in the Stats tab.

Pin index mapping: indices 0-9 = pins 1-10. Layout:
```
    7  8  9  10      (back row — indices 6, 7, 8, 9)
      4  5  6        (middle row — indices 3, 4, 5)
        2  3         (front-middle — indices 1, 2)
          1          (headpin — index 0)
```

---

## Locked Decisions — Do Not Revisit

| Decision | Answer |
|---|---|
| Platform | Expo / React Native |
| Storage | AsyncStorage only |
| Font | SF Pro system font |
| Scope | 4 tabs, bowling only |
| Default session type | League |
| After submit | Clear form, navigate to Stats |
| History default sort | Most recent first |
| Dark mode | Only — no light mode in v1 |
| Accent color | Teal #00CEC9 |
| Historical data | 18 sessions seeded on first launch (ids 1001–1018) |
| Ball picker | Full-screen modal, sorted by strength weakest to strongest |
| Frame entry modes | Live / Post-Game toggle + Pins / Quick toggle |
| Gutter notation | — (dash) |
| Pin tracking | Optional per-frame, analytics-only, does not affect scoring |
| Chart library | react-native-chart-kit |
| Reference sub-tabs | 3: Signals, Pocket Diagnostics ("Diagnostics" segment), Mental (Nov 15 trim; Position / Patterns / Ball Arsenal data kept, not shown). Segmented controls since Nov 24 |
| Bundle identifier | com.marcus.mbowl |
