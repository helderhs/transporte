import { Camera, Check, Eye, Hammer, List, Map as MapIcon, MapPin, MessageCircle, Minus, MoveDown, MoveUp, Play, Plus, RotateCcw, RotateCw, Undo2, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { OrderAction } from '@engine/sim/orderEdit';
import type { Scene3D } from '../scene/Scene3D';
import type { GameUIState, LightingMode, Tool, VehiclePanelData } from '../types';
import { GROUPS, toolOf, toolSetup, WorkButtons, type BuildDockProps } from './BuildDock';
import { useForm, Sheet } from './Sheet';

/** O que está aberto por cima do mapa, além das janelas: uma coisa por vez. */
export type PhonePanel = 'build' | 'list' | 'view' | 'chat' | null;

export interface PhoneNavProps {
  panel: PhonePanel;
  onPanel: (p: PhonePanel) => void;
  onMap: () => void;
  /** veículos com problema, à vista no botão das listas */
  problems: number;
  /** `null` = não há chat (jogando sozinho) */
  unread: number | null;
}

/** A barra do polegar: embaixo com o celular em pé, à direita com ele deitado. */
export function PhoneNav({ panel, onPanel, onMap, problems, unread }: PhoneNavProps) {
  const form = useForm();
  const item = (id: Exclude<PhonePanel, null>, label: string, icon: ReactNode, badge = 0) => (
    <button className={panel === id ? 'active' : ''} aria-expanded={panel === id} onClick={() => onPanel(panel === id ? null : id)}>
      {icon}
      <span>{label}</span>
      {badge > 0 && <em className={id === 'list' ? 'alert' : ''}>{badge > 99 ? '99+' : badge}</em>}
    </button>
  );
  return (
    <nav className="phone-nav panel" data-cover={form === 'wide' ? 'right' : 'bottom'} aria-label="Jogo">
      {item('build', 'Construir', <Hammer size={23} />)}
      {item('list', 'Listas', <List size={23} />, problems)}
      <button onClick={onMap}>
        <MapIcon size={23} />
        <span>Mapa</span>
      </button>
      {item('view', 'Vista', <Eye size={23} />)}
      {unread !== null && item('chat', 'Chat', <MessageCircle size={23} />, unread)}
    </nav>
  );
}

/** Todas as ferramentas, com nome e tamanho de dedo. */
export function BuildSheet({ tool, onTool, onClose }: { tool: Tool; onTool: (t: Tool) => void; onClose: () => void }) {
  return (
    <Sheet title="Construir" className="build-sheet" onClose={onClose}>
      {GROUPS.filter((g) => g.id !== 'nav').map((g) => (
        <section key={g.id} className={`g-${g.id}`}>
          <h3>{g.label}</h3>
          <div>
            {g.tools.map((t) => (
              <button key={t.id} className={`${tool === t.id ? 'active' : ''} ${t.id === 'demolish' ? 'danger' : ''}`} onClick={() => onTool(t.id)}>
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>
        </section>
      ))}
    </Sheet>
  );
}

/**
 * Com uma ferramenta na mão, a barra do polegar vira a dela: as vizinhas do mesmo grupo (e o demolidor), as opções, como usar e, com
 * uma obra desenhada, Desistir e Construir no lugar das ferramentas, para nada mudar de tamanho.
 */
export function ToolStrip(p: BuildDockProps) {
  const { ui, onTool } = p;
  const { tool, group } = toolOf(ui.tool);
  const { options, hint, price } = toolSetup(p, tool);
  const eraser = toolOf('demolish').tool;
  const near = group.tools.includes(eraser) ? group.tools : [...group.tools, eraser];
  const tag = ui.drawing || ui.pending ? ui.cursorTag : null;
  return (
    <div className={`tool-strip panel g-${group.id}`} data-cover="bottom">
      {ui.pending ? (
        <WorkButtons {...p} />
      ) : (
        <div className="strip-tools" role="toolbar" aria-label={group.label}>
          {near.map((t) => (
            <button key={t.id} className={`${t === tool ? 'active' : ''} ${t.id === 'demolish' ? 'danger' : ''}`} aria-label={t.label} aria-pressed={t === tool} onClick={() => onTool(t.id)}>
              {t.icon}
            </button>
          ))}
          <button className="strip-close" onClick={() => onTool('pan')} aria-label="Guardar a ferramenta">
            <X size={22} />
          </button>
        </div>
      )}
      {options && <div className="strip-options">{options}</div>}
      <p className={tag?.kind === 'error' ? 'is-error' : ''}>
        {tag ? (
          <>
            <b>{tag.poor ? `${tag.text}: não há esse dinheiro em caixa` : tag.text}</b>
            {!tag.poor && tag.sub && ` ${tag.sub}`}
          </>
        ) : ui.pending ? (
          'Já está assim. Desenhe em outro lugar.'
        ) : (
          <>
            <b>{tool.label}</b> {hint}
            {price && <em> {price}.</em>}
          </>
        )}
      </p>
    </div>
  );
}

type Hold = Parameters<Scene3D['holdCamera']>[0];

/** Mexe a câmera enquanto está apertado. */
function HoldButton({ hold, label, icon, getScene }: { hold: Hold; label: string; icon: ReactNode; getScene: () => Scene3D | null }) {
  const set = (on: boolean) => getScene()?.holdCamera(hold, on);
  return (
    <button
      className="hold"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        set(true);
      }}
      onPointerUp={() => set(false)}
      onPointerCancel={() => set(false)}
      onLostPointerCapture={() => set(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {icon}
      {label}
    </button>
  );
}

const LIGHTS: [LightingMode, string][] = [
  ['auto', 'Pelo relógio'],
  ['day', 'Dia'],
  ['golden', 'Tarde'],
  ['night', 'Noite'],
];

/** Câmera e aparência do mapa, para quem joga com uma mão só (com duas, os dedos fazem tudo isso no próprio mapa). */
export function ViewSheet({ ui, getScene, onClose }: { ui: GameUIState; getScene: () => Scene3D | null; onClose: () => void }) {
  const toggle = (label: string, on: boolean, change: () => void) => (
    <button className="opt" role="switch" aria-checked={on} onClick={change}>
      <span>{label}</span>
      <i className="switch" />
    </button>
  );
  return (
    <Sheet title="Vista" className="view-sheet" onClose={onClose}>
      <div className="holds">
        <HoldButton getScene={getScene} hold="q" label="Girar" icon={<RotateCcw size={21} />} />
        <HoldButton getScene={getScene} hold="e" label="Girar" icon={<RotateCw size={21} />} />
        <HoldButton getScene={getScene} hold="up" label="Do alto" icon={<MoveUp size={21} />} />
        <HoldButton getScene={getScene} hold="down" label="Deitar" icon={<MoveDown size={21} />} />
        <HoldButton getScene={getScene} hold="in" label="Perto" icon={<Plus size={21} />} />
        <HoldButton getScene={getScene} hold="out" label="Longe" icon={<Minus size={21} />} />
      </div>
      {toggle('Alturas do terreno', ui.relief, () => getScene()?.toggleRelief())}
      {toggle('Nomes no mapa', ui.labels, () => getScene()?.toggleLabels())}
      {toggle('Girar devagar', ui.orbit, () => getScene()?.toggleAutoOrbit())}
      <div className="opt light-opt">
        <span>Luz</span>
        <div className="seg">
          {LIGHTS.map(([id, label]) => (
            <button key={id} className={ui.light === id ? 'active' : ''} aria-pressed={ui.light === id} onClick={() => getScene()?.setLighting(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <button
        className="btn photo-btn"
        onClick={() => {
          onClose();
          getScene()?.setPhoto(true);
        }}
      >
        <Camera size={18} /> Modo foto
      </button>
    </Sheet>
  );
}

const PICK: Record<VehiclePanelData['row']['type'], string> = {
  train: 'Toque nas estações por onde ele passa',
  bus: 'Toque nos pontos de ônibus por onde ele passa',
  truck: 'Toque nos terminais de carga por onde ele passa',
};

/** Escolhendo destinos: a janela do veículo dá lugar a esta barra, para o mapa ficar livre. */
export function PickBar({ v, onOrder, onDone, onGo }: { v: VehiclePanelData; onOrder: (a: OrderAction) => void; onDone: () => void; onGo: () => void }) {
  const stops = v.orders.filter((o) => o.kind !== 'jump');
  // guardado e já com uma rota: só falta partir
  const ready = v.row.stopped && v.row.inDepot && stops.length > 1;
  return (
    <div className="pick-bar panel" data-cover="bottom">
      <p>
        <MapPin size={18} />
        <span><b>{v.row.name}</b> {PICK[v.row.type]}</span>
      </p>
      {stops.length > 0 && (
        <ol>
          {stops.map((o, k) => (
            <li key={k}><i>{k + 1}</i>{o.name}</li>
          ))}
        </ol>
      )}
      <div className="work-btns">
        <button className="btn" disabled={!v.orders.length} onClick={() => onOrder({ type: 'remove', i: v.orders.length - 1 })}>
          <Undo2 size={17} /> Tirar o último
        </button>
        <button className={`btn ${ready ? '' : 'main'}`} onClick={onDone}>
          <Check size={17} /> Pronto
        </button>
        {ready && (
          <button className="btn main" onClick={onGo}>
            <Play size={16} fill="currentColor" /> Partir
          </button>
        )}
      </div>
    </div>
  );
}
