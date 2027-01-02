// TRIOMESH project file format.
//
// Desktop reads and writes the shared `triomesh-project` v1 envelope defined in
// engine/project-format.schema.json and used by the iOS app:
//
//   { format: "triomesh-project", version: 1,
//     metadata: { name, selectedObjectID?: UUID, ... },
//     scene: { objects: [{ id: UUID, name, kind, position: {x,y,z}, rotation: {x,y,z}, scale: {x,y,z}, ... }] } }
//
// Legacy desktop files ({ schemaVersion: 1, name, objects, selectedId }) are still
// accepted on import and migrated into the in-memory project.
import { validateMesh, type EditableMesh } from './engine/mesh-core.ts';
import { validateModifierStack, type ModifierEntry } from './engine/modifiers.ts';
import { validateMaterial, type MaterialDefinition } from './engine/materials.ts';
import { validateUvLayer, type UvLayer } from './engine/uv.ts';
import { validateTextureAsset, type TextureAsset } from './engine/textures.ts';

export type Vector3Tuple = [number, number, number];
export type PrimitiveKind = 'box' | 'sphere' | 'cone';

export type Primitive = {
  id: number;
  name: string;
  kind: PrimitiveKind;
  visible: boolean;
  color: string;
  position: Vector3Tuple;
  rotation: Vector3Tuple;
  scale: Vector3Tuple;
  mesh?: EditableMesh;
  modifiers?: ModifierEntry[];
  materialSlots?: string[];
  faceMaterials?: Record<number, number>;
  uvLayers?: UvLayer[];
  /** Stable UUID used in triomesh-project v1 files. Assigned on first export when missing. */
  uid?: string;
};

export type Project = { name: string; objects: Primitive[]; selectedId: number; materials?: MaterialDefinition[]; textures?: TextureAsset[] };

export type Vector3Object = { x: number; y: number; z: number };

export type ProjectFileV1Object = {
  id: string;
  name: string;
  kind: PrimitiveKind;
  position: Vector3Object;
  rotation: Vector3Object;
  scale: Vector3Object;
  visible: boolean;
  color: string;
  mesh?: EditableMesh;
  modifiers?: ModifierEntry[];
  materialSlots?: string[];
  faceMaterials?: Record<number, number>;
  uvLayers?: UvLayer[];
};

export type ProjectFileV1 = {
  format: 'triomesh-project';
  version: 1;
  metadata: { name: string; selectedObjectID?: string; createdAt?: string; modifiedAt?: string };
  scene: { objects: ProjectFileV1Object[]; materials?: MaterialDefinition[]; textures?: TextureAsset[] };
};

export const PROJECT_FORMAT = 'triomesh-project';
export const PROJECT_VERSION = 1;
export const PROJECT_FILE_EXTENSION = 'triomesh';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS: readonly string[] = ['box', 'sphere', 'cone'];

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function createUuid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID().toUpperCase();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isEditableMesh(value: unknown): value is EditableMesh {
  try { validateMesh(value as EditableMesh); return true; } catch { return false; }
}

function isModifierStack(value: unknown): value is ModifierEntry[] {
  if (!Array.isArray(value)) return false;
  try { validateModifierStack(value as ModifierEntry[]); return true; } catch { return false; }
}

function isMaterialSlots(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 64 && value.every(id => isUuid(id)) && new Set(value).size === value.length;
}

function isFaceMaterials(value: unknown): value is Record<number, number> {
  if (!isRecord(value)) return false;
  return Object.entries(value).every(([faceId, slot]) => Number.isSafeInteger(Number(faceId)) && Number(faceId) > 0 && Number.isInteger(slot) && Number(slot) >= 0);
}

function isMaterialArray(value: unknown): value is MaterialDefinition[] {
  if (!Array.isArray(value) || value.length > 256) return false;
  try {
    for (const material of value) validateMaterial(material);
    return new Set(value.map(material => material.id)).size === value.length;
  } catch { return false; }
}

function isUvLayers(value: unknown): value is UvLayer[] {
  if (!Array.isArray(value) || value.length > 16) return false;
  try { for (const layer of value) validateUvLayer(layer); return true; } catch { return false; }
}

function isTextureArray(value: unknown): value is TextureAsset[] {
  if (!Array.isArray(value) || value.length > 512) return false;
  try {
    for (const asset of value) validateTextureAsset(asset);
    return new Set(value.map(asset => asset.id)).size === value.length;
  } catch { return false; }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isVector3Tuple(value: unknown): value is Vector3Tuple {
  return Array.isArray(value) && value.length === 3 && value.every(isFiniteNumber);
}

function isVector3Object(value: unknown): value is Vector3Object {
  return isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y) && isFiniteNumber(value.z);
}

