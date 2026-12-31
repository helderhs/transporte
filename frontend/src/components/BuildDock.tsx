import { ArrowDownToLine, ArrowLeftRight, ArrowRight, ArrowUpToLine, BusFront, Equal, Eraser, Hand, Minus, Package, Plus, RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { GAP_MAX, GAP_MIN, type SignalKind } from '@engine/rail/signalPlan';
import { COST } from '@engine/world/construction';
import { DIG_COST, FILL_COST, TERRAFORM_COST } from '@engine/world/terraform';
import { say } from '../device';
import { fmtMoney } from '../format';
import { ReliefScale } from './ReliefScale';
import type { GameUIState, Tool } from '../types';
import { BridgeIcon, DozerIcon, GarageIcon, RailIcon, RoadIcon, RoadStopIcon, SignalIcon, StationIcon, TerrainIcon, TrainShedIcon, TunnelIcon } from './icons';

export interface ToolDef {
  id: Tool;
  label: string;
  key: string;
  icon: ReactNode;
  /** o que faz e como usar, numa frase */
  hint: string;
  price?: string;
}

const each = (v: number, unit: string) => `${fmtMoney(v)} por ${unit}`;

export const GROUPS: { id: 'nav' | 'rail' | 'road' | 'terra'; label: string; tools: ToolDef[] }[] = [
  {
    id: 'nav',
    label: 'Mapa',
    tools: [{ id: 'pan', label: 'Mover', key: 'H', icon: <Hand size={21} strokeWidth={1.8} />, hint: 'Arraste para mover o mapa e clique para abrir o que está nele.' }],
  },
  {
    id: 'rail',
    label: 'Ferrovia',
    tools: [
      { id: 'rail', label: 'Trilhos', key: '1', icon: <RailIcon />, hint: 'Arraste para traçar trilhos retos ou em diagonal.', price: each(COST.track, 'quadro') },
      { id: 'signal', label: 'Sinais', key: '2', icon: <SignalIcon />, hint: 'Arraste pela via no sentido em que os trens vão andar.', price: each(COST.signal, 'sinal') },
      { id: 'bridge', label: 'Ponte', key: '3', icon: <BridgeIcon />, hint: 'Arraste de uma margem à outra. Uma pode ser 1 nível mais alta.', price: `${fmtMoney(COST.bridgeHead)} por cabeceira + ${fmtMoney(COST.bridgeSpan)} por vão` },
      { id: 'tunnel', label: 'Túnel', key: '4', icon: <TunnelIcon />, hint: 'Clique perto de uma seta: ali cabe a entrada.', price: `${fmtMoney(COST.tunnelPortal)} por boca + ${fmtMoney(COST.tunnelTile)} por quadro` },
      { id: 'station', label: 'Estação', key: '5', icon: <StationIcon />, hint: 'Arraste para aumentar. Os trens entram pelas setas.', price: each(COST.station, 'quadro') },
      { id: 'raildepot', label: 'Depósito', key: '6', icon: <TrainShedIcon />, hint: 'Clique ao lado do trilho: ele se liga sozinho. É nele que se montam os trens.', price: fmtMoney(COST.railDepot) },
    ],
  },
  {
    id: 'road',
    label: 'Rodovia',
    tools: [
      { id: 'road', label: 'Estrada', key: '7', icon: <RoadIcon />, hint: 'Arraste em linha reta. Pode cruzar trilhos retos.', price: each(COST.road, 'quadro') },
      { id: 'roadstop', label: 'Parada', key: '8', icon: <RoadStopIcon />, hint: 'Clique numa rua reta.', price: fmtMoney(COST.roadStop) },
      { id: 'depot', label: 'Garagem', key: '9', icon: <GarageIcon />, hint: 'Clique ao lado de uma estrada. É nela que se compram ônibus e caminhões.', price: fmtMoney(COST.depot) },
    ],
  },
  {
    id: 'terra',
    label: 'Terreno',
    tools: [
      { id: 'terraform', label: 'Relevo', key: 'T', icon: <TerrainIcon />, hint: 'Clique num canto ou arraste uma área.', price: each(TERRAFORM_COST, 'canto') },
      { id: 'demolish', label: 'Demolir', key: 'B', icon: <DozerIcon />, hint: 'Clique ou arraste uma área para remover o que houver nela.' },
    ],
  },
];

const SIGNAL_HINTS: Record<SignalKind, string> = {
  oneway: 'Clique, ou arraste pela via no sentido dos trens.',
  twoway: 'Um sinal para cada lado: os trens andam nos dois sentidos.',
  erase: 'Clique num sinal ou arraste pela via.',
};

/** A ferramenta ligada e o grupo dela. */
export const toolOf = (id: Tool) => GROUPS.flatMap((g) => g.tools.map((tool) => ({ tool, group: g }))).find((t) => t.tool.id === id)!;

export interface BuildDockProps {
  ui: GameUIState;
  onTool: (t: Tool) => void;
  onSignals: (o: { kind?: SignalKind; gap?: number; lanes?: boolean }) => void;
  onBridgeKind: (k: 'rail' | 'road') => void;
  onStationMode: (m: 'station' | 'waypoint') => void;
  onRotateAxis: () => void;
  onRoadStopKind: (k: 'bus' | 'truck') => void;
  onTerraMode: (m: 'raise' | 'lower' | 'level') => void;
  /** no toque: faz a obra desenhada, ou desiste dela */
  onFinish: () => void;
  onDrop: () => void;
}

function Choice<T extends string | number>({ value, options, onPick }: { value: T; options: [T, ReactNode][]; onPick: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map(([id, label]) => (
        <button key={id} className={value === id ? 'active' : ''} aria-pressed={value === id} onClick={() => onPick(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Opções da ferramenta ligada, como usar e quanto custa. */
export function toolSetup(p: BuildDockProps, tool: ToolDef): { options: ReactNode; hint: string; price?: string } {
  const { ui } = p;
  let hint = tool.hint;
  let price = tool.price;
  let options: ReactNode = null;

  if (tool.id === 'signal') {
    const gap = ui.signalGap;
    hint = SIGNAL_HINTS[ui.signalKind];
    if (ui.signalKind === 'erase') price = undefined;
    options = (
      <>
        <Choice
          value={ui.signalKind}
          onPick={(kind) => p.onSignals({ kind })}
          options={[['oneway', <><ArrowRight size={15} /> Mão única</>], ['twoway', <><ArrowLeftRight size={15} /> Mão dupla</>], ['erase', <><Eraser size={15} /> Apagar</>]]}
        />
        {ui.signalKind !== 'erase' && (
          <div className="stepper" role="group" aria-label="Distância entre os sinais">
            A cada
            <button aria-label="Menos" disabled={gap <= GAP_MIN} onClick={() => p.onSignals({ gap: gap - 1 })}><Minus size={14} /></button>
            <b>{gap}</b>
            <button aria-label="Mais" disabled={gap >= GAP_MAX} onClick={() => p.onSignals({ gap: gap + 1 })}><Plus size={14} /></button>
            {gap === 1 ? 'quadro' : 'quadros'}
          </div>
        )}
        <button className="toolbar-switch" role="switch" aria-checked={ui.signalLanes} title="Vale também para as vias paralelas: as encostadas e as que deixam um quadro de espaço" onClick={() => p.onSignals({ lanes: !ui.signalLanes })}>
          <i className="switch" /> Vias ao lado
        </button>
      </>
    );
  } else if (tool.id === 'bridge') {
    options = <Choice value={ui.bridgeKind} onPick={p.onBridgeKind} options={[['rail', <><RailIcon size={15} /> Trem</>], ['road', <><RoadIcon size={15} /> Estrada</>]]} />;
  } else if (tool.id === 'station') {
    const way = ui.stationMode === 'waypoint';
    if (way) {
      hint = 'Clique num trilho reto. O trem passa por ele sem parar.';
      price = fmtMoney(COST.waypoint);
    }
    options = (
      <>
        <Choice value={ui.stationMode} onPick={p.onStationMode} options={[['station', 'Estação'], ['waypoint', 'Ponto de passagem']]} />
        {!way && (
          <button className="btn" onClick={p.onRotateAxis}>
            <RotateCw size={14} /> Girar <kbd>R</kbd>
          </button>
        )}
      </>
    );
  } else if (tool.id === 'roadstop') {
    options = <Choice value={ui.roadStopKind} onPick={p.onRoadStopKind} options={[['bus', <><BusFront size={15} /> Ônibus</>], ['truck', <><Package size={15} /> Carga</>]]} />;
  } else if (tool.id === 'terraform') {
    if (ui.terraMode === 'lower') {
      hint = 'Clique num canto ou arraste. Na altura 0, ao lado da água, abre um canal.';
      price += ` + ${each(DIG_COST, 'tile de canal')}`;
    } else {
      hint = ui.terraMode === 'raise' ? 'Clique num canto ou arraste. Na água, aterra.' : 'Arraste: tudo fica na altura do começo. Pode entrar na água.';
      price += ` + ${each(FILL_COST, 'tile aterrado')}`;
    }
    options = (
      <Choice
        value={ui.terraMode}
        onPick={p.onTerraMode}
        options={[['raise', <><ArrowUpToLine size={15} /> Subir</>], ['lower', <><ArrowDownToLine size={15} /> Baixar</>], ['level', <><Equal size={15} /> Nivelar</>]]}
      />
    );
  }

  return { options, hint: say(hint), price };
}

/** No toque, a obra desenhada fica à espera destes dois botões: o dedo cobre o lugar e erra mais que o mouse. */
export function WorkButtons({ ui, onFinish, onDrop }: Pick<BuildDockProps, 'ui' | 'onFinish' | 'onDrop'>) {
  const tag = ui.cursorTag;
  const verb = ui.tool === 'demolish' || (ui.tool === 'signal' && ui.signalKind === 'erase') ? 'Demolir' : ui.tool === 'signal' ? 'Colocar' : ui.tool === 'terraform' ? 'Fazer' : 'Construir';
  // de uma linha comprida com um trecho impossível, o resto ainda se faz
  const what = tag?.part ? `${verb} o resto` : verb;
  const price = tag?.part ? fmtMoney(tag.part) : tag?.text.startsWith('R$') ? tag.text : '';
  return (
    <div className="work-btns">
      <button className="btn" onClick={onDrop}>Desistir</button>
      <button className="btn main" disabled={!tag?.go} onClick={onFinish}>
        {what}
        {price && <b>{price}</b>}
      </button>
    </div>
  );
}

/** Faixa acima da barra: opções da ferramenta ligada, como usar e quanto custa. */
function ToolBar(p: BuildDockProps & { tool: ToolDef }) {
  const { ui, tool } = p;
  const { options, hint, price } = toolSetup(p, tool);
  return (
    <div className={`toolbar panel ${options ? 'has-options' : ''} ${tool.id === 'signal' ? 'wide' : ''}`}>
      <b className="toolbar-name">{tool.label}</b>
      {options}
      <span className="toolbar-hint">{hint}</span>
      {price && <span className="toolbar-price">{price}</span>}
      {ui.pending && <WorkButtons {...p} />}
    </div>
  );
}

export function BuildDock(p: BuildDockProps) {
  const { ui, onTool } = p;
  const active = toolOf(ui.tool);

  return (
    <div className={`dock-wrap g-${active.group.id}`}>
      {(ui.reliefScale || ui.tool !== 'pan') && (
        <div className="dock-top">
          {ui.tool !== 'pan' && <ToolBar {...p} tool={active.tool} />}
          {ui.reliefScale && <ReliefScale scale={ui.reliefScale} />}
        </div>
      )}
      <div className="dock panel" role="toolbar" aria-label="Construção">
        {GROUPS.map((g) => (
          <div key={g.id} className={`dock-group g-${g.id}`}>
            <span className="dock-cap">{g.label}</span>
            <div className="dock-tools">
              {g.tools.map((t) => (
                <button key={t.id} className={`dock-btn ${ui.tool === t.id ? 'active' : ''} ${t.id === 'demolish' ? 'danger' : ''}`} aria-pressed={ui.tool === t.id} onClick={() => onTool(t.id)}>
                  {t.icon}
                  <span>{t.label}</span>
                  <kbd>{t.key}</kbd>
                  <span className="dock-tip panel" role="tooltip">
                    <b>{t.label}</b>
                    {say(t.hint)}
                    {t.price && <em>{t.price}</em>}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
