
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src-tauri/icons/icon.png">
    <img src="src-tauri/icons/icon.png" width="220" alt="">
  </picture>
</p>

<h1 align="center">Micah 0xC</h1>

<p align="center">
  <sub>A fast, lightweight desktop companion for managing your game library and Steam experience — built on Tauri + React. Search games, inspect ratings &amp; system requirements, monitor your PC, manage Steam integration, and auto-download &amp; import Lua scripts without restarting Steam.</sub>
</p>

<hr>

# Micah 0xC — Game Library Manager & Steam Companion

> A modern Windows desktop app that keeps game discovery, system diagnostics, Steam management, and Lua script workflows in one place. Small binary, low RAM, smooth animations.

---

## Features

### Game Search & Discovery
- Search games by name (Steam store API).
- Rich detail view — score ring, developer, price, tags.
- Lightbox modal with **game features, categories, and system requirements** (minimum & recommended, rendered from raw Steam HTML).

### System Diagnostics
- Live **System Info Card**: CPU, RAM, GPU, OS, and more — right on the home screen.

### Favorites / Like Page
- Save the games you care about and revisit them instantly.

### Steam Manager
A dedicated panel with 5 tabs:

| Tab | What it does |
| --- | --- |
| **Status** | DLL integration state — Loaded / Not Loaded / Steam Off / Verify Failed |
| **DLL** | Install / remove integration DLLs, close or restart Steam |
| **Games** | List managed games, enable/disable or delete per game |
| **Logs** | Read activity logs to debug issues |
| **Settings** | Configure integration behavior |

Each tab is an isolated React component under `src/components/manager/` behind an error boundary — one broken tab cannot take down the manager. App updates are handled outside the manager by the updater screens.

- Auto-detect or manually select your Steam directory.
- Install / remove integration DLLs.

### Lua Script Auto-Download & Auto-Import
- One-click download of Lua scripts from the **Manifest Hub** (GitHub).
- Automatically saved into a dedicated `lua_scripts` folder under the app data directory, named `<AppID>_<Game>.lua`.
- Automatically imported into Steam's Lua directory and registered in `micah_mode.toml` `[lua] paths`.
- **Hot-reloads — no Steam restart required.**
- Toast notifications with in/out animations confirm success or failure.

### Updates & Maintenance
- Force / optional update screens with release notes.
- Multiple update channels.
- Multi-domain GitHub resolution with DNS latency probing for flaky networks.

### UI / UX
- Dark & light mode with a consistent accent color system.
- GSAP-powered transitions (circular page transition, entrance animations).
- Interactive chibi character that opens quick actions.
- Portal-based toast notifications that never get hidden behind modals.

---

## Tech Stack

| Component | Technology | Why |
| --- | --- | --- |
| Desktop shell | **Tauri 2** (Rust) | Tiny binaries, low memory, native performance |
| Frontend | **React 19** + **Rsbuild** | Fast builds, modern DX |
| Animations | **GSAP** (+ ScrollTrigger/useGSAP) | Smooth, high-performance motion |
| Backend commands | **Rust** (Tauri commands) | Typed `AppError`/`AppResult` end to end, pooled `reqwest` client with retry/backoff and circuit breaker, TTL disk cache, TOML config management |
| Packaging | **MSI + NSIS** | Professional Windows installers |

Current version: **2.0.0**

---

## Getting Started