const toObject = (v: Vector3Tuple): Vector3Object => ({ x: v[0], y: v[1], z: v[2] });
const toTuple = (v: Vector3Object): Vector3Tuple => [v.x, v.y, v.z];

function isValidName(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 128;
}

function isKind(value: unknown): value is PrimitiveKind {
  return typeof value === 'string' && KINDS.includes(value);
}

// ---------------------------------------------------------------------------
// Legacy desktop format: { schemaVersion: 1, name, objects: [...], selectedId }
// ---------------------------------------------------------------------------

type LegacyPrimitive = Omit<Primitive, 'uid'>;
type LegacyProject = { schemaVersion: 1; name: string; objects: LegacyPrimitive[]; selectedId: number };

function isLegacyPrimitive(value: unknown): value is LegacyPrimitive {
  if (!isRecord(value)) return false;
  return Number.isSafeInteger(value.id) && typeof value.name === 'string' && value.name.length > 0 &&
    isKind(value.kind) &&
    typeof value.visible === 'boolean' && typeof value.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.color) &&
    isVector3Tuple(value.position) && isVector3Tuple(value.rotation) && isVector3Tuple(value.scale) &&
    (value.mesh === undefined || isEditableMesh(value.mesh)) &&
    (value.modifiers === undefined || isModifierStack(value.modifiers)) &&
    (value.materialSlots === undefined || isMaterialSlots(value.materialSlots)) &&
    (value.faceMaterials === undefined || isFaceMaterials(value.faceMaterials)) &&
    (value.uvLayers === undefined || isUvLayers(value.uvLayers));
}

export function isLegacyProject(value: unknown): value is LegacyProject {
  if (!isRecord(value)) return false;
  if (value.schemaVersion !== 1 || typeof value.name !== 'string' || !Array.isArray(value.objects) ||
      !value.objects.every(isLegacyPrimitive)) return false;
  const ids = value.objects.map(object => object.id);
  return new Set(ids).size === ids.length &&
    (value.objects.length === 0 || (Number.isSafeInteger(value.selectedId) && ids.includes(value.selectedId as number)));
}

function fromLegacy(legacy: LegacyProject): Project {
  return {
    name: legacy.name,
    objects: legacy.objects.map(object => ({ ...object })),
    selectedId: legacy.objects.some(o => o.id === legacy.selectedId) ? legacy.selectedId : (legacy.objects[0]?.id ?? 0),
  };
}

// ---------------------------------------------------------------------------
// Shared triomesh-project v1 format
// ---------------------------------------------------------------------------

/** Ensures every object has a unique UUID, returning copies (input is not mutated). */
export function ensureObjectUids(objects: Primitive[]): Primitive[] {
  const seen = new Set<string>();
  return objects.map(object => {
    let uid = isUuid(object.uid) ? object.uid.toUpperCase() : undefined;
    if (!uid || seen.has(uid)) uid = createUuid();
    seen.add(uid);
    return uid === object.uid ? object : { ...object, uid };
  });
}

export function serializeProjectV1(project: Project, now: Date = new Date()): { file: ProjectFileV1; objects: Primitive[] } {
  const objects = ensureObjectUids(project.objects);
  const selected = objects.find(object => object.id === project.selectedId);
  const metadata: ProjectFileV1['metadata'] = {
    name: project.name.trim().length > 0 ? project.name : 'Untitled Project',
    modifiedAt: now.toISOString(),
  };
  if (selected?.uid) metadata.selectedObjectID = selected.uid;
  const file: ProjectFileV1 = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    metadata,
    scene: {
      objects: objects.map(object => {
        const out: ProjectFileV1Object = {
          id: object.uid as string,
          name: object.name,
          kind: object.kind,
          position: toObject(object.position),
          rotation: toObject(object.rotation),
          scale: toObject(object.scale),
          visible: object.visible,
          color: object.color,
        };
        if (object.mesh) out.mesh = object.mesh;
        if (object.modifiers) out.modifiers = object.modifiers;
        if (object.materialSlots) out.materialSlots = object.materialSlots;
        if (object.faceMaterials) out.faceMaterials = object.faceMaterials;
        if (object.uvLayers) out.uvLayers = object.uvLayers;
        return out;
      }),
      ...(project.materials?.length ? { materials: project.materials } : {}),
      ...(project.textures?.length ? { textures: project.textures } : {}),
    },
  };
  return { file, objects };
}

export function isProjectFileV1(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.format !== PROJECT_FORMAT || value.version !== PROJECT_VERSION) return false;
  if (!isRecord(value.scene) || !Array.isArray(value.scene.objects)) return false;
  if (value.metadata !== undefined && !isRecord(value.metadata)) return false;
  return true;
}

