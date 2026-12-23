import { ArrowLeftRight, BusFront, ChevronDown, Eye, ListOrdered, PackageCheck, Pause, Play, TrainFront, Trash2, Truck, Wrench } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { game } from '../engine/Game';
import { useGame, type VehicleInfo } from '../store';
import { fmtMoney } from './format';

export const keyOf = (v: VehicleInfo) => `${v.type === 'train' ? 't' : 'r'}${v.id}`;

export function VehicleRow({ v, compact }: { v: VehicleInfo; compact?: boolean }) {
  const followId = useGame((s) => s.followId);
  const selected = useGame((s) => s.selectedVehicle);
  const key = keyOf(v);
  const ref = useRef<HTMLDivElement>(null);
  const isSel = !compact && selected === key;
  // clicado no mapa: rola a lista até ele
  useEffect(() => {
    if (isSel) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [isSel]);
  const Icon = v.type === 'train' ? TrainFront : v.type === 'bus' ? BusFront : Truck;
  const isTrain = v.type === 'train';
  const rel = v.reliability ?? 100;
  return (
    <div
      ref={ref}
      className={`train-row ${followId === key ? 'following' : ''} ${isSel ? 'selected' : ''} ${v.stopped ? 'stopped' : ''}`}
      onClick={() => !compact && game.selectVehicle(key)}
    >
      <div className={`veh-icon ${v.type}`}>
        <Icon size={15} />
      </div>
      <div className="train-main">
        <div className="train-name">
          {v.name}
          {!compact && <span className="muted"> · {v.subtitle}</span>}
        </div>
        <div className="train-status">
          {v.status} · {v.speedKmh} km/h
        </div>
        <div className="load-line" title={`${v.cargoName}: ${v.load} de ${v.capacity} ${v.unit}`}>
          <span className="load-bar">
            <span style={{ width: `${v.capacity ? (v.load / v.capacity) * 100 : 0}%`, background: v.cargoColor }} />
          </span>
          <span className="load-text">
            {v.cargoName} {v.load}/{v.capacity} {v.unit}
          </span>
        </div>
        {v.reliability !== undefined && (
          <div className="rel-line" title={`Confiabilidade ${rel}% · ${v.breakdowns ?? 0} quebra(s) · próxima revisão em ${v.serviceIn ?? 0} dias`}>
            <span className={`rel ${rel < 50 ? 'bad' : rel < 75 ? 'mid' : ''}`}>Confiabilidade {rel}%</span>
            <span className="muted"> · revisão em {v.serviceIn ?? 0} d</span>
          </div>
        )}
        <div className={`train-profit ${v.profit > 0 ? 'pos' : ''}`}>Lucro: {fmtMoney(v.profit)}</div>
        <div className="veh-actions" onClick={(e) => e.stopPropagation()}>
          <button
            className={`icon-btn xs ${v.stopped ? 'start' : ''}`}
            title={v.stopped ? (v.inDepot ? 'Partir do depósito' : 'Iniciar') : 'Parar'}
            onClick={() => game.toggleStop(key)}
          >
            {v.stopped ? <Play size={12} /> : <Pause size={12} />}
          </button>
          <button className="icon-btn xs order-btn" title="Ordens" onClick={() => game.openOrders(key)}>
            <ListOrdered size={12} />
            {!!v.orders && <span className="mini-badge">{v.orders}</span>}
          </button>
          <button className="icon-btn xs" title={isTrain ? 'Mandar para manutenção no depósito mais próximo' : 'Mandar para revisão na garagem'} onClick={() => game.sendToDepot(key)}>
            <Wrench size={12} />
          </button>
          {isTrain && (
            <>
              <button className="icon-btn xs" title="Inverter sentido" onClick={() => game.reverseTrain(key)}>
                <ArrowLeftRight size={12} />
              </button>
              {!v.orders && (
                <button
                  className={`icon-btn xs ${v.fullLoad ? 'active' : ''}`}
                  title={v.fullLoad ? 'Carga completa: espera encher (clique para desligar)' : 'Esperar carga completa nas estações que fornecem a carga'}
                  onClick={() => game.toggleFullLoad(key)}
                >
                  <PackageCheck size={12} />
                </button>
              )}
            </>
          )}
          <span className="spacer" />
          <button className={`icon-btn xs ${followId === key ? 'active' : ''}`} title="Seguir com a câmera" onClick={() => game.follow(followId === key ? null : key)}>
            <Eye size={12} />
          </button>
          <button className="icon-btn xs danger" title="Vender" onClick={() => game.sellVehicle(key)}>
            <Trash2 size={12} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function TrainsPanel() {
  const vehicles = useGame((s) => s.vehicles);
  const open = useGame((s) => s.vehiclesOpen);
  const trains = vehicles.filter((v) => v.type === 'train');
  const road = vehicles.filter((v) => v.type !== 'train');
  const totalProfit = vehicles.reduce((sum, v) => sum + v.profit, 0);

  return (
    <div className={`trains panel ${open ? '' : 'closed'}`}>
      <button className="trains-head" onClick={() => game.setVehiclesOpen(!open)}>
        <TrainFront size={16} />
        <span>Veículos</span>
        <span className="badge">{vehicles.length}</span>
        {totalProfit > 0 && <span className="fleet-profit">{fmtMoney(totalProfit)}</span>}
        <ChevronDown size={16} className="chev" />
      </button>
      {open && (
        <div className="trains-list">
          <div className="list-section">Trens · {trains.length}</div>
          {trains.length === 0 && <div className="empty">Nenhum trem. Construa um depósito (6) e compre trens nele.</div>}
          {trains.map((v) => (
            <VehicleRow key={keyOf(v)} v={v} />
          ))}
          <div className="list-section">Rodoviários · {road.length}</div>
          {road.length === 0 && <div className="empty">Construa uma garagem (9) e compre ônibus ou caminhões.</div>}
          {road.map((v) => (
            <VehicleRow key={keyOf(v)} v={v} />
          ))}
        </div>
      )}
    </div>
  );
}
