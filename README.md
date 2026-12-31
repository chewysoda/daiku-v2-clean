<p align="center">
  <img src="design/brand/app-icon-dark-1024.png" width="96" alt="Daiku app icon">
</p>

<h1 align="center">Daiku</h1>

<p align="center">
  <b>A place where ideas take form.</b><br>
  Collect sources, lay them out on a board, and make decisions you can back up.<br>
  A local-first research and design workspace for Windows.
</p>

<p align="center">
  <a href="#a-project-start-to-finish">See a project</a> ·
  <a href="#new-in-v21">New in v2.1</a> ·
  <a href="#install-it">Install</a> ·
  <a href="FEATURES.md">How it fits together</a> ·
  <a href="#run-it">Build from source</a>
</p>

<p align="center">
  <img src=".github/media/board.png" width="900" alt="A Daiku board for the ESP32 project: quotes from Espressif's docs, with arrows to the claims they back">
</p>

## Why Daiku

Research tends to scatter: a screenshot here, a PDF there, a decision made on a hunch nobody wrote down. Daiku keeps it
in one place and keeps it honest.

- **Every source keeps its credit.** Pictures, quotes and papers carry where they came from, and anything without a
  source is flagged.
- **Guesses stay marked as guesses.** A score with no evidence behind it is shown as a guess until you back it up.
- **It's yours.** Everything lives on your PC as normal files and a local database. No account, no cloud.
- **It hands off cleanly to AI.** Export a board or a decision for a coding agent or a chat, with its sources, claims and full document text
  as Markdown.

## What's inside

| | |
|---|---|
| **Board** | An infinite whiteboard: pictures, stickies, sections, drawings, shapes and connectors, with undo. Zoom with a pinch or the scroll wheel, like FigJam. Drop in files and they become a folder of Markdown. |
| **Library** | Your files as normal files, with full-text and colour search. Code keeps its credit and licence, and is shown, never run. |
| **Explore** | A built-in browser and free scholarly search. Save images and papers with their source attached. |
| **Decide** | A weighted decision matrix, with requirements, a bill of materials, simulation and a decision record. It shows what would flip the result. |
| **Threads** | A map of how everything links, with unsupported claims flagged. |
| **Share** | Present a board, collect comments, or export one self-contained page. |
| **Handoff** | Export one board, one decision or the whole project: as text to paste into a chat, or a ZIP whose CLAUDE.md a coding agent reads first. PDFs and Word files go along as Markdown. |

How the features connect: [FEATURES.md](FEATURES.md).

## A project, start to finish

Daiku comes with a complete example: planning the **ESP32 Node Programmer**, a desktop editor where makers connect
blocks and get an Arduino sketch for an ESP32 board. It's for people who know what a pin is, but not C++. Every
picture here is that project open in Daiku v2.1.

The quotes are word for word from the docs they credit, such as Espressif's GPIO guide. The study notes, interviews
and scores were made up for the example, and are labelled as samples.

### 1. Collect the sources

Docs, quotes, photos, a PDF, code and a 3D model of the case sit in one library, each with its credit.

<img src=".github/media/library.png" width="900" alt="The Library: 18 credited items, including Espressif docs, quotes, ESP32 photos and an Arduino sketch">

### 2. Turn them into claims

"GPIO 34–39 are input only" is backed by Espressif's own words. "Beginners will prefer Arduino-style code" has nothing
behind it yet, so it's marked as an assumption.

<img src=".github/media/claims.png" width="900" alt="The Claims table: five claims with the evidence for and against each, one marked as an assumption">

### 3. Decide, and see what's a guess

Which code should the editor generate first? Arduino C++ leads with 4.40 out of 5, but its beginner-friendly score is a
guess. Daiku says so, and works out whether a lower score would change the winner.

<img src=".github/media/lab.png" width="900" alt="The decision matrix: Arduino C++ leads at 4.40, with guessed scores ringed in orange">

### 4. Check it against the requirements

The project also needs a case. The printed tray leads its matrix, but it weighs 0.0393 kg against a 0.035 kg limit, so
Daiku warns that the leader fails a must-have.

<img src=".github/media/requirements.png" width="900" alt="Requirements for the enclosure, with a warning that the leading concept fails its mass limit">

### 5. Find the gaps

Threads maps how everything links, and lists what still has no support.

<img src=".github/media/threads.png" width="900" alt="Threads: a map linking boards, sources, claims and concepts, beside a list of eight unsupported items">

### 6. Plan the build and hand it over

Approved decisions become instructions for the agent. Tasks run in the order they can be built, each with its own pass
conditions. The pack shows its estimated size in tokens, and tells the AI which scores are guesses.
The tasks and build decisions shown here were written from the example's brief; they don't come with it.

<img src=".github/media/tasks.png" width="900" alt="The build plan: typed ports done, pin validation in progress, and one-click upload blocked by two other tasks">

<img src=".github/media/handoff.png" width="900" alt="The Handoff screen: the brief, its must-haves, and a token budget of about 7,700 out of 20,000">

### Pick up where you left off

Home shows how much of the project is backed: 18 credited sources, 3 of 5 claims with evidence, and 26 scores still
to back up.

<img src=".github/media/home.png" width="900" alt="Home: project totals, recent boards and decisions, and a list of what still needs a source">

