import { useEffect, useMemo, useState } from 'react';
import { detectUvBoundaries, detectUvOverlaps, findUvIslands, projectUv, transformUvSelection, type UvLayer, type UvProjection } from './engine/uv.ts';
import type { Primitive } from './project-format.ts';

const projections: { id: UvProjection; label: string }[] = [
  { id: 'smart', label: 'Smart' }, { id: 'cube', label: 'Cube' }, { id: 'planar', label: 'Planar' },
  { id: 'cylindrical', label: 'Cylindrical' }, { id: 'spherical', label: 'Spherical' }, { id: 'unwrap', label: 'Unwrap' },
];

export function UvWorkspace({ object, selectedFace, onChange, onEnsureMesh, textureUrl }: {
  object?: Primitive;
  selectedFace: number;
  onChange: (layers: UvLayer[]) => void;
  onEnsureMesh: () => void;
  textureUrl?: string;
}) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [mode, setMode] = useState<'vertex' | 'edge' | 'face' | 'island'>('face');
  const [projection, setProjection] = useState<UvProjection>('smart');
  const [translate, setTranslate] = useState<[number, number]>([0, 0]);
  const [rotation, setRotation] = useState(0);
  const [scale, setScale] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<[number, number]>([0, 0]);
  const layer = object?.uvLayers?.[0];
  const islands = useMemo(() => layer ? findUvIslands(layer) : [], [layer]);
  const overlaps = useMemo(() => layer ? detectUvOverlaps(layer) : [], [layer]);
  const boundaries = useMemo(() => layer ? detectUvBoundaries(layer) : [], [layer]);
  useEffect(() => {
    if (!object?.mesh || !layer) return;
    const faceIndex = object.mesh.faceIds?.[selectedFace] ?? selectedFace;
    const facePosition = object.mesh.faces.findIndex((_face, index) => (object.mesh?.faceIds?.[index] ?? index) === faceIndex);
    const uvFace = layer.faces[facePosition]; if (uvFace) setSelected(new Set(uvFace));
  }, [object?.id, selectedFace]);
  const updateLayer = (next: UvLayer) => onChange(object?.uvLayers ? object.uvLayers.map((item, index) => index === 0 ? next : item) : [next]);
  const selectFace = (index: number) => {
    if (!layer) return;
    if (mode === 'island') { const island = islands.find(faces => faces.includes(index)); if (island) setSelected(new Set(island.flatMap(face => layer.faces[face]))); }
    else setSelected(new Set(layer.faces[index]));
  };
  const applyTransform = () => {
    if (!layer || !selected.size) return;
    try { updateLayer(transformUvSelection(layer, selected, { translate, rotate: rotation * Math.PI / 180, scale })); } catch { setSelected(new Set()); }
  };
  if (!object?.mesh) return <section className="uv-workspace empty-state"><h2>UV Editing</h2><p>Select an object with an editable mesh, or create a cube mesh first.</p><button onClick={onEnsureMesh}>Create cube mesh</button></section>;
  return <section className="uv-workspace" aria-label="UV editing workspace">
    <aside className="uv-tools panel">
      <div className="panel-heading"><div><span>UV TOOLS</span></div></div>
      <div className="uv-section"><label>Selection</label><div className="uv-button-grid">{(['vertex', 'edge', 'face', 'island'] as const).map(item => <button key={item} className={mode === item ? 'active' : ''} onClick={() => setMode(item)}>{item}</button>)}</div></div>
      <div className="uv-section"><label>Projection</label><div className="uv-button-grid">{projections.map(item => <button key={item.id} className={projection === item.id ? 'active' : ''} onClick={() => { setProjection(item.id); try { updateLayer(projectUv(object.mesh!, item.id)); setSelected(new Set()); } catch { setSelected(new Set()); } }}>{item.label}</button>)}</div></div>
      <div className="uv-section"><label>Transform selected UVs</label><div className="uv-number-pair"><input aria-label="UV translate X" type="number" step="0.01" value={translate[0]} onChange={event => setTranslate(current => [Number(event.target.value), current[1]])}/><input aria-label="UV translate Y" type="number" step="0.01" value={translate[1]} onChange={event => setTranslate(current => [current[0], Number(event.target.value)])}/></div><div className="uv-number-pair"><input aria-label="UV rotation" type="number" step="1" value={rotation} onChange={event => setRotation(Number(event.target.value))}/><input aria-label="UV scale" type="number" step="0.05" value={scale} onChange={event => setScale(Number(event.target.value))}/></div><button className="uv-apply" onClick={applyTransform} disabled={!selected.size}>Apply transform</button></div>
      <div className="uv-section uv-stats"><span>Islands <b>{islands.length}</b></span><span>Boundaries <b>{boundaries.length}</b></span><span>Overlaps <b>{overlaps.length}</b></span></div>
    </aside>
    <div className="uv-canvas-panel panel">
      <div className="uv-canvas-toolbar"><span>0–1 UV SPACE</span><span><button onClick={() => setZoom(value => Math.max(0.25, value - 0.1))}>−</button><b>{Math.round(zoom * 100)}%</b><button onClick={() => setZoom(value => Math.min(4, value + 0.1))}>+</button></span></div>
      <div className="uv-canvas" onWheel={event => { event.preventDefault(); setPan(current => [current[0] - event.deltaX * 0.001, current[1] - event.deltaY * 0.001]); }}>
        {layer ? <svg viewBox="-0.15 -0.15 1.3 1.3" role="img" aria-label="UV layout"><defs><pattern id="uv-grid" width="0.1" height="0.1" patternUnits="userSpaceOnUse"><path d="M 0.1 0 L 0 0 0 0.1" fill="none" stroke="#3F4045" strokeWidth="0.002"/></pattern></defs><rect x="0" y="0" width="1" height="1" fill="url(#uv-grid)" stroke="#A0A0A2" strokeWidth="0.004"/><g transform={`translate(${pan[0]} ${pan[1]}) scale(${zoom})`}>{textureUrl && <image href={textureUrl} x="0" y="0" width="1" height="1" opacity="0.35"/>}{layer.faces.map((face, faceIndex) => <polygon key={faceIndex} points={face.map(index => layer.coordinates[index].uv.join(',')).join(' ')} fill={selected.size && face.some(index => selected.has(index)) ? '#8B5CF6555' : '#8B5CF6222'} stroke={selected.size && face.some(index => selected.has(index)) ? '#C39FFF' : '#8B5CF6'} strokeWidth="0.004" onClick={() => { if (mode === 'face' || mode === 'island') selectFace(faceIndex); }}/>)}{layer.faces.flatMap((face, faceIndex) => face.map((coordinate, corner) => { const next = face[(corner + 1) % face.length]; return <line key={`${faceIndex}:${corner}`} x1={layer.coordinates[coordinate].uv[0]} y1={layer.coordinates[coordinate].uv[1]} x2={layer.coordinates[next].uv[0]} y2={layer.coordinates[next].uv[1]} stroke="transparent" strokeWidth="0.018" onClick={() => { if (mode === 'edge') setSelected(new Set([coordinate, next])); }}/>; }))}{layer.coordinates.map((coordinate, index) => <circle key={index} cx={coordinate.uv[0]} cy={coordinate.uv[1]} r="0.006" fill={selected.has(index) ? '#E7395E' : '#D2D3D8'} onClick={event => { event.stopPropagation(); if (mode === 'vertex') setSelected(new Set([index])); else if (mode === 'island') { const island = islands.find(faces => faces.some(face => layer.faces[face].includes(index))); if (island) setSelected(new Set(island.flatMap(face => layer.faces[face]))); } }}/>)}</g></svg> : <p className="empty-state">Choose a projection to generate UVs.</p>}
      </div>
      <div className="uv-canvas-help">Click faces to select · Click islands for connected UVs · Scroll to pan · Buttons zoom</div>
    </div>
  </section>;
}
