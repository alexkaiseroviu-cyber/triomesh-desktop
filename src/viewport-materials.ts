import * as THREE from 'three';
import type { EditableMesh } from './engine/mesh-core.ts';
import type { MaterialDefinition, MaterialObject } from './engine/materials.ts';
import type { TextureAsset } from './engine/textures.ts';
import { generateShader } from './engine/glsl.ts';

export type ViewportMaterialObject = MaterialObject & { color?: string };
export type ViewportMaterialResult = { materials: THREE.Material[]; missingAssets: string[] };

function standardMaterial(color: string): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.42, metalness: 0.18 });
}

function applyTexture(material: THREE.MeshStandardMaterial, id: string, normal: boolean, textures: readonly TextureAsset[], loadTexture: ((id: string) => THREE.Texture | null) | undefined, missingAssets: Set<string>): void {
  if (!textures.some(asset => asset.id === id)) { missingAssets.add(id); return; }
  const texture = loadTexture?.(id) ?? null;
  if (!texture) { missingAssets.add(id); return; }
  if (normal) { material.normalMap = texture; material.normalScale = new THREE.Vector2(1, 1); }
  else material.map = texture;
  material.needsUpdate = true;
}

function graphMaterial(material: MaterialDefinition, textures: readonly TextureAsset[], loadTexture: ((id: string) => THREE.Texture | null) | undefined, missingAssets: Set<string>): THREE.ShaderMaterial {
  const generated = generateShader(material.shaderGraph);
  const uniforms: Record<string, { value: THREE.Texture }> = {};
  for (const [uniform, id] of Object.entries(generated.textures)) {
    let texture = loadTexture?.(id) ?? null;
    if (!texture || !textures.some(asset => asset.id === id)) {
      missingAssets.add(id);
      texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      texture.userData.triomeshOwned = true;
      texture.needsUpdate = true;
    }
    uniforms[uniform] = { value: texture };
  }
  const shader = new THREE.ShaderMaterial({ vertexShader: generated.vertexShader, fragmentShader: generated.fragmentShader, uniforms, transparent: true, side: THREE.DoubleSide });
  shader.name = material.name;
  return shader;
}

function isSimplePrincipledGraph(material: MaterialDefinition): boolean {
  return material.shaderGraph.nodes.length === 2 && material.shaderGraph.nodes.some(node => node.type === 'principled') && material.shaderGraph.nodes.some(node => node.type === 'materialOutput') && material.shaderGraph.connections.length === 1;
}

export function createViewportMaterials(object: ViewportMaterialObject, materials: readonly MaterialDefinition[], textures: readonly TextureAsset[] = [], loadTexture?: (id: string) => THREE.Texture | null): ViewportMaterialResult {
  const missingAssets = new Set<string>();
  const slots = object.materialSlots ?? [];
  if (!slots.length) return { materials: [standardMaterial(object.color ?? '#A0A0A2')], missingAssets: [] };
  const result = slots.map(slotId => {
    const material = materials.find(item => item.id === slotId);
    if (!material) { missingAssets.add(slotId); return standardMaterial(object.color ?? '#A0A0A2'); }
    if (!isSimplePrincipledGraph(material)) return graphMaterial(material, textures, loadTexture, missingAssets);
    const p = material.properties;
    const standard = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(p.baseColor[0], p.baseColor[1], p.baseColor[2]),
      metalness: p.metallic, roughness: p.roughness,
      emissive: new THREE.Color().setRGB(p.emissionColor[0], p.emissionColor[1], p.emissionColor[2]),
      emissiveIntensity: p.emissionStrength,
      transparent: p.alpha * p.baseColor[3] < 1, opacity: p.alpha * p.baseColor[3],
      side: p.alpha * p.baseColor[3] < 1 ? THREE.DoubleSide : THREE.FrontSide,
    });
    standard.name = material.name;
    if (p.texture) applyTexture(standard, p.texture, false, textures, loadTexture, missingAssets);
    if (p.normalTexture) applyTexture(standard, p.normalTexture, true, textures, loadTexture, missingAssets);
    return standard;
  });
  return { materials: result, missingAssets: [...missingAssets] };
}

export function applyMaterialGroups(geometry: THREE.BufferGeometry, mesh: EditableMesh, object: MaterialObject, faceSources: readonly number[], materialCount: number): void {
  geometry.clearGroups();
  if (!mesh.faces.length) return;
  const count = Math.max(1, materialCount);
  let start = 0;
  mesh.faces.forEach((face, index) => {
    const sourceFaceId = faceSources[index] ?? mesh.faceIds?.[index] ?? index;
    const requested = object.faceMaterials?.[sourceFaceId] ?? 0;
    const materialIndex = Math.max(0, Math.min(count - 1, requested));
    const indices = Math.max(0, face.length - 2) * 3;
    geometry.addGroup(start, indices, materialIndex);
    start += indices;
  });
}

export function disposeViewportMaterial(material: THREE.Material | THREE.Material[]): void {
  const dispose = (item: THREE.Material) => {
    if (item instanceof THREE.ShaderMaterial) {
      for (const uniform of Object.values(item.uniforms)) {
        const texture = uniform.value as THREE.Texture | undefined;
        if (texture?.userData.triomeshOwned) texture.dispose();
      }
    }
    item.dispose();
  };
  if (Array.isArray(material)) material.forEach(dispose);
  else dispose(material);
}
