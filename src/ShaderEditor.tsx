import { useRef, useState } from 'react';
import type { TextureAsset } from './engine/textures.ts';
import {
  addShaderNode, connectShaderNodes, disconnectShaderNodes, duplicateShaderNode, moveShaderNode,
  removeShaderNode, validateShaderGraph, shaderInputDefinitions, shaderOutputDefinitions, type ShaderGraph, type ShaderNodeType,
} from './engine/shader.ts';

const nodeTypes: { type: ShaderNodeType; label: string; category: string }[] = [
  { type: 'principled', label: 'Principled BSDF', category: 'Shader' }, { type: 'diffuse', label: 'Diffuse BSDF', category: 'Shader' },
  { type: 'emission', label: 'Emission', category: 'Shader' }, { type: 'transparent', label: 'Transparent', category: 'Shader' },
  { type: 'mixShader', label: 'Mix Shader', category: 'Shader' }, { type: 'imageTexture', label: 'Image Texture', category: 'Texture' },
  { type: 'noiseTexture', label: 'Noise Texture', category: 'Texture' }, { type: 'colorRamp', label: 'Color Ramp', category: 'Texture' },
  { type: 'normalMap', label: 'Normal Map', category: 'Texture' }, { type: 'uvCoordinates', label: 'UV Coordinates', category: 'Coordinate' },
  { type: 'mapping', label: 'Mapping', category: 'Coordinate' }, { type: 'materialOutput', label: 'Material Output', category: 'Output' },
];

export function ShaderEditor({ graph, onChange, textures }: { graph: ShaderGraph; onChange: (graph: ShaderGraph) => void; textures: TextureAsset[] }) {
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [selectedConnection, setSelectedConnection] = useState<string | null>(null);
  const [outputSocket, setOutputSocket] = useState<{ node: string; socket: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const drag = useRef<{ id: string; x: number; y: number } | null>(null);
  const run = (operation: () => ShaderGraph) => {
    try { const next = operation(); validateShaderGraph(next); onChange(next); setError(null); return true; } catch (cause) { setError(cause instanceof Error ? cause.message : 'Shader graph is invalid'); return false; }
  };
  const connect = (toNode: string, toSocket: string) => {
    if (!outputSocket) return;
    if (run(() => connectShaderNodes(graph, { fromNode: outputSocket.node, fromSocket: outputSocket.socket, toNode, toSocket }))) setOutputSocket(null);
  };
  const updateNode = (id: string, patch: Partial<(typeof graph.nodes)[number]>) => run(() => ({
    ...graph, nodes: graph.nodes.map(node => node.id === id ? { ...node, ...patch } : node),
  }));
  const selected = graph.nodes.find(node => node.id === selectedNode);
  return <section className="shader-editor" aria-label="Shader editor">
    <div className="shader-toolbar">
      <select aria-label="Add shader node" value="" onChange={event => { const type = event.target.value as ShaderNodeType; if (type) run(() => addShaderNode(graph, type)); }}>
        <option value="">Add node…</option>{nodeTypes.map(item => <option key={item.type} value={item.type}>{item.category} / {item.label}</option>)}
      </select>
      <button onClick={() => selectedNode && run(() => duplicateShaderNode(graph, selectedNode))} disabled={!selectedNode}>Duplicate</button>
      <button onClick={() => selectedNode && run(() => removeShaderNode(graph, selectedNode))} disabled={!selectedNode}>Delete</button>
      <button onClick={() => selectedConnection && run(() => disconnectShaderNodes(graph, selectedConnection))} disabled={!selectedConnection}>Remove connection</button>
      <span className="shader-zoom"><button onClick={() => setZoom(value => Math.max(0.5, value - 0.1))}>−</button><b>{Math.round(zoom * 100)}%</b><button onClick={() => setZoom(value => Math.min(2, value + 0.1))}>+</button></span>
    </div>
    {selected && <div className="shader-node-inspector"><strong>{selected.name}</strong>{selected.type === 'imageTexture' && <label>Texture<select value={selected.image ?? ''} onChange={event => updateNode(selected.id, { image: event.target.value })}><option value="">Choose asset…</option>{textures.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label>}{shaderInputDefinitions(selected).map(input => {
      const value = selected.inputs[input.name] ?? input.defaultValue;
      if (input.type === 'float') return <label key={input.name}>{input.name}<input type="number" step="0.01" value={Number(value ?? 0)} onChange={event => updateNode(selected.id, { inputs: { ...selected.inputs, [input.name]: Number(event.target.value) } })}/></label>;
      if (input.type === 'vector') return <label key={input.name}>{input.name}<span className="shader-vector-input">{(value as [number, number, number] ?? [0, 0, 0]).map((component, index) => <input key={index} type="number" step="0.01" value={component} onChange={event => { const next = [...(value as [number, number, number])] as [number, number, number]; next[index] = Number(event.target.value); updateNode(selected.id, { inputs: { ...selected.inputs, [input.name]: next } }); }}/>)}</span></label>;
      return null;
    })}</div>}
    {error && <div className="shader-error" role="alert">{error}</div>}
    <div className="shader-canvas" style={{ transform: `scale(${zoom})`, transformOrigin: '0 0' }} onPointerMove={event => {
      if (!drag.current) return;
      const node = graph.nodes.find(item => item.id === drag.current?.id); if (!node) return;
      onChange(moveShaderNode(graph, node.id, [node.position[0] + event.movementX / zoom, node.position[1] + event.movementY / zoom]));
    }} onPointerUp={() => { drag.current = null; }} onPointerLeave={() => { drag.current = null; }}>
      <svg className="shader-connections" width="100%" height="100%">{graph.connections.map(connection => {
        const from = graph.nodes.find(node => node.id === connection.fromNode), to = graph.nodes.find(node => node.id === connection.toNode); if (!from || !to) return null;
        return <line key={connection.id} x1={from.position[0] + 130} y1={from.position[1] + 30} x2={to.position[0]} y2={to.position[1] + 30} stroke={selectedConnection === connection.id ? '#C39FFF' : '#8B5CF6'} strokeWidth="2" onClick={() => setSelectedConnection(connection.id)}/>;
      })}</svg>
      {graph.nodes.map(node => <div key={node.id} className={selectedNode === node.id ? 'shader-node selected' : 'shader-node'} style={{ left: node.position[0], top: node.position[1] }} onClick={() => setSelectedNode(node.id)}>
        <div className="shader-node-title" onPointerDown={event => { drag.current = { id: node.id, x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture(event.pointerId); }}>{node.name}</div>
        <div className="shader-sockets"><div>{shaderOutputDefinitions(node).map(output => <button key={output.name} className="socket-output" onClick={event => { event.stopPropagation(); setOutputSocket({ node: node.id, socket: output.name }); }}>{outputSocket?.node === node.id && outputSocket.socket === output.name ? 'Connecting…' : output.name}</button>)}</div><div>{shaderInputDefinitions(node).map(input => <button key={input.name} className="socket-input" onClick={event => { event.stopPropagation(); connect(node.id, input.name); }}>{input.name}</button>)}</div></div>
      </div>)}
    </div>
    <div className="shader-help">Drag node titles to move. Click an output, then an input, to connect. Select a connection to remove it.</div>
  </section>;
}
