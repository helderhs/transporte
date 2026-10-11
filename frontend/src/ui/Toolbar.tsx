import { ArrowDownToLine, ArrowUpToLine, BusFront, Hand, Mountain, RotateCw, Shovel, TrainTrack, Truck, Warehouse } from 'lucide-react';
import type { ReactNode } from 'react';
import { game } from '../engine/Game';
import { SIGNAL_TYPE_KEYS, SIGNAL_TYPE_NAMES } from '../engine/sim/signals';
import { useGame, type Tool } from '../store';
import { BridgeIcon, GarageIcon, RailDepotIcon, RoadIcon, SignalIcon, TunnelIcon } from './icons';

interface ToolDef {
  id: Tool;
  label: string;
  key: string;
  icon: ReactNode;
}

const I = { size: 21, strokeWidth: 1.8 };

const GROUPS: { label?: string; tools: ToolDef[] }[] = [
  { tools: [{ id: 'pan', label: 'Mover', key: 'H', icon: <Hand {...I} /> }] },
  {
    label: 'Ferrovia',
    tools: [
      { id: 'rail', label: 'Trilhos', key: '1', icon: <TrainTrack {...I} /> },
      { id: 'signal', label: 'Sinais', key: '2', icon: <SignalIcon {...I} /> },
      { id: 'bridge', label: 'Ponte', key: '3', icon: <BridgeIcon {...I} /> },
      { id: 'tunnel', label: 'Túnel', key: '4', icon: <TunnelIcon {...I} /> },
      { id: 'station', label: 'Estação', key: '5', icon: <Warehouse {...I} /> },
      { id: 'raildepot', label: 'Depósito', key: '6', icon: <RailDepotIcon {...I} /> },
    ],
  },
  {
    label: 'Rodovia',
    tools: [
      { id: 'road', label: 'Estrada', key: '7', icon: <RoadIcon {...I} /> },
      { id: 'roadstop', label: 'Ponto', key: '8', icon: <BusFront {...I} /> },
      { id: 'depot', label: 'Garagem', key: '9', icon: <GarageIcon {...I} /> },
    ],
  },
  {
    tools: [
      { id: 'terraform', label: 'Terreno', key: 'T', icon: <Mountain {...I} /> },
      { id: 'demolish', label: 'Demolir', key: 'Del', icon: <Shovel {...I} /> },
    ],
  },
];

const SIGNAL_HELP = [
  'Bloco: abre se o trecho até o próximo sinal estiver livre.',
  'Entrada: só abre se alguma saída do bloco à frente estiver verde.',
  'Saída: ponha na entrada de cada plataforma; as entradas consultam.',
  'Combo: entrada e saída ao mesmo tempo (encadear pré-sinais).',
  'Caminho (PBS): o trem reserva só o caminho dele (em azul) e escolhe plataforma livre.',
];

function Hint({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="tool-hint panel">
      <b>{title}</b>
      {children}
    </div>
  );
}

