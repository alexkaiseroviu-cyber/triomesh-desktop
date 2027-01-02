import type { EditableMesh } from './mesh-core.ts';
import {
  createShaderGraph,
  validateShaderGraph,
  type Color,
  type ShaderGraph,
} from './shader.ts';

export type MaterialProperties = {
  baseColor: Color;
  metallic: number;
  roughness: number;
  specular: number;
  emissionColor: Color;
  emissionStrength: number;
  alpha: number;
  texture?: string;
  normalTexture?: string;
};
export type MaterialDefinition = {
  id: string;
  name: string;
  properties: MaterialProperties;
  shaderGraph: ShaderGraph;
};
export type MaterialObject = {
  mesh?: EditableMesh;
  materialSlots?: string[];
  faceMaterials?: Record<number, number>;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function makeUuid(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID().toUpperCase();
  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') cryptoApi.getRandomValues(bytes);
  else for (let index = 0; index < 16; index++) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }
function validColor(value: unknown): value is Color {
  return Array.isArray(value) && value.length === 4 && value.every(component => finite(component) && component >= 0 && component <= 1);
}
function validName(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0 && value.length <= 128; }
function cloneGraph(graph: ShaderGraph): ShaderGraph { return JSON.parse(JSON.stringify(graph)) as ShaderGraph; }

function syncPrincipled(graph: ShaderGraph, properties: MaterialProperties): ShaderGraph {
  return {
    ...graph,
    nodes: graph.nodes.map(node => node.type === 'principled' ? {
      ...node,
      inputs: {
        ...node.inputs,
        'Base Color': [...properties.baseColor],
        Metallic: properties.metallic,
        Roughness: properties.roughness,
        Specular: properties.specular,
        'Emission Color': [...properties.emissionColor],
        'Emission Strength': properties.emissionStrength,
        Alpha: properties.alpha,
      },
    } : node),
  };
}

export function validateMaterial(material: MaterialDefinition): void {
  if (!material || typeof material.id !== 'string' || !UUID_PATTERN.test(material.id)) throw new Error('Material ID must be a UUID');
  if (!validName(material.name)) throw new Error('Invalid material name');
  const p = material.properties;
  if (!p || !validColor(p.baseColor) || !validColor(p.emissionColor)) throw new Error('Material colors must be RGBA values from 0 to 1');
  for (const [name, value, max] of [['metallic', p.metallic, 1], ['roughness', p.roughness, 1], ['specular', p.specular, 1], ['alpha', p.alpha, 1], ['emissionStrength', p.emissionStrength, 1000]] as const) {
    if (!finite(value) || value < 0 || value > max) throw new Error(`Material ${name} is out of range`);
  }
  if (p.texture !== undefined && (typeof p.texture !== 'string' || !p.texture || p.texture.length > 1024)) throw new Error('Invalid material texture reference');
  if (p.normalTexture !== undefined && (typeof p.normalTexture !== 'string' || !p.normalTexture || p.normalTexture.length > 1024)) throw new Error('Invalid normal texture reference');
  validateShaderGraph(material.shaderGraph);
}

export function createMaterial(name = 'Material', id = makeUuid()): MaterialDefinition {
  if (!validName(name)) throw new Error('Invalid material name');
  if (!UUID_PATTERN.test(id)) throw new Error('Material ID must be a UUID');
  const properties: MaterialProperties = {
    baseColor: [0.8, 0.8, 0.8, 1], metallic: 0, roughness: 0.5, specular: 0.5,
    emissionColor: [0, 0, 0, 1], emissionStrength: 0, alpha: 1,
  };
  const material: MaterialDefinition = { id: id.toUpperCase(), name: name.trim(), properties, shaderGraph: createShaderGraph() };
  material.shaderGraph = syncPrincipled(material.shaderGraph, properties);
  validateMaterial(material);
  return material;
}

export function duplicateMaterial(material: MaterialDefinition, name = `${material.name} copy`): MaterialDefinition {
  validateMaterial(material);
  const copy: MaterialDefinition = { id: makeUuid(), name: name.trim(), properties: JSON.parse(JSON.stringify(material.properties)) as MaterialProperties, shaderGraph: cloneGraph(material.shaderGraph) };
  validateMaterial(copy);
  return copy;
}

export function renameMaterial(material: MaterialDefinition, name: string): MaterialDefinition {
  if (!validName(name)) throw new Error('Invalid material name');
  return { ...material, name: name.trim() };
}

export function deleteMaterial(materials: readonly MaterialDefinition[], id: string): MaterialDefinition[] {
  return materials.filter(material => material.id !== id);
}

export function updateMaterialProperties(material: MaterialDefinition, patch: Partial<MaterialProperties>): MaterialDefinition {
  const properties = { ...material.properties, ...patch };
  const updated: MaterialDefinition = { ...material, properties, shaderGraph: syncPrincipled(cloneGraph(material.shaderGraph), properties) };
  validateMaterial(updated);
  return updated;
}

export function assignMaterial<T extends MaterialObject>(object: T, materialId: string): T {
  if (!UUID_PATTERN.test(materialId)) throw new Error('Material ID must be a UUID');
  const slots = object.materialSlots ?? [];
  if (slots.includes(materialId)) return object;
  return { ...object, materialSlots: [...slots, materialId] };
}

export function removeMaterial<T extends MaterialObject>(object: T, materialId: string): T {
  const slots = object.materialSlots ?? [];
  const index = slots.indexOf(materialId);
  if (index < 0) return object;
  const nextSlots = slots.filter((_slot, slotIndex) => slotIndex !== index);
  const faceMaterials: Record<number, number> = {};
  for (const [faceId, slot] of Object.entries(object.faceMaterials ?? {})) {
    const numericFace = Number(faceId), numericSlot = Number(slot);
    if (numericSlot === index) continue;
    faceMaterials[numericFace] = numericSlot > index ? numericSlot - 1 : numericSlot;
  }
  return { ...object, materialSlots: nextSlots, faceMaterials };
}

export function assignMaterialToFaces<T extends MaterialObject>(object: T, faceIds: Iterable<number>, slotIndex: number): T {
  const slots = object.materialSlots ?? [];
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= slots.length) throw new Error('Material slot does not exist');
  if (!object.mesh) throw new Error('An editable mesh is required for face material assignment');
  const known = new Set(object.mesh.faceIds ?? object.mesh.faces.map((_face, index) => index));
  const faceMaterials = { ...(object.faceMaterials ?? {}) };
  for (const faceId of faceIds) {
    if (!known.has(faceId)) throw new Error(`Face does not exist: ${faceId}`);
    faceMaterials[faceId] = slotIndex;
  }
  return { ...object, faceMaterials };
}

export function reorderMaterialSlots<T extends MaterialObject>(object: T, from: number, to: number): T {
  const slots = [...(object.materialSlots ?? [])];
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= slots.length || to >= slots.length) throw new Error('Material slot index is out of range');
  const [moved] = slots.splice(from, 1);
  slots.splice(to, 0, moved);
  const oldSlots = object.materialSlots ?? [];
  const faceMaterials: Record<number, number> = {};
  for (const [faceId, slot] of Object.entries(object.faceMaterials ?? {})) {
    const oldIndex = Number(slot);
    const materialId = oldSlots[oldIndex];
    faceMaterials[Number(faceId)] = slots.indexOf(materialId);
  }
  return { ...object, materialSlots: slots, faceMaterials };
}

export function remapFaceMaterials<T extends MaterialObject>(object: T, faceSources: readonly number[], newFaceIds: readonly number[]): T {
  const previous = object.faceMaterials ?? {}, faceMaterials: Record<number, number> = {};
  faceSources.forEach((sourceFaceId, index) => {
    const assignment = previous[sourceFaceId], newFaceId = newFaceIds[index];
    if (assignment !== undefined && newFaceId !== undefined) faceMaterials[newFaceId] = assignment;
  });
  return { ...object, faceMaterials };
}
