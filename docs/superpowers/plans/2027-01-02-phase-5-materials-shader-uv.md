# Phase 5 Materials, Shader and UV Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the missing Phase 4 modifier stack and deliver persistent materials, real shader graphs, UV editing, texture assets and Three.js integration.

**Architecture:** Pure TypeScript model modules under `src/engine/` feed React workspaces and Three.js resources. Project v1 gains optional desktop fields; existing files remain valid.

**Tech Stack:** TypeScript, React, Three.js, Electron, Node test runner.

**Spec:** `docs/superpowers/specs/2027-01-02-phase-5-materials-shader-uv-design.md`

## Global Constraints

- Preserve existing project v1 compatibility and TRIOMESH visual language.
- Do not add runtime dependencies.
- Do not mutate source meshes or materials during model operations.
- Treat project files and textures as untrusted input.
- Run focused tests, then the full suite, after every milestone.

## Review Focus

- Modifier order and application must preserve valid topology and face material assignments.
- Invalid shader connections and cycles must fail without partial mutation.
- UV seams and per-face assignments must survive topology edits and serialization.
- Texture paths must not escape the project directory or silently render incorrect materials.
- Material-only updates must not rebuild unrelated geometry; GPU resources must be disposed.

## Task 1: Phase 4 modifier stack

**Files:** Create `src/engine/modifiers.ts`; create `tests/modifiers.test.mjs`; modify `src/project-format.ts`, `src/App.tsx`.

**Interfaces:** `evaluateModifierStack(mesh, stack)`, `applyModifier(mesh, entry)`, `createModifier(type)`, `validateModifierStack(stack)`.

- [ ] Write failing tests for Subdivision Surface, Bevel, Solidify, Mirror and Array, ordering, editing, application and validation.
- [ ] Run `node --experimental-strip-types --test tests/modifiers.test.mjs`; expect module-not-found failure.
- [ ] Implement pure modifier evaluation and stack operations.
- [ ] Add modifier serialization with backward-compatible defaults.
- [ ] Expose modifier stack editing, application and undo/redo in the inspector.
- [ ] Run focused and full tests; expect all pass.

## Task 2: Materials and persistence

**Files:** Create `src/engine/materials.ts`; create `tests/materials.test.mjs`; modify `src/project-format.ts`, `src/App.tsx`, `src/styles.css`.

**Interfaces:** `createMaterial`, `duplicateMaterial`, `renameMaterial`, `deleteMaterial`, `assignMaterial`, `removeMaterial`, `assignMaterialToFaces`, `reorderMaterialSlots`, `updateMaterialProperties`.

- [ ] Write failing tests for stable IDs, CRUD, slots, per-face assignment, reordering, validation and serialization.
- [ ] Run focused test; expect module-not-found failure.
- [ ] Implement material model and v1 round-trip support.
- [ ] Build the Materials workspace and inspector with preview and texture assignment entry points.
- [ ] Run focused and full tests; expect all pass.

## Task 3: Shader graph and editor

**Files:** Create `src/engine/shader.ts`; create `tests/shader.test.mjs`; modify `src/App.tsx`, `src/styles.css`.

**Interfaces:** `createShaderGraph`, `addShaderNode`, `removeShaderNode`, `connectShaderNodes`, `disconnectShaderNodes`, `duplicateShaderNode`, `evaluateShaderGraph`, `serializeShaderGraph`, `createShaderMaterial`.

- [ ] Write failing tests for all production nodes, socket validation, cycles, evaluation, duplication and serialization.
- [ ] Run focused test; expect module-not-found failure.
- [ ] Implement graph model, deterministic evaluator and Three.js material generation.
- [ ] Build node canvas with selection, movement, creation, connection editing and validation errors.
- [ ] Run focused and full tests; expect all pass.

## Task 4: UV engine and workspace

**Files:** Create `src/engine/uv.ts`; create `tests/uv.test.mjs`; modify `src/project-format.ts`, `src/App.tsx`, `src/styles.css`.

**Interfaces:** `createUvLayer`, `projectUv`, `transformUvSelection`, `selectUvIsland`, `findUvIslands`, `detectUvOverlaps`, `detectUvBoundaries`, `serializeUvLayer`.

- [ ] Write failing tests for projections, transforms, islands, bounds, overlap, boundaries and geometry preservation.
- [ ] Run focused test; expect module-not-found failure.
- [ ] Implement UV model and operations.
- [ ] Build UV canvas with grid, selection, highlighting, zoom/pan, projection and transform controls.
- [ ] Run focused and full tests; expect all pass.

## Task 5: Texture assets and integration

**Files:** Create `src/engine/textures.ts`; create `tests/textures.test.mjs`; modify `electron/main.cjs`, `electron/preload.cjs`, `src/App.tsx`, `src/project-format.ts`.

**Interfaces:** `validateTextureAsset`, `resolveTextureReference`, `createTextureAssets`, `materialTextureReferences`.

- [ ] Write failing tests for supported formats, corrupt input, missing assets, relative paths and traversal rejection.
- [ ] Run focused test; expect module-not-found failure.
- [ ] Implement asset model and secure Electron IPC import/resolve handlers.
- [ ] Integrate material parameters, textures, UVs, per-face groups, shading modes and disposal in Three.js.
- [ ] Run focused and full tests; expect all pass.

## Task 6: Verification and delivery

**Files:** Modify documentation, CI and dependency manifests as required.

- [ ] Run all Node tests, typecheck, production build and Electron validation.
- [ ] Run native engine tests and `npm audit`.
- [ ] Launch the actual Electron runtime and capture a screenshot when supported; otherwise report the limitation.
- [ ] Review the complete diff and update the final report with evidence and limitations.
- [ ] Commit, push the task branch and open a draft pull request.