function ToolHint() {
  const tool = useGame((s) => s.tool);
  const axis = useGame((s) => s.stationAxis);
  const stopKind = useGame((s) => s.roadStopKind);
  const sigType = useGame((s) => s.signalType);
  const stMode = useGame((s) => s.stationMode);
  const brKind = useGame((s) => s.bridgeKind);
  const terra = useGame((s) => s.terraMode);

  switch (tool) {
    case 'rail':
      return (
        <Hint title="Trilhos">
          <span>Arraste ao longo do eixo para retas, ou na horizontal/vertical da tela para diagonais. A posição do mouse no tile escolhe a peça.</span>
        </Hint>
      );
    case 'signal':
      return (
        <Hint title="Sinais">
          <span>
            Clique: duas vias → mão única → inverter → remover. {SIGNAL_HELP[sigType]}
          </span>
          <div className="segmented small sig-types">
            {SIGNAL_TYPE_NAMES.map((name, k) => (
              <button key={k} className={`${sigType === k ? 'active' : ''} sig-${SIGNAL_TYPE_KEYS[k]}`} onClick={() => game.setSignalType(k)} title={SIGNAL_HELP[k]}>
                <span className="sig-swatch" /> {name.replace(' (PBS)', '')}
              </button>
            ))}
          </div>
        </Hint>
      );
    case 'bridge':
      return (
        <Hint title="Ponte">
          <div className="segmented small">
            <button className={brKind === 'rail' ? 'active' : ''} onClick={() => game.setBridgeKind('rail')}>
              <TrainTrack size={14} /> Ferrovia
            </button>
            <button className={brKind === 'road' ? 'active' : ''} onClick={() => game.setBridgeKind('road')}>
              <RoadIcon size={14} /> Rodovia
            </button>
          </div>
          <span>Arraste de uma cabeceira plana até outra na mesma altura. Passa por cima de rios, vales, estradas e trilhos (vão de até 16 tiles).</span>
        </Hint>
      );
    case 'tunnel':
      return (
        <Hint title="Túnel">
          <span>Clique na base de uma encosta (rampa subindo para o morro). O túnel atravessa reto até a encosta do outro lado, na mesma altura.</span>
        </Hint>
      );
    case 'station':
      return (
        <Hint title={stMode === 'waypoint' ? 'Ponto de passagem' : 'Estação'}>
          <div className="segmented small">
            <button className={stMode === 'station' ? 'active' : ''} onClick={() => game.setStationMode('station')}>
              Estação
            </button>
            <button className={stMode === 'waypoint' ? 'active' : ''} onClick={() => game.setStationMode('waypoint')}>
              Passagem
            </button>
          </div>
          <span>
            {stMode === 'waypoint'
              ? 'Clique num trilho reto. Nas ordens, "passar por" faz o trem seguir por ele sem parar (para escolher o caminho).'
              : 'Arraste um retângulo: comprimento no eixo, várias plataformas lado a lado. Encostada em outra estação, junta; Ctrl+clique junta a uma estação próxima (até 8 tiles).'}
          </span>
          <div className="segmented small">
            <button className={axis === 0 ? 'active' : ''} onClick={() => game.setStationAxis(0)} title="Plataforma ↘">
              ↘
            </button>
            <button className={axis === 1 ? 'active' : ''} onClick={() => game.setStationAxis(1)} title="Plataforma ↙">
              ↙
            </button>
          </div>
          <button className="ghost-btn" onClick={() => game.rotateStationAxis()} title="Girar (R)">
            <RotateCw size={14} /> R
          </button>
        </Hint>
      );
    case 'raildepot':
      return (
        <Hint title="Depósito">
          <span>
            Clique num terreno plano; o portão vira para o trilho vizinho (ou para o lado do mouse). Clique num depósito para comprar trens. Os trens voltam a ele para
            manutenção.
          </span>
        </Hint>
      );
    case 'road':
      return (
        <Hint title="Estrada">
          <span>Arraste ao longo do eixo. Conecta nas ruas vizinhas e pode cruzar um trilho reto (passagem de nível).</span>
        </Hint>
      );
    case 'roadstop':
      return (
        <Hint title="Ponto">
          <span>Clique numa rua reta. Os veículos param sem sair da via.</span>
          <div className="segmented small">
            <button className={stopKind === 'bus' ? 'active' : ''} onClick={() => game.setRoadStopKind('bus')}>
              <BusFront size={14} /> Ônibus
            </button>
            <button className={stopKind === 'truck' ? 'active' : ''} onClick={() => game.setRoadStopKind('truck')}>
              <Truck size={14} /> Carga
            </button>
          </div>
        </Hint>
      );
    case 'depot':
      return (
        <Hint title="Garagem">
          <span>Clique ao lado de uma estrada; o portão vira para a rua mais próxima do mouse. Clique numa garagem para comprar veículos.</span>
        </Hint>
      );
    case 'terraform':
      return (
        <Hint title="Terreno">
          <div className="segmented small">
            <button className={terra === 'raise' ? 'active' : ''} onClick={() => game.setTerraMode('raise')}>
              <ArrowUpToLine size={14} /> Subir
            </button>
            <button className={terra === 'lower' ? 'active' : ''} onClick={() => game.setTerraMode('lower')}>
              <ArrowDownToLine size={14} /> Baixar
            </button>
            <button className={terra === 'level' ? 'active' : ''} onClick={() => game.setTerraMode('level')}>
              Nivelar
            </button>
          </div>
          <span>
            {terra === 'level'
              ? 'Arraste uma área: tudo fica na altura do canto onde você começou.'
              : 'Clique para mexer no canto mais próximo, ou arraste para mexer numa área. Os vizinhos acompanham (diferença máxima de 1 nível).'}{' '}
            Em encosta, estações, depósitos e trilhos usam fundação automaticamente.
          </span>
        </Hint>
      );
    case 'demolish':
      return (
        <Hint title="Demolir">
          <span>Clique ou arraste uma área. Remove trilhos, sinais, estações, estradas da companhia, pontos, garagens, árvores e casas.</span>
        </Hint>
      );
    default:
      return null;
  }
}

export function Toolbar() {
  const tool = useGame((s) => s.tool);
  return (
    <div className="toolbar-wrap">
      <ToolHint />
      <div className="toolbar panel">
        {GROUPS.map((g, gi) => (
          <div key={gi} className="tool-group">
            {gi > 0 && <div className="divider v" />}
            <div className="tool-group-inner">
              {g.label && <div className="group-label">{g.label}</div>}
              <div className="tool-row">
                {g.tools.map((t) => (
                  <button
                    key={t.id}
                    className={`tool ${tool === t.id ? 'active' : ''} ${t.id === 'demolish' ? 'danger' : ''}`}
                    onClick={() => game.setTool(t.id)}
                    title={`${t.label} (${t.key})`}
                  >
                    {t.icon}
                    <span className="tool-label">{t.label}</span>
                    <kbd>{t.key}</kbd>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
