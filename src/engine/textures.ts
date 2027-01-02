import type { MaterialDefinition } from './materials.ts';

export type TextureFormat = 'png' | 'jpeg' | 'webp' | 'gif' | 'bmp';
export type TextureAsset = {
  id: string;
  name: string;
  uri: string;
  format: TextureFormat;
  size?: number;
  width?: number;
  height?: number;
};

const FORMATS: Record<string, TextureFormat> = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp', '.gif': 'gif', '.bmp': 'bmp' };
const MAX_TEXTURE_BYTES = 20 * 1024 * 1024;

function makeUuid(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID().toUpperCase();
  return `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, '0').slice(-12)}`;
}

function formatForPath(path: string): TextureFormat {
  const extension = path.slice(path.lastIndexOf('.')).toLowerCase();
  const format = FORMATS[extension];
  if (!format) throw new Error(`Unsupported texture format: ${extension || 'none'}`);
  return format;
}

export function resolveTextureReference(reference: string): string {
  if (typeof reference !== 'string' || !reference || reference.length > 1024) throw new Error('Invalid texture reference');
  if (reference.includes('\0') || reference.includes('\\') || /[\x00-\x1f]/.test(reference)) throw new Error('Texture reference contains unsafe characters');
  if (reference.startsWith('/') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(reference)) throw new Error('Texture reference must be relative');
  const segments = reference.split('/');
  const normalized: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === '.') continue;
    if (segment === '..') throw new Error('Texture reference cannot traverse parent directories');
    normalized.push(segment);
  }
  if (!normalized.length) throw new Error('Texture reference is empty');
  const result = normalized.join('/');
  formatForPath(result);
  return result;
}

export function createTextureAsset(name: string, uri: string): TextureAsset {
  if (typeof name !== 'string' || !name.trim() || name.length > 128) throw new Error('Invalid texture name');
  const normalized = resolveTextureReference(uri);
  const asset: TextureAsset = { id: makeUuid(), name: name.trim(), uri: normalized, format: formatForPath(normalized) };
  validateTextureAsset(asset);
  return asset;
}

export function validateTextureAsset(asset: TextureAsset): void {
  if (!asset || typeof asset.id !== 'string' || !asset.id || asset.id.length > 128) throw new Error('Invalid texture asset ID');
  if (typeof asset.name !== 'string' || !asset.name.trim() || asset.name.length > 128) throw new Error('Invalid texture asset name');
  if (typeof asset.uri !== 'string') throw new Error('Invalid texture asset URI');
  const uri = resolveTextureReference(asset.uri);
  if (uri !== asset.uri) throw new Error('Texture asset URI must be normalized');
  if (asset.format !== formatForPath(uri)) throw new Error('Texture asset format does not match its URI');
  if (asset.size !== undefined && (!Number.isSafeInteger(asset.size) || asset.size < 0 || asset.size > MAX_TEXTURE_BYTES)) throw new Error('Texture asset size is out of range');
  for (const dimension of [asset.width, asset.height]) if (dimension !== undefined && (!Number.isSafeInteger(dimension) || dimension <= 0 || dimension > 16384)) throw new Error('Texture dimensions are out of range');
}

export function findTextureAsset(assets: readonly TextureAsset[], id: string): TextureAsset {
  const asset = assets.find(item => item.id === id);
  if (!asset) throw new Error(`Missing texture asset: ${id}`);
  validateTextureAsset(asset);
  return asset;
}

export function validateTextureBytes(bytes: Uint8Array): TextureFormat {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new Error('Texture file is empty');
  if (bytes.length > MAX_TEXTURE_BYTES) throw new Error('Texture file exceeds the 20 MB limit');
  const starts = (signature: number[]) => signature.every((value, index) => bytes[index] === value);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (starts([0xff, 0xd8, 0xff])) return 'jpeg';
  if (starts([0x47, 0x49, 0x46, 0x38])) return 'gif';
  if (starts([0x52, 0x49, 0x46, 0x46]) && bytes.length >= 12 && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'webp';
  if (starts([0x42, 0x4d])) return 'bmp';
  throw new Error('Unsupported or corrupted texture data');
}

export function materialTextureReferences(material: MaterialDefinition): string[] {
  const references = new Set<string>();
  if (material.properties.texture) references.add(material.properties.texture);
  if (material.properties.normalTexture) references.add(material.properties.normalTexture);
  for (const node of material.shaderGraph.nodes) if (node.type === 'imageTexture' && node.image) references.add(node.image);
  return [...references];
}
