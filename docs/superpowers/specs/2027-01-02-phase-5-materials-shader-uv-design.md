# Phase 5 Materials, Shader and UV Design

## Intent

Deliver a real material, shader and UV workflow in the existing TRIOMESH Desktop application without changing its visual identity or breaking existing projects.

## Current-state findings

- The standalone repository has no Phase 4 modifier stack. It contains face extrude/inset/bevel and one subdivision operation only.
- The existing TypeScript mesh engine is the active implementation; the C++ engine is vendored for a future binding.
- The Three.js viewport owns geometry and a single `MeshStandardMaterial` per object.
- Project v1 already allows desktop-specific object fields and scene assets. Phase 5 can extend it without changing the envelope version.
- Baseline: 31 Node tests, typecheck, production build and Electron syntax validation pass. `npm audit` reports two high-severity Electron/extract-zip issues. The old AI Scan failure was quota exhaustion, not a source finding.

## Goals

- Five ordered, editable, applicable modifiers with undo/redo and persistence.
- Multiple stable materials per project, multiple slots and per-face assignments.
- A validated node graph with deterministic evaluation and real Three.js rendering.
- UV coordinates with selection, transforms, islands, projections, overlap and boundary analysis.
- Relative texture asset references, safe import and explicit missing-asset errors.
- Round-trip persistence and backward compatibility.

## Non-goals

- A native C++ binding or WebAssembly engine in this phase.
- A complete replacement for every feature in Blender or another major DCC.
- Redesign of unrelated workspaces.
- New runtime dependencies.

## Approaches

1. **Extend the TypeScript engine and Three.js renderer (chosen).** Keep materials, shaders, UVs and modifiers as pure data/model modules, then adapt them to Three.js resources. This preserves the active architecture and makes deterministic tests possible.
2. **Bind the vendored C++ engine.** Rejected for this phase because no native binding exists and it would add build and packaging complexity.
3. **Add a general shader/graph dependency.** Rejected because the requested node set is small enough to implement and validate locally without new runtime dependencies.

## Architecture

- `modifiers.ts` evaluates an ordered stack and returns new meshes; it never mutates source geometry.
- `materials.ts` owns material definitions, slots, per-face assignments and parameter validation.
- `shader.ts` owns node/socket types, connection validation, deterministic CPU evaluation and GLSL generation for Three.js.
- `uv.ts` owns seam-aware UV layers, selections, islands, transforms, projections and analysis.
- `textures.ts` owns validated relative asset references and missing-asset policy.
- `project-format.ts` migrates v1 data by adding optional desktop fields while preserving unknown data where possible.
- React workspaces consume the models; Three.js resources are updated or disposed without rebuilding unrelated geometry.

## Material and shader model

Materials have UUID identifiers and are stored at project level. Objects own ordered material-slot arrays and per-face slot assignments keyed by stable face ID. A material owns PBR properties and a shader graph. The default graph is Material Output -> Principled BSDF.

Supported production nodes: Principled BSDF, Diffuse BSDF, Emission, Transparent, Mix Shader, Image Texture, Noise Texture, Color Ramp, Normal Map, UV Coordinates, Mapping and Material Output. Socket types are color, vector, float, shader and texture. Connections are validated for direction, type, duplicates and cycles. Evaluation is deterministic and rejects invalid graphs.

## UV model

UV layers use independent 2D coordinates and face-corner indices so seams are representable. Each UV coordinate records its source mesh vertex ID. Islands are connected components of UV faces. Projections always preserve the source mesh and produce finite coordinates.

## Texture and security policy

Project files store relative asset paths, never absolute paths or arbitrary filesystem access. Desktop import resolves files through narrow Electron IPC handlers; the main process validates extensions, size, project containment and image decoding. Missing assets produce visible errors and fallback materials rather than silent incorrect rendering. Project and shader input limits are enforced.

## Verification

Test-first pure engine tests for every model, integration tests for serialization and rendering resource updates, production build, Electron validation and an actual runtime screenshot when the environment permits. Any unverified acceptance item is reported explicitly.
