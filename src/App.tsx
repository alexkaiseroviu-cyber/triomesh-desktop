import { useCallback, useEffect, useRef, useState } from 'react';
import { createCubeMesh, extrudeFace, insetFace, bevelFace, buildTopology, type EditableMesh } from './engine/mesh-core';
import { triangulateConcaveMesh } from './engine/mesh-editing';
import { createModifier, evaluateModifierStack, updateModifier, type ModifierType } from './engine/modifiers';
import { assignMaterial, assignMaterialToFaces, createMaterial, deleteMaterial, duplicateMaterial, remapFaceMaterials, removeMaterial, reorderMaterialSlots, renameMaterial, updateMaterialProperties, type MaterialDefinition, type MaterialProperties } from './engine/materials';
import { MaterialsWorkspace } from './MaterialsWorkspace';
import { ShaderEditor } from './ShaderEditor';
import { UvWorkspace } from './UvWorkspace';
import type { ShaderGraph } from './engine/shader';
import type { UvLayer } from './engine/uv';
import { createTextureAsset, validateTextureBytes, type TextureAsset } from './engine/textures';
import { applyMaterialGroups, createViewportMaterials, disposeViewportMaterial } from './viewport-materials';
import * as THREE from 'three';
import { emitFeedback, readFeedbackPreferences, saveFeedbackPreferences, type FeedbackPreferences } from './feedback';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { Circle, Cone, Cuboid, Eye, EyeOff, Grid3X3, Layers3, Maximize2, Move3D, Plus, Rotate3D, Search, Settings2, SlidersHorizontal, Sparkles, Undo2, Redo2, MousePointer2, Hand, Magnet, ChevronDown, PanelLeftClose, PanelRightClose, Camera, Save, Menu, Download } from 'lucide-react';

import {
  PROJECT_FILE_EXTENSION, ensureObjectUids, parseProjectText, serializeProjectV1,
  type Primitive, type Project, type Vector3Tuple,
} from './project-format';

const initialObjects: Primitive[] = [{ id: 1, name: 'Cube', kind: 'box', visible: true, color: '#A0A0A2', position: [0, 0.76, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }];
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const STORAGE_KEY = 'triomesh.project.v1';

type DesktopBridge = {
  saveProject: (text: string) => Promise<string | null>;
  openProject: () => Promise<{ text: string; path: string } | null>;
  importTexture: () => Promise<{ id: string; name: string; uri: string; format: 'png' | 'jpeg' | 'webp' | 'gif' | 'bmp'; size: number; dataUrl: string } | null>;
  resolveTexture: (uri: string) => Promise<string>;
};
const desktopBridge = (): DesktopBridge | null => (window as unknown as { triomeshDesktop?: DesktopBridge }).triomeshDesktop ?? null;

function readProject(): Project | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return parseProjectText(raw).project;
  } catch { return null; }
}

function editableGeometry(mesh: EditableMesh, uvLayer?: UvLayer): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const indices = triangulateConcaveMesh(mesh);
  const indexFaces: number[] = [];
  mesh.faces.forEach((face, faceIndex) => { for (let index = 0; index < (face.length - 2) * 3; index++) indexFaces.push(faceIndex); });
  const uvByCorner = new Map<string, [number, number]>();
  if (uvLayer && uvLayer.faces.length === mesh.faces.length) {
    uvLayer.faces.forEach((uvFace, faceIndex) => {
      const meshFace = mesh.faces[faceIndex];
      uvFace.forEach((coordinateIndex, corner) => {
        const coordinate = uvLayer.coordinates[coordinateIndex];
        const sourceVertexId = mesh.vertexIds?.[meshFace[corner]] ?? meshFace[corner];
        if (coordinate.sourceVertexId === sourceVertexId) uvByCorner.set(`${faceIndex}:${meshFace[corner]}`, coordinate.uv);
      });
    });
  }
  const positions: number[] = [], uvs: number[] = [], triangleFaces: number[] = [];
  indices.forEach((vertexIndex, triangleIndex) => {
    positions.push(...mesh.vertices[vertexIndex]);
    const faceIndex = indexFaces[triangleIndex];
    const uv = uvByCorner.get(`${faceIndex}:${vertexIndex}`) ?? [0, 0];
    uvs.push(...uv); triangleFaces.push(faceIndex);
  });
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  geometry.userData.triangleFaces = triangleFaces; geometry.userData.meshSignature = JSON.stringify(mesh);
  return geometry;
}