function parseV1(value: Record<string, unknown>): Project {
  const scene = value.scene as Record<string, unknown>;
  const rawObjects = scene.objects as unknown[];
  if (rawObjects.length > 10_000) throw new Error('Project exceeds the supported object limit');
  const rawMaterials = scene.materials ?? [];
  if (!isMaterialArray(rawMaterials)) throw new Error('Invalid materials');
  const rawTextures = scene.textures ?? [];
  if (!isTextureArray(rawTextures)) throw new Error('Invalid texture assets');
  const materials = rawMaterials;
  const textures = rawTextures;
  const materialIds = new Set(materials.map(material => material.id));
  const seen = new Set<string>();
  const objects: Primitive[] = rawObjects.map((raw, index) => {
    if (!isRecord(raw)) throw new Error('Invalid object');
    if (!isUuid(raw.id)) throw new Error('Object id must be a UUID');
    const uid = raw.id.toUpperCase();
    if (seen.has(uid)) throw new Error('Duplicate object id');
    seen.add(uid);
    if (!isValidName(raw.name)) throw new Error('Invalid object name');
    if (!isKind(raw.kind)) throw new Error('Unsupported object kind');
    if (!isVector3Object(raw.position) || !isVector3Object(raw.rotation) || !isVector3Object(raw.scale)) {
      throw new Error('Invalid transform');
    }
    const scale = raw.scale;
    if ([scale.x, scale.y, scale.z].some(component => component <= 0 || component > 100)) {
      throw new Error('Scale out of range');
    }
    if (raw.mesh !== undefined && !isEditableMesh(raw.mesh)) throw new Error('Invalid mesh');
    if (raw.modifiers !== undefined && !isModifierStack(raw.modifiers)) throw new Error('Invalid modifier stack');
    if (raw.materialSlots !== undefined && !isMaterialSlots(raw.materialSlots)) throw new Error('Invalid material slots');
    if (raw.faceMaterials !== undefined && !isFaceMaterials(raw.faceMaterials)) throw new Error('Invalid face material assignments');
    if (raw.uvLayers !== undefined && !isUvLayers(raw.uvLayers)) throw new Error('Invalid UV layers');
    const slots = (raw.materialSlots ?? []) as string[];
    if (slots.some(id => !materialIds.has(id.toUpperCase()))) throw new Error('Material slot references an unknown material');
    const assignments = Object.entries((raw.faceMaterials ?? {}) as Record<string, unknown>);
    if (assignments.some(([, slot]) => typeof slot !== 'number' || slot >= slots.length)) throw new Error('Face material slot is out of range');
    if (raw.mesh !== undefined && isEditableMesh(raw.mesh)) {
      const faceIds = new Set(raw.mesh.faceIds ?? raw.mesh.faces.map((_face, index) => index));
      if (assignments.some(([faceId]) => !faceIds.has(Number(faceId)))) throw new Error('Face material assignment references an unknown face');
    }
    const object: Primitive = {
      id: index + 1,
      uid,
      name: raw.name,
      kind: raw.kind,
      visible: typeof raw.visible === 'boolean' ? raw.visible : true,
      color: typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color) ? raw.color : '#A0A0A2',
      position: toTuple(raw.position),
      rotation: toTuple(raw.rotation),
      scale: toTuple(scale),
    };
    if (raw.mesh !== undefined) object.mesh = raw.mesh as EditableMesh;
    if (raw.modifiers !== undefined) object.modifiers = raw.modifiers as ModifierEntry[];
    if (raw.materialSlots !== undefined) object.materialSlots = slots.map(id => id.toUpperCase());
    if (raw.faceMaterials !== undefined) object.faceMaterials = Object.fromEntries(assignments.map(([faceId, slot]) => [Number(faceId), slot as number]));
    if (raw.uvLayers !== undefined) object.uvLayers = raw.uvLayers as UvLayer[];
    return object;
  });
  const metadata = isRecord(value.metadata) ? value.metadata : {};
  const selectedUid = isUuid(metadata.selectedObjectID) ? metadata.selectedObjectID.toUpperCase() : undefined;
  const selected = selectedUid ? objects.find(object => object.uid === selectedUid) : undefined;
  const name = typeof metadata.name === 'string' && metadata.name.trim().length > 0 ? metadata.name : 'Imported Project';
  return { name, objects, selectedId: selected?.id ?? objects[0]?.id ?? 0, materials, textures };
}

export type ParsedProject = { project: Project; source: 'v1' | 'legacy' };

/** Parses a triomesh-project v1 file or a legacy desktop `schemaVersion: 1` file. Throws on invalid input. */
export function parseProjectFile(value: unknown): ParsedProject {
  if (isProjectFileV1(value)) return { project: parseV1(value as Record<string, unknown>), source: 'v1' };
  if (isLegacyProject(value)) return { project: fromLegacy(value), source: 'legacy' };
  throw new Error('Invalid project');
}

export function parseProjectText(text: string): ParsedProject {
  return parseProjectFile(JSON.parse(text));
}
