# TRIOMESH Desktop

Standalone repository for the TRIOMESH desktop app, split out of the [`alexkaiseroviu-cyber/triomesh`](https://github.com/alexkaiseroviu-cyber/triomesh) monorepo (`apps/desktop` plus the root Vite/React/Three.js studio).

Sibling apps: [triomesh-ios](https://github.com/alexkaiseroviu-cyber/triomesh-ios) and [triomesh-android](https://github.com/alexkaiseroviu-cyber/triomesh-android).

- Shell: Electron with context isolation, sandboxing, and Node integration disabled in the renderer.
- Renderer: React 18 + Three.js studio built with Vite.
- Engine: the studio's TypeScript mesh engine (`src/engine/`) is the current modeling implementation. The shared C++17 engine is vendored in `engine/` for a future native binding.

## Repository layout

- `electron/main.cjs` — Electron main process; loads `dist/index.html` (or `TRIOMESH_DEV_SERVER` for live development).
- `electron/preload.cjs` — isolated preload exposing `{ platform, isDesktop }` as `window.triomeshDesktop`.
- `src/` — React/Three.js studio: viewport, scene hierarchy, inspector, transforms, primitive creation, mesh editing, autosave, import/export, undo/redo.
- `src/project-format.ts` — project file reader/writer for the shared `triomesh-project` v1 format, with legacy import.
- `tests/` — Node unit tests for the mesh engine and project format.
- `engine/` — vendored copy of the shared C++17 native engine (formerly `packages/engine-contract`), including the C ABI header, CMake build, tests, and `project-format.schema.json`.

## Develop and build

Requires Node.js 22.

```bash
npm ci
npm run dev            # Vite dev server in the browser
npm run build          # typecheck + production build into dist/
npm run desktop        # launch the Electron app (run npm run build first)
```

For desktop development with a live Vite server, run `npm run dev` and start Electron with `TRIOMESH_DEV_SERVER=http://localhost:5173`.

Checks:

```bash
npm run typecheck
npm test
npm run build
npm run desktop:validate
```

Native engine checks:

```bash
cmake -S engine -B build/engine -DTRIOMESH_BUILD_TESTS=ON -DCMAKE_BUILD_TYPE=Release
cmake --build build/engine --parallel 2
ctest --test-dir build/engine --output-on-failure
```

## Project format

Desktop saves, autosaves, and exports the shared `triomesh-project` v1 envelope (`engine/project-format.schema.json`), matching the iOS app:

```json
{
  "format": "triomesh-project",
  "version": 1,
  "metadata": { "name": "Untitled Project", "selectedObjectID": "<UUID>", "modifiedAt": "..." },
  "scene": {
    "objects": [
      {
        "id": "<UUID>",
        "name": "Cube",
        "kind": "box",
        "position": { "x": 0, "y": 0.76, "z": 0 },
        "rotation": { "x": 0, "y": 0, "z": 0 },
        "scale": { "x": 1, "y": 1, "z": 1 },
        "visible": true,
        "color": "#A0A0A2"
      }
    ]
  }
}
```

- Object IDs are stable UUIDs; each object keeps its UUID across saves.
- Desktop-specific fields (`visible`, `color`, edited `mesh`) are stored as extra object properties, which the schema allows and iOS ignores.
- Exports use the `.triomesh` extension. Import accepts `.triomesh` and `.json`.
- Legacy desktop files (`{ "schemaVersion": 1, "name", "objects", "selectedId" }`, including earlier local autosaves) still import and are saved back as v1.

## Phase 5 materials, shaders and UVs

- The Materials workspace supports project-level materials, duplication, renaming, deletion, PBR properties, color/RGB/hex editing, object slots, per-face assignments, slot reordering and texture assignment.
- The shader editor supports validated node creation, movement, duplication, deletion, socket connections and deterministic CPU/GLSL evaluation for Principled, Diffuse, Emission, Transparent, Mix Shader, Image Texture, Noise Texture, Color Ramp, Normal Map, UV Coordinates, Mapping and Material Output.
- The UV workspace provides seam-aware layers, vertex/edge/face/island selection, transforms, projections, island/boundary/overlap analysis, zoom/pan and texture preview.
- Project v1 files retain optional desktop fields for modifiers, materials, face assignments, UV layers and relative texture assets. Existing files remain compatible.
- Electron texture import stores images beside the project in `textures/`; IPC resolution prevents absolute paths, parent traversal and symlink escapes. Browser imports use validated object URLs for local preview.

See `docs/PHASE-5-REPORT.md` for verification evidence and remaining limitations.

## Remaining work

- Native engine binding (Node native addon or WebAssembly build of `engine/`) and conformance tests against the TypeScript engine.
- Desktop-first workspace: menus, keyboard shortcut coverage, docking, multi-window.
- Native filesystem access through Electron IPC, drag-and-drop.
- Packaged installers, signing/notarization, and a release workflow.

The desktop shell is not yet a signed, packaged release.