function Viewport({ objects, materials, textures, textureDataUrls, shadingMode, onSelect, selectedId, tool, snapEnabled, onTransform, onTransformStart, onTransformEnd, editMode, selectedFace, onSelectFace, elementMode, selectedElementId, onSelectElement }: {
  objects: Primitive[]; materials: MaterialDefinition[]; textures: TextureAsset[]; textureDataUrls: Record<string, string>; shadingMode: 'solid' | 'material' | 'rendered'; onSelect: (id: number) => void; selectedId: number; tool: string; snapEnabled: boolean;
  onTransform: (id: number, position: Vector3Tuple, rotation: Vector3Tuple, scale: Vector3Tuple) => void;
  onTransformStart: () => void; onTransformEnd: () => void; editMode: boolean; selectedFace: number; onSelectFace: (face: number) => void;
  elementMode: 'vertex' | 'edge' | 'face'; selectedElementId: number | null; onSelectElement: (id: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [viewportError, setViewportError] = useState<string | null>(null);
  const [assetWarning, setAssetWarning] = useState<string | null>(null);
  const runtime = useRef<{ scene: THREE.Scene; camera: THREE.PerspectiveCamera; renderer: THREE.WebGLRenderer; orbit: OrbitControls; gizmo: TransformControls; meshes: Map<number, THREE.Mesh>; textureCache: Map<string, THREE.Texture>; faceOutline: THREE.Line | null; selectionOutline: THREE.BoxHelper | null; frame: number } | null>(null);
  const callbacks = useRef({ onSelect, onTransform, onTransformStart, onTransformEnd, onSelectFace, onSelectElement, editMode, tool, elementMode, objects, selectedId });
  callbacks.current = { onSelect, onTransform, onTransformStart, onTransformEnd, onSelectFace, onSelectElement, editMode, tool, elementMode, objects, selectedId };

  useEffect(() => {
    if (!host.current) return;
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#000000');
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100); camera.position.set(5, 4, 7);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setViewportError('3D rendering is unavailable in this environment. Enable WebGL or open TRIOMESH in a supported browser.');
      return;
    }
    setViewportError(null);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    host.current.appendChild(renderer.domElement);
    const orbit = new OrbitControls(camera, renderer.domElement); orbit.enableDamping = true; orbit.target.set(0, 0.6, 0);
    scene.add(new THREE.HemisphereLight(0xcbd8ea, 0x343b45, 2));
    const key = new THREE.DirectionalLight(0xffffff, 3); key.position.set(4, 8, 5); key.castShadow = true; scene.add(key);
    const grid = new THREE.GridHelper(20, 40, '#3E4044', '#3E4044'); (grid.material as THREE.Material).transparent = true; (grid.material as THREE.Material).opacity = 0.72; scene.add(grid);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: '#3E4044', roughness: 1, metalness: 0 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -0.015; floor.receiveShadow = true; scene.add(floor);
    const axes = new THREE.AxesHelper(1.5); (axes.material as THREE.Material[]).forEach((material, index) => { (material as THREE.LineBasicMaterial).color.set(['#CE7474', '#74BC66', '#4678B7'][index]); }); axes.position.set(-4.7, 0.01, -4.7); scene.add(axes);
    const meshes = new Map<number, THREE.Mesh>();
    let faceOutline: THREE.Line | null = null;
    let selectionOutline: THREE.BoxHelper | null = null;
    const gizmo = new TransformControls(camera, renderer.domElement);
    scene.add(gizmo.getHelper());
    gizmo.addEventListener('dragging-changed', event => {
      orbit.enabled = !event.value;
      if (event.value) callbacks.current.onTransformStart();
      else callbacks.current.onTransformEnd();
    });
    gizmo.addEventListener('objectChange', () => {
      const object = gizmo.object as THREE.Mesh | undefined;
      if (!object) return;
      const id = Number(object.userData.id);
      callbacks.current.onTransform(id, [object.position.x, object.position.y, object.position.z],
        [object.rotation.x, object.rotation.y, object.rotation.z], [object.scale.x, object.scale.y, object.scale.z]);
    });
    const resize = () => {
      if (!host.current) return;
      const width = host.current.clientWidth, height = host.current.clientHeight;
      camera.aspect = width / Math.max(height, 1); camera.updateProjectionMatrix(); renderer.setSize(width, height);
    };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(host.current);
    window.addEventListener('resize', resize);
    resize();
    const raycaster = new THREE.Raycaster(); const pointer = new THREE.Vector2();
    let pointerStart: { id: number; x: number; y: number; button: number } | null = null;
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || gizmo.dragging) { pointerStart = null; return; }
      pointerStart = { id: event.pointerId, x: event.clientX, y: event.clientY, button: event.button };
    };
    const onPointerUp = (event: PointerEvent) => {
      const start = pointerStart;
      pointerStart = null;
      if (!start || start.id !== event.pointerId || start.button !== 0 || gizmo.dragging || callbacks.current.tool === 'Hand') return;
      // OrbitControls uses pointer movement for camera navigation. Only a short
      // primary-pointer tap is an object/face selection.
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects([...meshes.values()]);
      if (callbacks.current.editMode) {
        const active = callbacks.current.objects.find(item => item.id === callbacks.current.selectedId);
        const editable = active?.mesh, activeMesh = meshes.get(callbacks.current.selectedId);
        if (!editable || !activeMesh) return;
        const projectPoint = (vertex: readonly [number, number, number]) => { const point = new THREE.Vector3(...vertex).applyMatrix4(activeMesh.matrixWorld).project(camera); return { x: (point.x * 0.5 + 0.5) * rect.width, y: (-point.y * 0.5 + 0.5) * rect.height }; };
        const px = event.clientX - rect.left, py = event.clientY - rect.top;
        if (callbacks.current.elementMode === 'face') {
          const faceHit = hits.find(hit => hit.object === activeMesh && Number.isInteger(hit.faceIndex));
          if (faceHit) { callbacks.current.onSelectFace(((activeMesh.geometry as THREE.BufferGeometry).userData.triangleFaces?.[faceHit.faceIndex!] ?? 0)); emitFeedback('selection'); }
          return;
        }
        let nearestId: number | null = null, nearestDistance = callbacks.current.elementMode === 'vertex' ? 16 : 12;
        if (callbacks.current.elementMode === 'vertex') {
          const ids = editable.vertexIds ?? editable.vertices.map((_v, index) => index + 1);
          editable.vertices.forEach((vertex, index) => { const point = projectPoint(vertex), distance = Math.hypot(point.x - px, point.y - py); if (distance < nearestDistance) { nearestDistance = distance; nearestId = ids[index]; } });
        } else {
          const topology = buildTopology(editable), indexById = new Map((editable.vertexIds ?? []).map((id, index) => [id, index]));
          topology.edges.forEach(edge => { const ai = indexById.get(edge.vertexIds[0]), bi = indexById.get(edge.vertexIds[1]); if (ai === undefined || bi === undefined) return; const a = projectPoint(editable.vertices[ai]), b = projectPoint(editable.vertices[bi]); const dx = b.x-a.x, dy=b.y-a.y, length2=dx*dx+dy*dy; const t=length2?Math.max(0,Math.min(1,((px-a.x)*dx+(py-a.y)*dy)/length2)):0; const distance=Math.hypot(px-(a.x+t*dx),py-(a.y+t*dy)); if(distance<nearestDistance){nearestDistance=distance;nearestId=edge.id;} });
        }
        if (nearestId !== null) { callbacks.current.onSelectElement(nearestId); emitFeedback('selection'); }
      } else if (hits[0]) { callbacks.current.onSelect(Number(hits[0].object.userData.id)); emitFeedback('selection'); }
    };
    const onPointerCancel = () => { pointerStart = null; };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerCancel);
    const animate = () => { orbit.update(); renderer.render(scene, camera); if (runtime.current) runtime.current.frame = requestAnimationFrame(animate); };
    runtime.current = { scene, camera, renderer, orbit, gizmo, meshes, textureCache: new Map(), faceOutline, selectionOutline, frame: requestAnimationFrame(animate) };
    return () => {
      cancelAnimationFrame(runtime.current?.frame ?? 0); observer?.disconnect(); window.removeEventListener('resize', resize); renderer.domElement.removeEventListener('pointerdown', onPointerDown); renderer.domElement.removeEventListener('pointerup', onPointerUp); renderer.domElement.removeEventListener('pointercancel', onPointerCancel);
      gizmo.detach(); gizmo.dispose(); orbit.dispose();
      // Dispose every scene-owned GPU resource, including static grid/floor/axis
      // helpers, not only object meshes. This prevents leaks on workspace remounts.
      scene.traverse(object => {
        const resource = object as THREE.Object3D & {
          geometry?: THREE.BufferGeometry;
          material?: THREE.Material | THREE.Material[];
        };
        resource.geometry?.dispose();
        if (resource.material) disposeViewportMaterial(resource.material);
      });
      runtime.current?.textureCache.forEach(texture => texture.dispose()); runtime.current?.textureCache.clear();
      renderer.dispose(); host.current?.removeChild(renderer.domElement); runtime.current = null;
    };
  }, []);

  useEffect(() => {
    const current = runtime.current; if (!current) return;
    const live = new Set(objects.map(object => object.id));
    for (const [id, mesh] of current.meshes) if (!live.has(id)) {
      current.scene.remove(mesh); mesh.geometry.dispose(); disposeViewportMaterial(mesh.material); current.meshes.delete(id);
    }
    objects.forEach(object => {
      let mesh = current.meshes.get(object.id);
      const evaluation = object.mesh && !editMode && object.modifiers?.length ? evaluateModifierStack(object.mesh, object.modifiers) : { mesh: object.mesh, faceSources: object.mesh?.faceIds ?? [] };
      const evaluatedMesh = evaluation.mesh;
      const loadTexture = (id: string): THREE.Texture | null => {
        const asset = textures.find(item => item.id === id); if (!asset) return null;
        const cacheKey = `${id}:${asset.uri}:${textureDataUrls[id] ?? ''}`;
        const cached = current.textureCache.get(cacheKey); if (cached) return cached;
        const texture = new THREE.TextureLoader().load(textureDataUrls[id] ?? asset.uri, undefined, undefined, () => setViewportError(`Texture failed to load: ${asset.uri}`));
        texture.colorSpace = THREE.SRGBColorSpace; current.textureCache.set(cacheKey, texture); return texture;
      };
      const materialSignature = JSON.stringify({ shadingMode, slots: object.materialSlots ?? [], faceMaterials: object.faceMaterials ?? {}, color: object.color, materials: shadingMode === 'solid' ? [] : materials, textures, textureDataUrls });
      const needsMaterial = !mesh || mesh.userData.materialSignature !== materialSignature;
      const materialResult = needsMaterial ? (shadingMode === 'solid' ? createViewportMaterials({ ...object, materialSlots: [] }, [], []) : createViewportMaterials(object, materials, textures, loadTexture)) : { materials: mesh ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [], missingAssets: [] };
      if (needsMaterial) setAssetWarning(materialResult.missingAssets.length ? `Missing assets: ${materialResult.missingAssets.join(', ')}` : null);
      const nextMaterial = needsMaterial ? (materialResult.materials.length === 1 ? materialResult.materials[0] : materialResult.materials) : mesh!.material;
      if (!mesh) {
        const geometry = evaluatedMesh ? editableGeometry(evaluatedMesh, object.uvLayers?.[0]?.faces.length === evaluatedMesh.faces.length ? object.uvLayers[0] : undefined) : object.kind === 'sphere' ? new THREE.SphereGeometry(0.8, 48, 32) : object.kind === 'cone' ? new THREE.ConeGeometry(0.8, 1.5, 48) : new THREE.BoxGeometry(1.5, 1.5, 1.5);
        mesh = new THREE.Mesh(geometry, nextMaterial);
        mesh.castShadow = true; mesh.userData.id = object.id; current.scene.add(mesh); current.meshes.set(object.id, mesh);
      } else if (needsMaterial) {
        disposeViewportMaterial(mesh.material); mesh.material = nextMaterial;
      }
      mesh.userData.materialSignature = materialSignature;
      const geometryChanged = !!evaluatedMesh && mesh.geometry.userData.meshSignature !== JSON.stringify(evaluatedMesh);
      if (geometryChanged) { mesh.geometry.dispose(); mesh.geometry = editableGeometry(evaluatedMesh, object.uvLayers?.[0]?.faces.length === evaluatedMesh.faces.length ? object.uvLayers[0] : undefined); }
      if (evaluatedMesh && (geometryChanged || mesh.userData.groupsSignature !== materialSignature)) {
        applyMaterialGroups(mesh.geometry, evaluatedMesh, object, evaluation.faceSources, materialResult.materials.length);
        mesh.userData.groupsSignature = materialSignature;
      } else if (!evaluatedMesh) mesh.geometry.clearGroups();
      mesh.visible = object.visible;
      mesh.position.set(...object.position); mesh.rotation.set(...object.rotation); mesh.scale.set(...object.scale);
      if (shadingMode === 'solid') {
        const standards = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        standards.forEach(material => { if (material instanceof THREE.MeshStandardMaterial) { material.color.set(object.color); material.emissive.set(object.id === selectedId && !editMode ? '#E7395E' : '#000000'); material.emissiveIntensity = object.id === selectedId && !editMode ? 0.18 : 0; } });
      }
    });
    if (current.faceOutline) { current.scene.remove(current.faceOutline); current.faceOutline.geometry.dispose(); (current.faceOutline.material as THREE.Material).dispose(); current.faceOutline = null; }
    if (current.selectionOutline) { current.scene.remove(current.selectionOutline); current.selectionOutline.geometry.dispose(); (current.selectionOutline.material as THREE.Material).dispose(); current.selectionOutline = null; }
    const selectedMesh = current.meshes.get(selectedId);
    if (!editMode && selectedMesh?.visible) { current.selectionOutline = new THREE.BoxHelper(selectedMesh, '#E7395E'); (current.selectionOutline.material as THREE.LineBasicMaterial).depthTest = false; current.selectionOutline.renderOrder = 6; current.selectionOutline.update(); current.scene.add(current.selectionOutline); }
    const activeObject = objects.find(object => object.id === selectedId);
    const activeMesh = current.meshes.get(selectedId);
    const oldOverlay = current.scene.getObjectByName('__triomesh_element_overlay__');
    if (oldOverlay) {
      current.scene.remove(oldOverlay);
      oldOverlay.traverse(item => {
        const resource = item as THREE.Object3D & { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
        resource.geometry?.dispose();
        if (resource.material) disposeViewportMaterial(resource.material);
      });
    }
    if (editMode && activeObject?.mesh && activeMesh?.visible) {
      const overlay = new THREE.Group(); overlay.name = '__triomesh_element_overlay__';
      const meshData = activeObject.mesh;
      const vertexIds = meshData.vertexIds ?? meshData.vertices.map((_v, index) => index + 1);
      const vertexPositions = meshData.vertices.flatMap(vertex => [...vertex]);
      const vertexColors = meshData.vertices.flatMap((_vertex, index) => selectedElementId === vertexIds[index] && elementMode === 'vertex' ? [0.91, 0.22, 0.37] : [0.63, 0.63, 0.66]);
      const vertexGeometry = new THREE.BufferGeometry();
      vertexGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertexPositions, 3));
      vertexGeometry.setAttribute('color', new THREE.Float32BufferAttribute(vertexColors, 3));
      const vertexPoints = new THREE.Points(vertexGeometry, new THREE.PointsMaterial({ size: 0.105, vertexColors: true, sizeAttenuation: true, depthTest: false }));
      overlay.add(vertexPoints);
      const topology = buildTopology(meshData);
      const indexById = new Map(vertexIds.map((id, index) => [id, index]));
      const edgePositions: number[] = [], edgeColors: number[] = [];
      topology.edges.forEach(edge => {
        const a = indexById.get(edge.vertexIds[0]), b = indexById.get(edge.vertexIds[1]);
        if (a === undefined || b === undefined) return;
        edgePositions.push(...meshData.vertices[a], ...meshData.vertices[b]);
        const color = selectedElementId === edge.id && elementMode === 'edge' ? [0.91, 0.22, 0.37] : [0.48, 0.49, 0.52];
        edgeColors.push(...color, ...color);
      });
      const edgeGeometry = new THREE.BufferGeometry();
      edgeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3));
      edgeGeometry.setAttribute('color', new THREE.Float32BufferAttribute(edgeColors, 3));
      overlay.add(new THREE.LineSegments(edgeGeometry, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false })));
      overlay.position.copy(activeMesh.position); overlay.rotation.copy(activeMesh.rotation); overlay.scale.copy(activeMesh.scale);
      overlay.traverse(item => { item.renderOrder = 7; });
      current.scene.add(overlay);
    }
    if (editMode && activeObject?.mesh && activeMesh?.visible && activeObject.mesh.faces[selectedFace]) {
      const face = activeObject.mesh.faces[selectedFace];
      const points = face.map(index => new THREE.Vector3(...activeObject.mesh!.vertices[index]));
      points.push(points[0].clone());
      current.faceOutline = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color: '#E7395E', depthTest: false }));
      current.faceOutline.position.copy(activeMesh.position); current.faceOutline.rotation.copy(activeMesh.rotation); current.faceOutline.scale.copy(activeMesh.scale);
      current.faceOutline.renderOrder = 5; current.scene.add(current.faceOutline);
    }
  }, [objects, materials, textures, textureDataUrls, shadingMode, selectedId, editMode, selectedFace, elementMode, selectedElementId]);

  useEffect(() => {
    const current = runtime.current; if (!current) return;
    // Hand mode pans the camera with a single pointer; other tools retain
    // the normal orbit/rotate camera gesture.
    current.orbit.mouseButtons.LEFT = tool === 'Hand' ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    current.orbit.touches.ONE = tool === 'Hand' ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    const selectedMesh = current.meshes.get(selectedId);
    if (editMode) current.gizmo.detach();
    else if (selectedMesh && tool !== 'Select' && tool !== 'Hand') {
      current.gizmo.attach(selectedMesh);
      current.gizmo.setMode(tool === 'Move' ? 'translate' : tool === 'Rotate' ? 'rotate' : 'scale');
      current.gizmo.setSpace('world');
      current.gizmo.setTranslationSnap(snapEnabled ? 0.25 : null);
      current.gizmo.setRotationSnap(snapEnabled ? Math.PI / 12 : null);
      current.gizmo.setScaleSnap(snapEnabled ? 0.1 : null);
    } else current.gizmo.detach();
  }, [selectedId, tool, snapEnabled, editMode]);

  return <div className="viewport-canvas" ref={host}>
    {viewportError && <div className="viewport-error" role="status">{viewportError}</div>}
    {assetWarning && <div className="viewport-warning" role="status">{assetWarning}</div>}
    <div className="viewport-label"><span className="live-dot" /> PERSPECTIVE <span className="label-divider" /> USER ORTHOGRAPHIC</div>
    <div className="axis-widget"><span className="axis-y">Y</span><span className="axis-x">X</span><span className="axis-z">Z</span></div>
    <div className="viewport-hint">Orbit <kbd>MMB</kbd><span>Pan <kbd>Shift + MMB</kbd></span><span>Zoom <kbd>Scroll</kbd></span></div>
  </div>;
}

