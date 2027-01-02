import { Copy, Plus, Trash2 } from 'lucide-react';
import type { MaterialDefinition, MaterialProperties } from './engine/materials.ts';
import type { Primitive } from './project-format.ts';
import type { Color } from './engine/shader.ts';
import type { TextureAsset } from './engine/textures.ts';

function colorHex(color: Color): string {
  return `#${color.slice(0, 3).map(component => Math.round(component * 255).toString(16).padStart(2, '0')).join('')}`;
}

function NumberField({ label, value, min, max, step = 0.01, onChange }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (value: number) => void;
}) {
  return <label className="material-number"><span>{label}</span><input type="number" min={min} max={max} step={step} value={value} onChange={event => onChange(Number(event.target.value))}/></label>;
}

export function MaterialsWorkspace({ materials, selectedMaterialId, onSelectMaterial, onCreate, onDuplicate, onDelete, onRename, onUpdate, object, onAssignObject, onAssignFace, onRemoveSlot, onReorderSlot, onOpenShader, textures, onImportTextures, onAssignTexture, onRemoveTexture }: {
  materials: MaterialDefinition[];
  selectedMaterialId: string;
  onSelectMaterial: (id: string) => void;
  onCreate: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onRename: (name: string) => void;
  onUpdate: (patch: Partial<MaterialProperties>) => void;
  object?: Primitive;
  onAssignObject: () => void;
  onAssignFace: () => void;
  onRemoveSlot: () => void;
  onReorderSlot: (from: number, to: number) => void;
  onOpenShader: () => void;
  textures: TextureAsset[];
  onImportTextures: (files: FileList) => void;
  onAssignTexture: (assetId: string, kind: 'texture' | 'normalTexture') => void;
  onRemoveTexture: (assetId: string) => void;
}) {
  const material = materials.find(item => item.id === selectedMaterialId) ?? materials[0];
  const slots = object?.materialSlots ?? [];
  const slotIndex = material ? slots.indexOf(material.id) : -1;
  const updateColor = (key: 'baseColor' | 'emissionColor', value: Color) => onUpdate({ [key]: value });
  return <section className="materials-workspace" aria-label="Materials workspace">
    <aside className="material-list panel">
      <div className="panel-heading"><div><span>MATERIALS</span></div><button className="small-icon" onClick={onCreate} title="Create material"><Plus size={15}/></button></div>
      <div className="material-list-actions"><button onClick={onDuplicate} disabled={!material}><Copy size={13}/> Duplicate</button><button onClick={onDelete} disabled={!material}><Trash2 size={13}/> Delete</button></div>
      <div className="material-items">{materials.map(item => <button key={item.id} className={item.id === material?.id ? 'material-item selected' : 'material-item'} onClick={() => onSelectMaterial(item.id)}>
        <span className="material-swatch" style={{ background: colorHex(item.properties.baseColor) }}/><span>{item.name}</span><small>{item.properties.metallic.toFixed(2)} metal</small>
      </button>)}{!materials.length && <p className="empty-state">Create a material to begin.</p>}</div>
    </aside>
    <section className="material-preview-panel panel">
      <div className="panel-heading"><div><span>MATERIAL PREVIEW</span></div></div>
      {material ? <div className="material-preview" style={{ background: `linear-gradient(135deg, ${colorHex(material.properties.baseColor)}, #18181A)` }}><span>{material.name}</span><small>Principled BSDF</small></div> : <p className="empty-state">No material selected</p>}
      {material && <div className="material-preview-actions"><button onClick={onOpenShader}>Open shader editor</button></div>}
    </section>
    <aside className="material-inspector panel">
      <div className="panel-heading"><div><span>PROPERTIES</span></div></div>
      {material ? <div className="material-inspector-content">
        <label className="material-name">Name<input key={`${material.id}:${material.name}`} defaultValue={material.name} onBlur={event => { if (event.target.value.trim()) onRename(event.target.value); }}/></label>
        <section className="property-section"><div className="section-title">BASE COLOR</div>
          <div className="color-editor"><input type="color" value={colorHex(material.properties.baseColor)} onChange={event => {
            const hex = event.target.value.slice(1); updateColor('baseColor', [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255, material.properties.baseColor[3]]);
          }}/><input key={colorHex(material.properties.baseColor)} className="hex-input" defaultValue={colorHex(material.properties.baseColor)} onChange={event => {
            if (/^#[0-9a-fA-F]{6}$/.test(event.target.value)) { const hex = event.target.value.slice(1); updateColor('baseColor', [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255, material.properties.baseColor[3]]); }
          }}/></div>
          <div className="rgb-inputs">{material.properties.baseColor.slice(0, 3).map((component, index) => <label key={index}><span>{'RGB'[index]}</span><input type="number" min="0" max="1" step="0.01" value={component} onChange={event => {
            const next = [...material.properties.baseColor] as Color; next[index] = Number(event.target.value); updateColor('baseColor', next);
          }}/></label>)}</div>
          <label className="material-range"><span>Alpha <b>{material.properties.alpha.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.01" value={material.properties.alpha} onChange={event => onUpdate({ alpha: Number(event.target.value) })}/></label>
        </section>
        <section className="property-section"><div className="section-title">SURFACE</div>
          <NumberField label="Metallic" value={material.properties.metallic} min={0} max={1} onChange={metallic => onUpdate({ metallic })}/>
          <NumberField label="Roughness" value={material.properties.roughness} min={0} max={1} onChange={roughness => onUpdate({ roughness })}/>
          <NumberField label="Specular" value={material.properties.specular} min={0} max={1} onChange={specular => onUpdate({ specular })}/>
        </section>
        <section className="property-section"><div className="section-title">EMISSION</div>
          <div className="color-editor"><input type="color" value={colorHex(material.properties.emissionColor)} onChange={event => {
            const hex = event.target.value.slice(1); updateColor('emissionColor', [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255, 1]);
          }}/><span className="hex-input">{colorHex(material.properties.emissionColor)}</span></div>
          <NumberField label="Strength" value={material.properties.emissionStrength} min={0} max={1000} onChange={emissionStrength => onUpdate({ emissionStrength })}/>
        </section>
        <section className="property-section"><div className="section-title">TEXTURES</div>
          <label className="texture-import">Import image<input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" multiple onChange={event => { if (event.target.files) onImportTextures(event.target.files); event.target.value = ''; }}/></label>
          <div className="texture-list">{textures.map(asset => <div className="texture-row" key={asset.id}><span title={asset.uri}>{asset.name}</span><button onClick={() => onAssignTexture(asset.id, 'texture')}>Color</button><button onClick={() => onAssignTexture(asset.id, 'normalTexture')}>Normal</button><button onClick={() => onRemoveTexture(asset.id)} title="Remove texture">×</button></div>)}{!textures.length && <p className="empty-state">No texture assets. Import a PNG, JPEG, WebP, GIF or BMP file.</p>}</div>
        </section>
        {object && <section className="property-section"><div className="section-title">ASSIGNMENT · {object.name}</div>
          <div className="assignment-actions"><button onClick={onAssignObject}>Assign to object</button><button onClick={onAssignFace} disabled={!object.mesh}>Assign to selected face</button></div>
          {slotIndex >= 0 && <div className="slot-controls"><span>Slot {slotIndex + 1} of {slots.length}</span><button onClick={() => onReorderSlot(slotIndex, slotIndex - 1)} disabled={slotIndex === 0}>Up</button><button onClick={() => onReorderSlot(slotIndex, slotIndex + 1)} disabled={slotIndex === slots.length - 1}>Down</button><button onClick={onRemoveSlot}>Remove</button></div>}
        </section>}
      </div> : <p className="empty-state">Select or create a material.</p>}
    </aside>
  </section>;
}