<sub>Photos in the example, via Wikimedia Commons:
[ESP32 dev board](https://commons.wikimedia.org/wiki/File:ESP32_Espressif_ESP-WROOM-32_Dev_Board.jpg) by Ubahnverleih (CC0),
[ESP32 with an OLED](https://commons.wikimedia.org/wiki/File:ESP32_SH1106_Power-Meter_01.jpg) by King of Pwnt (CC0),
[ESP32-DevKitC module](https://commons.wikimedia.org/wiki/File:Espressif_ESP-WROOM-32_Wi-Fi_%26_Bluetooth_Module.jpg) by Brian Krent ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)),
[ESP32 die shot](https://commons.wikimedia.org/wiki/File:ESP32-Dieshot.jpg) by Mikhail Svarichevsky, Zeptobars ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)).</sub>

## New in v2.1

- **Build decisions and tasks.** A decision is proposed, approved or superseded, and says whether it rests on evidence,
  an assumption or your own choice. Tasks have prerequisites and pass conditions.
- **Conversations that continue.** Daiku keeps track of what each AI chat already has, so the next handoff carries only
  what changed, plus the goal and the hard constraints.
- **Handbacks.** Paste in what the agent reports. What it says passed stays separate from what you've verified.
- **Repository context.** Link a local repository and send excerpts from it with a task.
- **Usage.** Record tokens and cost by hand or from a file. Estimates are kept apart from measured numbers, and a
  missing number stays unknown.
- **Offline search across your research,** with a step to confirm before anything is sent.
- **Steadier.** Two rounds of fixes to evidence tracking, engineering checks, exports, imports and network safety.


## Install it

**Got `Daiku-Setup-<version>.exe`?** Double-click it. Daiku installs in under a minute for your user only, with nothing
else to download. It isn't code-signed, so Windows asks you to confirm: "More info", then "Run anyway". The one extra
is the handwriting-maths reader (120 MB): it downloads the first time you read a formula, and stays on the PC after that.

### Give it to someone

Don't send them this folder: building it on a new PC downloads several GB of tools and takes half an hour or more.
Run `npm run share` instead. It builds the installer and puts `Daiku-Setup-<version>.exe` (about 120 MB) in `share\`,
then opens that folder. Send them that one file. Pushing a version tag to GitHub builds the same installer as a draft
release, so you can send a download link instead.

### Build it from source

Double-click **`Install Daiku.cmd`**. If a ready-made setup file is next to it, or in `share\`, it just runs that.
Otherwise it checks for Node.js, Rust, the Microsoft C++ build tools and WebView2, offers to install anything missing
with winget (it asks first), builds the app and runs the Daiku setup. On a new PC the tools are several GB and the
first build compiles Rust for 10 to 20 minutes.

From PowerShell: `powershell -ExecutionPolicy Bypass -File .\install.ps1` with `-BuildOnly` to only build the
installer, `-Share` to build it into `share\`, `-Rebuild` to build even when a setup file is there, `-Yes` to skip
the questions, or `-SkipChecks` on a machine that's already set up.

### Updates

Off until there's somewhere to update from. With a GitHub repo for releases, run once:

```
npm run updates:setup -- owner/repo
```

It makes a signing key in `~/.tauri` (never in the project), points the app at that repo's latest release, and says
which two secrets to add on GitHub. Copies built after that can update themselves from Settings.

## Run it

```
npm install
npm run tauri dev     # run the app (the first Rust build is slow)
npm run dev:isolated  # the same, with its own data, apart from an installed Daiku
npm run dev           # UI only, in a browser, with localStorage instead of SQLite
npm test              # unit tests
npm run test:e2e      # click-through tests in Edge
npm run lint
npm run tauri build   # installer: src-tauri/target/release/bundle/nsis/
cd src-tauri && cargo test --lib
```

## Layout

| Path | What |
|---|---|
| `src/app` | Shell, routing, title bar, command palette |
| `src/design` | Generated tokens (`npm run tokens`), `Icon`, primitives, global CSS |
| `src/features/*` | The app's screens |
| `src/data` | Types, store (zustand), repo (SQLite, or localStorage in a plain browser), sample data |
| `src/lib` | Pure logic: scoring, readiness, colour, search, web and capture parsing, scholarly APIs |
| `src-tauri/src/explore` | The Chromium browser pane and its capture script |
| `src-tauri/src/library.rs` | Library files, image download, scholarly proxy |
| `src-tauri/migrations` | SQLite schema |
| `e2e` | Playwright click-through tests; `e2e/native` checks the real app; `readme-shots.mjs` retakes these pictures |
| `bench` | A protocol for measuring what a handoff saves. No results yet |

## Built with

[Tauri 2](https://tauri.app) and Rust for the desktop app, [React](https://react.dev) and TypeScript for the interface,
SQLite for storage, and [ONNX Runtime](https://onnxruntime.ai) to read handwritten maths on your PC. The maths model is
[Pix2Text MFR](https://huggingface.co/breezedeus/pix2text-mfr-1.5) by breezedeus (MIT licence). Icons are from
[Phosphor](https://phosphoricons.com) (MIT licence).

<p align="center"><sub>Built with care, one board at a time.</sub></p>