export default function App() {
  const [project, setProject] = useState<Project>(() => readProject() ?? { name: 'Untitled Project', objects: initialObjects, selectedId: 1 });
  const [objects, setObjects] = useState<Primitive[]>(project.objects);
  const [materials, setMaterials] = useState<MaterialDefinition[]>(() => project.materials?.length ? project.materials : [createMaterial('Default Material')]);
  const [textures, setTextures] = useState<TextureAsset[]>(() => project.textures ?? []);
  const [textureDataUrls, setTextureDataUrls] = useState<Record<string, string>>({});
  const projectPath = useRef<string | null>(null);
  const [selectedMaterialId, setSelectedMaterialId] = useState(() => materials[0]?.id ?? '');
  const [workspace, setWorkspace] = useState<'modeling' | 'materials' | 'uv' | 'shader'>('modeling');
  const [shadingMode, setShadingMode] = useState<'solid' | 'material' | 'rendered'>('solid');
  const [selectedId, setSelectedId] = useState(project.selectedId);
  const [tool, setTool] = useState('Select');
  const [editMode, setEditMode] = useState(false);
  const [selectedFace, setSelectedFace] = useState(0);
  const [elementMode, setElementMode] = useState<'vertex' | 'edge' | 'face'>('face');
  const [selectedElementId, setSelectedElementId] = useState<number | null>(null);
  const [snapEnabled, setSnapEnabled] = useState(false);
  const [outlinerQuery, setOutlinerQuery] = useState('');
  const [showOutliner, setShowOutliner] = useState(true);
  const [showInspector, setShowInspector] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<'properties' | 'modifiers'>('properties');
  const [mobilePanel, setMobilePanel] = useState<'none' | 'scene' | 'properties'>('none');
  const [saveState, setSaveState] = useState('All changes saved');
  const [feedbackSettings, setFeedbackSettings] = useState<FeedbackPreferences>(() => readFeedbackPreferences());
  const [showFeedbackSettings, setShowFeedbackSettings] = useState(false);
  const updateFeedbackSettings = (patch: Partial<FeedbackPreferences>) => setFeedbackSettings(current => saveFeedbackPreferences({ ...current, ...patch }));
  type HistorySnapshot = { objects: Primitive[]; selectedId: number; materials: MaterialDefinition[]; textures: TextureAsset[] };
  const history = useRef<{ past: HistorySnapshot[]; future: HistorySnapshot[] }>({ past: [], future: [] });
  const dragSnapshot = useRef(false);
  const selected = objects.find(object => object.id === selectedId) ?? objects[0];

  const snapshot = useCallback(() => ({ objects: clone(objects), selectedId, materials: clone(materials), textures: clone(textures) }), [objects, selectedId, materials, textures]);
  const recordHistory = useCallback(() => {
    history.current.past.push(snapshot());
    if (history.current.past.length > 100) history.current.past.shift();
    history.current.future = [];
  }, [snapshot]);
  const applyObjects = useCallback((next: Primitive[], nextSelected = selectedId) => {
    setObjects(next); setSelectedId(nextSelected);
  }, [selectedId]);

  const addObject = (kind: Primitive['kind']) => {
    emitFeedback('create');
    recordHistory();
    const id = Math.max(0, ...objects.map(object => object.id)) + 1;
    const baseName = kind === 'box' ? 'Cube' : kind === 'sphere' ? 'Sphere' : 'Cone';
    const name = objects.some(object => object.name === baseName) ? baseName + '.' + String(id).padStart(3, '0') : baseName;
    const next = [...objects, { id, name, kind, visible: true, color: '#A0A0A2', position: [0, 0.76, 0] as Vector3Tuple, rotation: [0, 0, 0] as Vector3Tuple, scale: [1, 1, 1] as Vector3Tuple }];
    applyObjects(next, id);
  };
  const updateObject = (id: number, patch: Partial<Primitive>) => {
    if (!objects.some(object => object.id === id)) return;
    emitFeedback(patch.visible !== undefined ? 'toggle' : 'transform');
    recordHistory();
    setObjects(items => items.map(object => object.id === id ? { ...object, ...patch } : object));
  };
  const updateSelected = (patch: Partial<Primitive>) => {
    if (selected) updateObject(selected.id, patch);
  };
  const updateVector = (key: 'position' | 'rotation' | 'scale', axis: number, value: number) => {
    if (!selected || !Number.isFinite(value)) return;
    const next = [...selected[key]] as Vector3Tuple; next[axis] = value;
    updateSelected({ [key]: next });
  };
  const ensureEditableMesh = () => {
    if (!selected) return;
    if (selected.kind !== 'box') { setSaveState('Edit Mode currently supports cube meshes.'); return; }
    if (!selected.mesh) { recordHistory(); setObjects(items => items.map(item => item.id === selected.id ? { ...item, mesh: createCubeMesh(1.5) } : item)); }
    setSelectedFace(0); setEditMode(true); emitFeedback('tool');
  };
  const applyFaceOperation = (operation: 'extrude' | 'inset' | 'bevel') => {
    if (!selected?.mesh) return;
    try {
      recordHistory();
      const nextMesh = operation === 'extrude' ? extrudeFace(selected.mesh, selectedFace, 0.35) : operation === 'inset' ? insetFace(selected.mesh, selectedFace, 0.18) : bevelFace(selected.mesh, selectedFace, 0.12, 0.08);
      setObjects(items => items.map(item => item.id === selected.id ? { ...item, mesh: nextMesh } : item));
      setSelectedFace(nextMesh.faces.length - 1); setSaveState(operation === 'extrude' ? 'Face extruded' : operation === 'inset' ? 'Face inset' : 'Face beveled'); emitFeedback('confirm');
    } catch { setSaveState('Mesh operation failed — invalid face topology'); emitFeedback('error'); }
  };

  const addModifier = (type: ModifierType) => {
    if (!selected) return;
    const baseMesh = selected.mesh ?? (selected.kind === 'box' ? createCubeMesh(1.5) : undefined);
    if (!baseMesh) { setSaveState('Modifiers require an editable mesh'); return; }
    recordHistory();
    setObjects(items => items.map(item => item.id === selected.id ? {
      ...item, mesh: item.mesh ?? baseMesh, modifiers: [...(item.modifiers ?? []), createModifier(type)],
    } : item));
    setInspectorTab('modifiers');
    setSaveState('Modifier added');
  };
  const patchModifier = (id: string, patch: Parameters<typeof updateModifier>[1]) => {
    if (!selected) return;
    recordHistory();
    setObjects(items => items.map(item => item.id === selected.id ? {
      ...item, modifiers: (item.modifiers ?? []).map(entry => entry.id === id ? updateModifier(entry, patch) : entry),
    } : item));
  };
  const removeModifier = (id: string) => {
    if (!selected) return;
    recordHistory();
    setObjects(items => items.map(item => item.id === selected.id ? { ...item, modifiers: (item.modifiers ?? []).filter(entry => entry.id !== id) } : item));
  };
  const moveModifier = (id: string, direction: -1 | 1) => {
    if (!selected) return;
    const modifiers = [...(selected.modifiers ?? [])];
    const index = modifiers.findIndex(entry => entry.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= modifiers.length) return;
    [modifiers[index], modifiers[target]] = [modifiers[target], modifiers[index]];
    recordHistory();
    setObjects(items => items.map(item => item.id === selected.id ? { ...item, modifiers } : item));
  };
  const applyAllModifiers = () => {
    if (!selected?.mesh || !selected.modifiers?.length) return;
    try {
      recordHistory();
      const result = evaluateModifierStack(selected.mesh, selected.modifiers);
      setObjects(items => items.map(item => item.id === selected.id ? {
        ...item, mesh: result.mesh, modifiers: [], faceMaterials: remapFaceMaterials(item, result.faceSources, result.mesh.faceIds ?? []).faceMaterials,
      } : item));
      setSaveState('Modifier stack applied');
    } catch { setSaveState('Modifier evaluation failed — invalid stack'); }
  };

  const handleTransform = useCallback((id: number, position: Vector3Tuple, rotation: Vector3Tuple, scale: Vector3Tuple) => {
    setObjects(items => items.map(object => object.id === id ? { ...object, position, rotation, scale } : object));
  }, []);
  const startTransform = useCallback(() => {
    if (!dragSnapshot.current) { recordHistory(); dragSnapshot.current = true; }
  }, [recordHistory]);
  const endTransform = useCallback(() => { dragSnapshot.current = false; }, []);

  const undo = useCallback(() => {
    const previous = history.current.past.pop(); if (!previous) return;
    history.current.future.push(snapshot()); applyObjects(clone(previous.objects), previous.selectedId); setMaterials(clone(previous.materials)); setTextures(clone(previous.textures)); emitFeedback('tool');
  }, [applyObjects, snapshot]);
  const redo = useCallback(() => {
    const next = history.current.future.pop(); if (!next) return;
    history.current.past.push(snapshot()); applyObjects(clone(next.objects), next.selectedId); setMaterials(clone(next.materials)); setTextures(clone(next.textures)); emitFeedback('tool');
  }, [applyObjects, snapshot]);

  useEffect(() => {
    const withUids = ensureObjectUids(objects);
    if (withUids.some((object, index) => object !== objects[index])) setObjects(withUids);
    const nextProject = { name: project.name, objects: withUids, selectedId, materials, textures };
    setProject(nextProject);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(serializeProjectV1(nextProject).file)); setSaveState('Autosaved locally'); }
    catch { setSaveState('Local storage unavailable'); }
  }, [objects, selectedId, project.name, materials, textures]);

  const saveProject = async () => {
    const payload = serializeProjectV1({ name: project.name, objects, selectedId, materials, textures }).file;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      const desktop = desktopBridge();
      if (desktop) projectPath.current = await desktop.saveProject(JSON.stringify(payload, null, 2));
      setSaveState(projectPath.current ? 'Project saved' : 'Saved on this device');
    } catch { setSaveState('Save failed — storage unavailable'); }
  };
  const exportProject = () => {
    const payload = serializeProjectV1({ name: project.name, objects, selectedId, materials, textures }).file;
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `triomesh-project.${PROJECT_FILE_EXTENSION}`; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const element = target instanceof HTMLElement ? target : null;
      // Never steal editing shortcuts or destructive keys from text fields,
      // selects, or editable content (including future inspector controls).
      const editingText = target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(element?.isContentEditable);
      if (editingText) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        event.shiftKey ? redo() : undo();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
        return;
      }
      if (event.key.toLowerCase() === 'g') { setTool('Move'); emitFeedback('tool'); }
      if (event.key.toLowerCase() === 'r') { setTool('Rotate'); emitFeedback('tool'); }
      if (event.key.toLowerCase() === 's') { setTool('Scale'); emitFeedback('tool'); }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selected) {
        event.preventDefault();
        recordHistory();
        const remaining = objects.filter(object => object.id !== selected.id);
        applyObjects(remaining, remaining[0]?.id ?? 0);
        emitFeedback('delete');
      }
      if (event.key === 'Escape') { setTool('Select'); emitFeedback('tool'); }
    };
    window.addEventListener('keydown', onKeyDown); return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo, selected, objects, recordHistory, applyObjects]);

  const importProject = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const { project: parsed } = parseProjectText(String(reader.result));
        recordHistory();
        applyObjects(parsed.objects, parsed.selectedId);
        setMaterials(parsed.materials ?? []);
        setTextures(parsed.textures ?? []);
        setSelectedMaterialId(parsed.materials?.[0]?.id ?? '');
        setProject(current => ({ ...current, name: parsed.name || 'Imported Project', materials: parsed.materials ?? [], textures: parsed.textures ?? [] }));
      } catch { setSaveState('Import failed — invalid project file'); }
    };
    reader.readAsText(file);
  };

  const openDesktopProject = async () => {
    const desktop = desktopBridge(); if (!desktop) return;
    try {
      const result = await desktop.openProject(); if (!result) return;
      const { project: parsed } = parseProjectText(result.text);
      recordHistory(); applyObjects(parsed.objects, parsed.selectedId);
      setMaterials(parsed.materials ?? []); setTextures(parsed.textures ?? []); setSelectedMaterialId(parsed.materials?.[0]?.id ?? '');
      projectPath.current = result.path;
      const urls: Record<string, string> = {};
      for (const asset of parsed.textures ?? []) { try { urls[asset.id] = await desktop.resolveTexture(asset.uri); } catch { setSaveState(`Missing texture: ${asset.uri}`); } }
      setTextureDataUrls(urls);
      setProject(current => ({ ...current, name: parsed.name, objects: parsed.objects, selectedId: parsed.selectedId, materials: parsed.materials ?? [], textures: parsed.textures ?? [] }));
    } catch { setSaveState('Project import failed — invalid project file'); }
  };

  const selectedMaterial = materials.find(material => material.id === selectedMaterialId) ?? materials[0];
  const createNewMaterial = () => {
    recordHistory();
    const material = createMaterial(`Material ${materials.length + 1}`);
    setMaterials(current => [...current, material]);
    setSelectedMaterialId(material.id);
  };
  const duplicateSelectedMaterial = () => {
    if (!selectedMaterial) return;
    recordHistory();
    const copy = duplicateMaterial(selectedMaterial);
    setMaterials(current => [...current, copy]);
    setSelectedMaterialId(copy.id);
  };
  const deleteSelectedMaterial = () => {
    if (!selectedMaterial) return;
    recordHistory();
    setObjects(current => current.map(object => removeMaterial(object, selectedMaterial.id)));
    setMaterials(current => deleteMaterial(current, selectedMaterial.id));
    setSelectedMaterialId('');
  };
  const renameSelectedMaterial = (name: string) => {
    if (!selectedMaterial || !name.trim()) return;
    recordHistory();
    setMaterials(current => current.map(material => material.id === selectedMaterial.id ? renameMaterial(material, name) : material));
  };
  const updateSelectedMaterial = (patch: Partial<MaterialProperties>) => {
    if (!selectedMaterial) return;
    recordHistory();
    setMaterials(current => current.map(material => material.id === selectedMaterial.id ? updateMaterialProperties(material, patch) : material));
  };
  const assignSelectedMaterialToObject = () => {
    if (!selected || !selectedMaterial) return;
    recordHistory();
    setObjects(current => current.map(object => object.id === selected.id ? assignMaterial(object, selectedMaterial.id) : object));
  };
  const assignSelectedMaterialToFace = () => {
    if (!selected?.mesh || !selectedMaterial) return;
    const faceId = selected.mesh.faceIds?.[selectedFace] ?? selectedFace;
    recordHistory();
    setObjects(current => current.map(object => {
      if (object.id !== selected.id) return object;
      const withSlot = assignMaterial(object, selectedMaterial.id);
      const slotIndex = withSlot.materialSlots?.indexOf(selectedMaterial.id) ?? -1;
      return slotIndex < 0 ? withSlot : assignMaterialToFaces(withSlot, [faceId], slotIndex);
    }));
  };
  const removeSelectedMaterialSlot = () => {
    if (!selected || !selectedMaterial) return;
    recordHistory();
    setObjects(current => current.map(object => object.id === selected.id ? removeMaterial(object, selectedMaterial.id) : object));
  };
  const reorderSelectedMaterialSlot = (from: number, to: number) => {
    if (!selected || to < 0 || to >= (selected.materialSlots?.length ?? 0)) return;
    recordHistory();
    setObjects(current => current.map(object => object.id === selected.id ? reorderMaterialSlots(object, from, to) : object));
  };

  const importTextures = async (files: FileList) => {
    const desktop = desktopBridge();
    for (const file of Array.from(files)) {
      try {
        if (desktop) {
          if (!projectPath.current) await saveProject();
          const result = await desktop.importTexture(); if (!result) continue;
          const asset = { ...createTextureAsset(result.name, result.uri), id: result.id };
          setTextures(current => [...current, asset]);
          setTextureDataUrls(current => ({ ...current, [asset.id]: result.dataUrl }));
        } else {
          const bytes = new Uint8Array(await file.arrayBuffer()); validateTextureBytes(bytes);
          const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
          const asset = { ...createTextureAsset(file.name, `textures/${Date.now()}-${safeName}`), size: file.size };
          const url = URL.createObjectURL(file);
          setTextures(current => [...current, asset]);
          setTextureDataUrls(current => ({ ...current, [asset.id]: url }));
        }
      } catch { setSaveState(`Texture import failed: ${file.name}`); }
    }
  };
  const assignTextureToMaterial = (assetId: string, kind: 'texture' | 'normalTexture') => {
    if (!selectedMaterial || !textures.some(asset => asset.id === assetId)) return;
    updateSelectedMaterial({ [kind]: assetId });
  };
  const removeTextureAsset = (assetId: string) => {
    setTextures(current => current.filter(asset => asset.id !== assetId));
    setTextureDataUrls(current => { const next = { ...current }; delete next[assetId]; return next; });
  };

  const updateSelectedMaterialGraph = (graph: ShaderGraph) => {
    if (!selectedMaterial) return;
    recordHistory();
    setMaterials(current => current.map(material => material.id === selectedMaterial.id ? { ...material, shaderGraph: graph } : material));
  };
  const updateSelectedUvLayers = (layers: UvLayer[]) => {
    if (!selected) return;
    recordHistory();
    setObjects(current => current.map(object => object.id === selected.id ? { ...object, uvLayers: layers } : object));
  };

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand"><div className="brand-mark"><svg viewBox="0 0 36 36" aria-hidden="true"><path d="M18 3.5 31.5 27H4.5L18 3.5Z" /><path d="m18 3.5 0 15.1 13.5 8.4M18 18.6 4.5 27" /></svg></div><span className="brand-name">TRIO<span>MESH</span></span><span className="brand-divider" /><span className="project-name" title="Project rename is not available yet">{project.name}</span></div>
      <div className="topbar-center"><span className="save-state"><span/> {saveState}</span></div>
      <div className="topbar-actions">
        <button className="icon-button" title="Undo (Ctrl/Cmd+Z)" onClick={undo} disabled={!history.current.past.length}><Undo2 size={17}/></button>
        <button className="icon-button" title="Redo (Ctrl/Cmd+Shift+Z)" onClick={redo} disabled={!history.current.future.length}><Redo2 size={17}/></button>
        <span className="top-divider"/>
        <button className="icon-button" title="Save project locally" onClick={saveProject}><Save size={16}/></button>
        <button className="icon-button" title="Export project JSON" onClick={exportProject}><Download size={16}/></button>
        {desktopBridge() && <button className="icon-button" title="Open TRIOMESH project" onClick={openDesktopProject}><Download size={16}/></button>}
        <label className="icon-button import-button" title="Import TRIOMESH project"><input type="file" accept="application/json,.json,.triomesh" onChange={event => importProject(event.target.files?.[0])}/><Download size={16}/></label>
        <button className="share-button" disabled title="Studio tools are not implemented yet"><Sparkles size={14}/> Studio tools</button><span className="avatar" aria-label="Profile">K</span>
      </div>
    </header>
    <nav className="workspace-bar"><div className="workspace-tabs">{(['Modeling','UV Editing','Materials'] as const).map(name=>{const id=name==='Modeling'?'modeling':name==='UV Editing'?'uv':'materials';return <button key={name} className={workspace===id?'workspace-tab active':'workspace-tab'} onClick={()=>setWorkspace(id)} aria-current={workspace===id?'page':undefined}>{name}</button>;})}{['Sculpt','Rig & Animate','Rendering'].map(name=><button key={name} className="workspace-tab" disabled title={name+' workspace is coming soon'}>{name}</button>)}</div><div className="workspace-right"><span className="scene-label">SCENE 01</span><button className="icon-button compact" onClick={()=>setShowOutliner(!showOutliner)} title="Toggle outliner"><PanelLeftClose size={16}/></button><button className="icon-button compact" onClick={()=>setShowInspector(!showInspector)} title="Toggle inspector"><PanelRightClose size={16}/></button></div></nav>
    <section className="work-area">
      {workspace==='shader' && selectedMaterial ? <ShaderEditor graph={selectedMaterial.shaderGraph} onChange={updateSelectedMaterialGraph} textures={textures}/> : workspace==='uv' ? <UvWorkspace object={selected} selectedFace={selectedFace} onChange={updateSelectedUvLayers} onEnsureMesh={ensureEditableMesh} textureUrl={selectedMaterial?.properties.texture ? textureDataUrls[selectedMaterial.properties.texture] : undefined}/> : workspace==='materials' ? <MaterialsWorkspace materials={materials} selectedMaterialId={selectedMaterial?.id ?? ''} onSelectMaterial={setSelectedMaterialId} onCreate={createNewMaterial} onDuplicate={duplicateSelectedMaterial} onDelete={deleteSelectedMaterial} onRename={renameSelectedMaterial} onUpdate={updateSelectedMaterial} object={selected} onAssignObject={assignSelectedMaterialToObject} onAssignFace={assignSelectedMaterialToFace} onRemoveSlot={removeSelectedMaterialSlot} onReorderSlot={reorderSelectedMaterialSlot} onOpenShader={()=>setWorkspace('shader')} textures={textures} onImportTextures={importTextures} onAssignTexture={assignTextureToMaterial} onRemoveTexture={removeTextureAsset}/> : <>
      <aside className="tool-rail">
        {[{name:'Select',icon:MousePointer2},{name:'Move',icon:Move3D},{name:'Rotate',icon:Rotate3D},{name:'Scale',icon:Maximize2},{name:'Hand',icon:Hand}].map(({name,icon:Icon})=><button key={name} className={tool===name?'rail-tool active':'rail-tool'} onClick={()=>{setTool(name);emitFeedback('tool');}} title={name}><Icon size={18}/></button>)}
        <div className="rail-separator"/><button className={snapEnabled?'rail-tool active':'rail-tool'} title={snapEnabled?'Disable transform snapping':'Enable transform snapping'} aria-pressed={snapEnabled} onClick={()=>{setSnapEnabled(value=>!value);emitFeedback('toggle');}}><Magnet size={17}/></button><button className="rail-tool" title="Viewport grid is coming soon" disabled aria-disabled="true"><Grid3X3 size={17}/></button><div className="rail-spacer"/><button className="rail-tool" title="Feedback settings" aria-label="Feedback settings" onClick={()=>{setShowFeedbackSettings(true);emitFeedback("selection");}}><Settings2 size={18}/></button>
      </aside>
      {showOutliner && <aside className="outliner panel"><div className="panel-heading"><div><Layers3 size={15}/><span>SCENE HIERARCHY</span></div><button className="small-icon" onClick={()=>addObject('box')}><Plus size={15}/></button></div><label className="outliner-search"><Search size={13}/><input type="search" aria-label="Search scene objects" placeholder="Search objects" value={outlinerQuery} onChange={event=>setOutlinerQuery(event.target.value)}/></label><div className="tree-group"><div className="tree-group-label"><ChevronDown size={13}/> SCENE COLLECTION</div>{objects.filter(object=>object.name.toLowerCase().includes(outlinerQuery.trim().toLowerCase())).map(object=><div key={object.id} className={selectedId===object.id?'object-row selected':'object-row'} onClick={()=>{setSelectedId(object.id);emitFeedback('selection');}}><span className="tree-indent"/>{object.kind==='sphere'?<Circle size={14}/>:object.kind==='cone'?<Cone size={14}/>:<Cuboid size={14}/>}<span className="object-name">{object.name}</span><button className="visibility-button" onClick={event=>{event.stopPropagation();updateObject(object.id,{visible:!object.visible});}}>{object.visible?<Eye size={13}/>:<EyeOff size={13}/>}</button></div>)}</div><div className="outliner-footer">{objects.length} OBJECT{objects.length===1?'':'S'} <span>·</span> 1 COLLECTION</div></aside>}
      <section className="viewport-region"><div className="viewport-toolbar"><div className="tool-context"><span className="context-icon"><MousePointer2 size={14}/></span><span>{tool}</span><span className="context-divider"/><span className="context-muted">Global</span></div><div className="viewport-actions">{editMode&&<><button className={elementMode==='vertex'?'viewport-action active':'viewport-action'} onClick={()=>{setElementMode('vertex');setSelectedElementId(null);}}>Vertex</button><button className={elementMode==='edge'?'viewport-action active':'viewport-action'} onClick={()=>{setElementMode('edge');setSelectedElementId(null);}}>Edge</button><button className={elementMode==='face'?'viewport-action active':'viewport-action'} onClick={()=>{setElementMode('face');setSelectedElementId(null);}}>Face</button>{elementMode==='face'&&<><button className="viewport-action active" onClick={()=>applyFaceOperation('extrude')}>Extrude</button><button className="viewport-action active" onClick={()=>applyFaceOperation('inset')}>Inset</button><button className="viewport-action active" onClick={()=>applyFaceOperation('bevel')}>Bevel</button></> }</>}<button className={shadingMode==='solid'?'viewport-action active':'viewport-action'} onClick={()=>setShadingMode('solid')}>Solid</button><button className={shadingMode==='material'?'viewport-action active':'viewport-action'} onClick={()=>setShadingMode('material')}>Material</button><button className={shadingMode==='rendered'?'viewport-action active':'viewport-action'} onClick={()=>setShadingMode('rendered')}>Rendered</button><button className="viewport-action" disabled title="Viewport grid display is coming soon" aria-disabled="true"><Grid3X3 size={14}/></button><button className="viewport-action" disabled title="Camera view is coming soon" aria-disabled="true"><Camera size={14}/></button></div></div><Viewport objects={objects} materials={materials} textures={textures} textureDataUrls={textureDataUrls} shadingMode={shadingMode} selectedId={selectedId} onSelect={setSelectedId} tool={tool} snapEnabled={snapEnabled} onTransform={handleTransform} onTransformStart={startTransform} onTransformEnd={endTransform} editMode={editMode} selectedFace={selectedFace} onSelectFace={setSelectedFace} elementMode={elementMode} selectedElementId={selectedElementId} onSelectElement={setSelectedElementId}/><div className="viewport-status"><button className="mode-switch" onClick={()=>editMode?setEditMode(false):ensureEditableMesh()}>{editMode?'EDIT MODE · Return to Object':'OBJECT MODE · Enter Edit'}</button>{editMode&&<><span className="status-sep">/</span><span>{elementMode.toUpperCase()} {selectedElementId===null?'—':'#'+selectedElementId}</span></>}<span className="status-sep">/</span><span>{objects.length} OBJECT{objects.length===1?'':'S'}</span><span className="status-spacer"/><span>TRIOMESH ENGINE <b>0.2.0</b></span></div></section>
      {showInspector && <aside className="inspector panel"><div className="inspector-tabs"><button className={inspectorTab==='properties'?'inspector-tab active':'inspector-tab'} onClick={()=>setInspectorTab('properties')} aria-current={inspectorTab==='properties'?'page':undefined}><SlidersHorizontal size={14}/> Properties</button><button className={inspectorTab==='modifiers'?'inspector-tab active':'inspector-tab'} onClick={()=>setInspectorTab('modifiers')} aria-current={inspectorTab==='modifiers'?'page':undefined}><Layers3 size={14}/> Modifiers</button></div><div className="inspector-content">
        <div className="selected-object"><div className="selected-object-icon"><Cuboid size={18}/></div><div><strong>{selected?.name ?? 'No object'}</strong><span>Mesh Object</span></div><button className="small-icon" onClick={()=>{if(!selected)return;recordHistory();applyObjects(objects.filter(object=>object.id!==selected.id),objects.find(object=>object.id!==selected.id)?.id ?? 0);emitFeedback('delete');}} title="Delete selected object"><Menu size={15}/></button></div>
        {selected && inspectorTab==='properties' && <><section className="property-section"><div className="section-title"><ChevronDown size={13}/> TRANSFORM</div>
          {([{key:'position',label:'Location',unit:''},{key:'rotation',label:'Rotation',unit:'°'},{key:'scale',label:'Scale',unit:''}] as const).map(({key,label})=><div className="property-row" key={key}><label>{label}</label><div className="triple-input">{selected[key].map((value,axis)=><span key={axis}><i>{'XYZ'[axis]}</i><input type="number" step={key==='rotation'?1:0.1} value={key==='rotation'?(value*180/Math.PI).toFixed(1):value.toFixed(3)} onChange={event=>updateVector(key,axis,key==='rotation'?Number(event.target.value)*Math.PI/180:Number(event.target.value))}/></span>)}</div></div>)}
        </section><section className="property-section"><div className="section-title"><ChevronDown size={13}/> DISPLAY</div><div className="property-row"><label>Viewport color</label><input className="color-input" type="color" value={selected.color} onChange={event=>updateSelected({color:event.target.value})}/></div><div className="property-row"><label>Visibility</label><button className={selected.visible?'toggle on':'toggle'} onClick={()=>updateSelected({visible:!selected.visible})}><span/></button></div></section><section className="property-section"><div className="section-title"><ChevronDown size={13}/> OBJECT DATA</div><div className="data-line"><span>Type</span><b>{selected.kind.toUpperCase()}</b></div><div className="data-line"><span>Scale mode</span><b>LOCAL VALUES</b></div></section></>}
        {selected && inspectorTab==='modifiers' && <section className="property-section modifier-section">
          <div className="section-title"><ChevronDown size={13}/> MODIFIER STACK</div>
          <div className="modifier-add">{([['subdivision','Subdivision'],['bevel','Bevel'],['solidify','Solidify'],['mirror','Mirror'],['array','Array']] as const).map(([type,label])=><button key={type} onClick={()=>addModifier(type)}>{label}</button>)}</div>
          {!selected.modifiers?.length && <p className="empty-state">No modifiers. Add one to evaluate it in the viewport.</p>}
          {(selected.modifiers ?? []).map((entry,index)=><div className="modifier-row" key={entry.id}>
            <div className="modifier-row-head"><strong>{entry.name}</strong><span><button onClick={()=>moveModifier(entry.id,-1)} disabled={index===0} title="Move modifier up">↑</button><button onClick={()=>moveModifier(entry.id,1)} disabled={index===(selected.modifiers?.length??0)-1} title="Move modifier down">↓</button><button onClick={()=>removeModifier(entry.id)} title="Remove modifier">×</button></span></div>
            <label className="modifier-check"><input type="checkbox" checked={entry.enabled} onChange={event=>patchModifier(entry.id,{enabled:event.target.checked})}/> Enabled</label>
            {entry.type==='subdivision' && <label>Levels<input type="number" min="1" max="4" step="1" value={entry.params.levels??1} onChange={event=>patchModifier(entry.id,{params:{levels:Number(event.target.value)}})}/></label>}
            {entry.type==='bevel' && <label>Width<input type="number" min="0.001" max="10" step="0.01" value={entry.params.width??0.05} onChange={event=>patchModifier(entry.id,{params:{width:Number(event.target.value)}})}/></label>}
            {entry.type==='solidify' && <label>Thickness<input type="number" min="-10" max="10" step="0.01" value={entry.params.thickness??0.1} onChange={event=>patchModifier(entry.id,{params:{thickness:Number(event.target.value)}})}/></label>}
            {entry.type==='mirror' && <><label>Axis<select value={entry.params.axis??'x'} onChange={event=>patchModifier(entry.id,{params:{axis:event.target.value as 'x'|'y'|'z'}})}><option value="x">X</option><option value="y">Y</option><option value="z">Z</option></select></label><label className="modifier-check"><input type="checkbox" checked={entry.params.merge??true} onChange={event=>patchModifier(entry.id,{params:{merge:event.target.checked}})}/> Merge on plane</label></>}
            {entry.type==='array' && <><label>Count<input type="number" min="1" max="1000" step="1" value={entry.params.count??2} onChange={event=>patchModifier(entry.id,{params:{count:Number(event.target.value)}})}/></label><div className="triple-input">{(entry.params.offset??[1,0,0]).map((value,axis)=><span key={axis}><i>{'XYZ'[axis]}</i><input type="number" step="0.1" value={value} onChange={event=>{const offset=[...(entry.params.offset??[1,0,0])] as Vector3Tuple;offset[axis]=Number(event.target.value);patchModifier(entry.id,{params:{offset}});}}/></span>)}</div></>}
          </div>)}
          <button className="apply-modifiers" onClick={applyAllModifiers} disabled={!selected.modifiers?.length}>Apply all modifiers</button>
        </section>}
      </div></aside>}
      </>}
    </section>
    <footer className="bottom-bar"><div className="bottom-left"><span className="mode-pill">EDITABLE WORKSPACE</span><span>Scene Collection</span></div><div className="bottom-center"><button onClick={()=>addObject('box')}><Plus size={14}/> Add Cube</button><button onClick={()=>addObject('sphere')}><Circle size={13}/> Sphere</button><button onClick={()=>addObject('cone')}><Cone size={13}/> Cone</button></div><div className="bottom-right"><span>Ready</span><span className="bottom-sep"/><span>30 FPS target</span></div></footer>
    <nav className="mobile-nav"><button onClick={()=>{setMobilePanel('scene');emitFeedback('selection')}}><Layers3 size={18}/>Scene</button><button className="mobile-add" onClick={()=>addObject('box')}><Plus size={19}/></button><button onClick={()=>{setMobilePanel('properties');emitFeedback('selection')}}><SlidersHorizontal size={18}/>Properties</button></nav>
    {showFeedbackSettings && <div className="feedback-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)setShowFeedbackSettings(false);}}>
      <section className="feedback-dialog" role="dialog" aria-modal="true" aria-labelledby="feedback-title">
        <div className="feedback-dialog-head"><div><span className="feedback-eyebrow">PREFERENCES</span><h2 id="feedback-title">Interaction feedback</h2></div><button className="feedback-close" onClick={()=>setShowFeedbackSettings(false)} aria-label="Close feedback settings">×</button></div>
        <div className="feedback-setting"><div><strong>Haptic feedback</strong><span>Native iOS/Android haptics; browser vibration on web</span></div><button className={feedbackSettings.hapticsEnabled?'toggle on':'toggle'} role="switch" aria-checked={feedbackSettings.hapticsEnabled} onClick={()=>{updateFeedbackSettings({hapticsEnabled:!feedbackSettings.hapticsEnabled});emitFeedback('toggle');}}><span/></button></div>
        <label className="feedback-range"><span>Haptic intensity <b>{Math.round(feedbackSettings.hapticIntensity*100)}%</b></span><input type="range" min="0" max="1" step="0.05" value={feedbackSettings.hapticIntensity} onChange={event=>updateFeedbackSettings({hapticIntensity:Number(event.target.value)})} disabled={!feedbackSettings.hapticsEnabled}/></label>
        <div className="feedback-setting"><div><strong>System sound effects</strong><span>Procedural UI tones; no external audio files</span></div><button className={feedbackSettings.soundsEnabled?'toggle on':'toggle'} role="switch" aria-checked={feedbackSettings.soundsEnabled} onClick={()=>{updateFeedbackSettings({soundsEnabled:!feedbackSettings.soundsEnabled});emitFeedback('toggle');}}><span/></button></div>
        <label className="feedback-range"><span>Sound volume <b>{Math.round(feedbackSettings.soundVolume*100)}%</b></span><input type="range" min="0" max="1" step="0.05" value={feedbackSettings.soundVolume} onChange={event=>updateFeedbackSettings({soundVolume:Number(event.target.value)})} disabled={!feedbackSettings.soundsEnabled}/></label>
        <div className="feedback-dialog-foot"><span>Settings save automatically on this device</span><button onClick={()=>{emitFeedback('confirm');setShowFeedbackSettings(false);}}>Done</button></div>
      </section>
    </div>}
    {mobilePanel!=='none'&&<div className="mobile-sheet"><div className="sheet-head"><strong>{mobilePanel==='scene'?'Scene hierarchy':'Object properties'}</strong><button onClick={()=>setMobilePanel('none')}>Close</button></div>{mobilePanel==='scene'?objects.map(object=><button className="sheet-row" key={object.id} onClick={()=>{setSelectedId(object.id);setMobilePanel('none');emitFeedback('selection')}}>{object.name}</button>):selected?<div className="sheet-row">{selected.name} · {selected.kind} · Location {selected.position.map(value=>value.toFixed(2)).join(', ')}</div>:<div className="sheet-row">No object selected</div>}</div>}
  </main>;
}