### Prerequisites
- [Node.js](https://nodejs.org) (LTS recommended)
- [Rust](https://www.rust-lang.org/tools/install) toolchain
- [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) (Microsoft C++ Build Tools, WebView2)

### Install dependencies
```bash
npm install
```

### Run in development (hot reload)
```bash
npm run dev
```
The app loads at `http://localhost:3000` via Rsbuild and launches in a Tauri window with hot reload.

### Build the frontend only
```bash
npm run build
```

### Build the production desktop app (MSI + NSIS)
```bash
npx tauri build
```
Output:
- `src-tauri/target/release/micah0xc.exe`
- `src-tauri/target/release/bundle/msi/Micah_0xC_<ver>_x64_en-US.msi`
- `src-tauri/target/release/bundle/nsis/Micah_0xC_<ver>_x64-setup.exe`

### Verify a checkout
```bash
cd src-tauri && cargo check --all-targets && cargo test
cd .. && npm run build
```

### Preview the production frontend
```bash
npm run preview
```

---

## Project Structure

```
AppLications/
├── src/                    # React frontend
│   ├── App.jsx             # Root app, page routing, theme, version gate
│   ├── api.ts              # Typed wrappers for Tauri commands
│   ├── lib/ipc.ts          # Typed invoke wrapper — timeout, retry, dedupe
│   ├── components/
│   │   ├── SteamManager.jsx         # Manager shell, tab routing, animations
│   │   └── manager/                 # One component per tab + ErrorBoundary + shared ui
│   ├── pages/              # SettingsPage, LikePage
│   └── styles/             # Global CSS (Toast, etc.)
├── public/                 # Static assets (favicon, images)
├── src-tauri/              # Tauri shell + Rust backend
│   ├── src/
│   │   ├── lib.rs          # Command registration, setup, window management
│   │   ├── manager.rs      # Steam commands, DLL management, Lua import
│   │   └── core/           # Resilience + mapping core (see below)
│   │       ├── error.rs    # AppError / AppResult, stable error codes + HTTP status
│   │       ├── net.rs      # Shared HTTP client, retry/backoff, circuit breaker, body cap
│   │       ├── cache.rs    # TTL disk cache, atomic writes, stale fallback, prune
│   │       ├── config.rs   # Endpoint resolution and suffix normalization
│   │       ├── mapping.rs  # DepotMapping / DepotVerdict, single-pass depotcache scan
│   │       └── providers.rs# Live GIDs, manifest bundle, Lua chain, node keys
│   ├── icons/              # App icons (ICO/ICNS/PNG/iOS/Android)
│   └── tauri.conf.json     # App config, bundling, updater
└── PR_MARKETING.md         # Marketing / landing-page copy pack
```

---

## Architecture Notes

### Depot mapping pipeline

`core/mapping.rs` resolves one chain and returns a verdict per depot:

```
appid -> depot -> manifest GID -> decryption key -> depotcache file
```

- A single bounded pass over the depotcache directory — no repeated directory walks per depot.
- `DepotMapping::build` is pure: inputs in, verdict out, no I/O side effects.
- Verdict states: `READY`, `PARTIAL`, `MISSING_MANIFEST`, `STALE_PIN`, `NO_KEY`, `NO_LIVE`.
- A depot is install-ready only when the Lua file is present **and** the state is `READY`.
- Live GIDs come from `core/providers.rs`, cached for 10 minutes, with fallback order
  `steamcmd.net -> bundled manifest hub -> stale cache (marked stale: true)`.
- `manifest_looks_valid()` rejects HTML/JSON error bodies and requires a plausible
  protobuf/manifest envelope — a 401 page can no longer be cached as a manifest.
- Endpoint suffixes are normalized in `core/config.rs`, so a base URL ending in
  `/api/micah/lua` and one ending at the host resolve to the same origin.

### Resilience

- Every backend command returns `AppResult<T>`. `AppError` carries a stable code and
  optional HTTP status; 404s are matched by status, not by string matching on the message.
- All outbound HTTP goes through the single pooled client in `core/net.rs`: bounded
  retries with backoff, a per-host circuit breaker, and a 32 MB body cap.
- `core/cache.rs` writes atomically (temp file + rename), serves stale data on refresh
  failure, and prunes expired entries once at startup.
- The frontend calls the backend only through `src/lib/ipc.ts`: per-call timeout,
  bounded retry, and in-flight dedupe. Errors reach the UI typed instead of as raw strings.
- Each manager tab sits behind its own error boundary keyed by tab id, so a render
  failure shows a retry button instead of blanking the whole panel.
- **Config updates** use targeted string edits instead of rewriting the whole TOML, so user settings are never clobbered.
- **Toast** renders via a React portal to `document.body` with its own stacking context, so it's never hidden behind modals.

---

## Configuration

Key settings live in `src-tauri/tauri.conf.json`:
- `build.frontendDist` / `devUrl` — frontend build & dev targets.
- `bundle.resources` — packaged DLL resources (`resources/dlls/*`).
- `plugins.updater` — update server endpoint & public key.

---

## Releases & Updates

- The app checks version requirements on launch and can force/optionally prompt updates.
- Updates ship through the configured release channel (GitHub releases).
- `version-config.json` drives the launch-time version gate; bump `latest_version`
  there when publishing. `minimum_version` is the force-update floor.
- `latest.json` is a **publish-time artifact**: its `signature` and download URL are
  generated from the signed installer for that release. Regenerate it for 2.0.0 with
  the release tooling — do not hand-edit the signature.

---

## Disclaimer

This project is provided as-is for educational and personal-use purposes. Users are responsible for using the software in accordance with the terms of service of any third-party platforms they interact with, and with local laws and regulations.

---

## License

Open source — see the repository for licensing details.

---

## Contributors

<a href="https://github.com/0xcRachel/Micah_0xC/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=0xcRachel/Micah_0xC" alt="Contributors" />
</a>
