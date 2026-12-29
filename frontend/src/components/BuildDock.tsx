import {
  ArrowDownToLine,
  ArrowUpToLine,
  BusFront,
  Construction,
  Equal,
  GitFork,
  Hand,
  Mountain,
  RotateCw,
  Route,
  Shovel,
  Signpost,
  TrainFront,
  TrainTrack,
  Truck,
  Warehouse,
} from 'lucide-react';
import { COST } from '@engine/world/construction';
import { SIGNAL_TYPE_KEYS, SIGNAL_TYPE_NAMES } from '@engine/sim/signals';
import type { GameUIState, Tool } from '../types';

const fmtShort = (v: number) => (v >= 1000 ? `R$${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : `R$${v}`);

interface ToolDef {
  id: Tool;
  label: string;
  key: string;
  cost?: string;
  icon: JSX.Element;
  group: 'nav' | 'rail' | 'road' | 'terra';
}

const TOOLS: ToolDef[] = [
  { id: 'pan', label: 'Mover', key: 'H', icon: <Hand size={19} />, group: 'nav' },
  { id: 'rail', label: 'Trilhos', key: '1', cost: fmtShort(COST.track), icon: <TrainTrack size={19} />, group: 'rail' },
  { id: 'signal', label: 'Sinais', key: '2', cost: fmtShort(COST.signal), icon: <GitFork size={19} />, group: 'rail' },
  { id: 'bridge', label: 'Ponte', key: '3', cost: fmtShort(COST.bridgeHead), icon: <Construction size={19} />, group: 'rail' },
  { id: 'tunnel', label: 'Túnel', key: '4', cost: fmtShort(COST.tunnelPortal), icon: <Mountain size={19} />, group: 'rail' },
  { id: 'station', label: 'Estação', key: '5', cost: fmtShort(COST.station), icon: <Warehouse size={19} />, group: 'rail' },
  { id: 'raildepot', label: 'Depósito', key: '6', cost: fmtShort(COST.railDepot), icon: <TrainFront size={19} />, group: 'rail' },
  { id: 'road', label: 'Estrada', key: '7', cost: fmtShort(COST.road), icon: <Route size={19} />, group: 'road' },
  { id: 'roadstop', label: 'Ponto', key: '8', cost: fmtShort(COST.roadStop), icon: <BusFront size={19} />, group: 'road' },
  { id: 'depot', label: 'Garagem', key: '9', cost: fmtShort(COST.depot), icon: <Signpost size={19} />, group: 'road' },
  { id: 'terraform', label: 'Terreno', key: 'T', icon: <ArrowUpToLine size={19} />, group: 'terra' },
  { id: 'demolish', label: 'Demolir', key: 'B', icon: <Shovel size={19} />, group: 'terra' },
];

export interface BuildDockProps {
  ui: GameUIState;
  onTool: (t: Tool) => void;
  onSignalType: (t: number) => void;
  onBridgeKind: (k: 'rail' | 'road') => void;
  onStationMode: (m: 'station' | 'waypoint') => void;
  onRotateAxis: () => void;
  onRoadStopKind: (k: 'bus' | 'truck') => void;
  onTerraMode: (m: 'raise' | 'lower' | 'level') => void;
}

const SIG_HELP = [
  'Bloco livre até o próximo sinal',
  'Entrada: abre se alguma saída estiver verde',
  'Saída: na entrada de cada plataforma',
  'Combo: entrada e saída ao mesmo tempo',
  'Caminho (PBS): reserva a rota do trem',
];

function ContextualBar(p: BuildDockProps) {
  const { ui } = p;
  if (ui.tool === 'pan') return null;

  return (
    <div className="build-subbar glass">
      {ui.tool === 'rail' && (
        <>
          <span className="sub-badge rail">Ferrovia</span>
          <span className="sub-tip">Arraste para traçar trilhos retos ou diagonais. Direito gira a câmera.</span>
        </>
      )}
      {ui.tool === 'signal' && (
        <>
          <span className="sub-badge rail">Sinais</span>
          <div className="sub-seg">
            {SIGNAL_TYPE_NAMES.map((name, k) => (
              <button
                key={k}
                className={`${ui.signalType === k ? 'active' : ''} sig-${SIGNAL_TYPE_KEYS[k]}`}
                onClick={() => p.onSignalType(k)}
                title={SIG_HELP[k]}
              >
                <span className="sig-dot" />
                {name.replace(' (PBS)', '')}
              </button>
            ))}
          </div>
          <span className="sub-tip">{SIG_HELP[ui.signalType]}</span>
        </>
      )}
      {ui.tool === 'bridge' && (
        <>
          <span className="sub-badge rail">Ponte</span>
          <div className="sub-seg">
            <button className={ui.bridgeKind === 'rail' ? 'active' : ''} onClick={() => p.onBridgeKind('rail')}>
              <TrainTrack size={13} /> Ferrovia
            </button>
            <button className={ui.bridgeKind === 'road' ? 'active' : ''} onClick={() => p.onBridgeKind('road')}>
              <Route size={13} /> Rodovia
            </button>
          </div>
          <span className="sub-tip">Arraste entre duas pontas (planas, rampa ou saindo de nível alto).</span>
        </>
      )}
      {ui.tool === 'tunnel' && (
        <>
          <span className="sub-badge rail">Túnel</span>
          <span className="sub-tip">Clique na base de uma encosta subindo para o morro.</span>
        </>
      )}
      {ui.tool === 'station' && (
        <>
          <span className="sub-badge rail">{ui.stationMode === 'waypoint' ? 'Passagem' : 'Estação'}</span>
          <div className="sub-seg">
            <button className={ui.stationMode === 'station' ? 'active' : ''} onClick={() => p.onStationMode('station')}>
              Estação
            </button>
            <button className={ui.stationMode === 'waypoint' ? 'active' : ''} onClick={() => p.onStationMode('waypoint')}>
              Passagem
            </button>
          </div>
          {ui.stationMode === 'station' && (
            <button className="sub-chip" onClick={p.onRotateAxis} title="Girar plataforma (R)">
              <RotateCw size={13} /> Eixo {ui.stationAxis === 0 ? 'X' : 'Z'} <kbd>R</kbd>
            </button>
          )}
          <span className="sub-tip">
            {ui.stationMode === 'waypoint' ? 'Clique num trilho reto.' : 'Arraste para várias plataformas lado a lado.'}
          </span>
        </>
      )}
      {ui.tool === 'raildepot' && (
        <>
          <span className="sub-badge rail">Depósito</span>
          <span className="sub-tip">Clique num terreno plano. Depois clique no depósito para comprar trens.</span>
        </>
      )}
      {ui.tool === 'road' && (
        <>
          <span className="sub-badge road">Estrada</span>
          <span className="sub-tip">Arraste ao longo do eixo. Cruza trilhos retos (passagem de nível).</span>
        </>
      )}
      {ui.tool === 'roadstop' && (
        <>
          <span className="sub-badge road">Ponto</span>
          <div className="sub-seg">
            <button className={ui.roadStopKind === 'bus' ? 'active' : ''} onClick={() => p.onRoadStopKind('bus')}>
              <BusFront size={13} /> Ônibus
            </button>
            <button className={ui.roadStopKind === 'truck' ? 'active' : ''} onClick={() => p.onRoadStopKind('truck')}>
              <Truck size={13} /> Carga
            </button>
          </div>
          <span className="sub-tip">Clique em uma rua reta.</span>
        </>
      )}
      {ui.tool === 'depot' && (
        <>
          <span className="sub-badge road">Garagem</span>
          <span className="sub-tip">Clique ao lado de uma estrada para construir e comprar ônibus/caminhões.</span>
        </>
      )}
      {ui.tool === 'terraform' && (
        <>
          <span className="sub-badge terra">Terreno</span>
          <div className="sub-seg">
            <button className={ui.terraMode === 'raise' ? 'active' : ''} onClick={() => p.onTerraMode('raise')}>
              <ArrowUpToLine size={13} /> Subir
            </button>
            <button className={ui.terraMode === 'lower' ? 'active' : ''} onClick={() => p.onTerraMode('lower')}>
              <ArrowDownToLine size={13} /> Baixar
            </button>
            <button className={ui.terraMode === 'level' ? 'active' : ''} onClick={() => p.onTerraMode('level')}>
              <Equal size={13} /> Nivelar
            </button>
          </div>
          <span className="sub-tip">Clique no canto mais próximo ou arraste uma área.</span>
        </>
      )}
      {ui.tool === 'demolish' && (
        <>
          <span className="sub-badge danger">Demolir</span>
          <span className="sub-tip">Clique ou arraste uma área para remover construções, trilhos ou árvores.</span>
        </>
      )}
    </div>
  );
}

export function BuildDock(p: BuildDockProps) {
  const { ui, onTool } = p;
  const groups = ['nav', 'rail', 'road', 'terra'] as const;

  return (
    <div className="build-dock-wrap">
      <ContextualBar {...p} />
      <div className="build-dock glass">
        {groups.map((grp, gi) => (
          <div key={grp} className={`dock-group g-${grp}`}>
            {gi > 0 && <div className="dock-sep" />}
            {TOOLS.filter((t) => t.group === grp).map((t) => (
              <button
                key={t.id}
                className={`dock-btn ${ui.tool === t.id ? 'active' : ''} ${t.id === 'demolish' ? 'is-danger' : ''}`}
                onClick={() => onTool(t.id)}
                title={`${t.label} (${t.key})${t.cost ? ` · base ${t.cost}` : ''}`}
              >
                <kbd className="dock-kbd">{t.key}</kbd>
                <span className="dock-icon">{t.icon}</span>
                <span className="dock-label">{t.label}</span>
                {t.cost && <span className="dock-cost">{t.cost}</span>}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
