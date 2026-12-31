import { Minus, Plus, Scan } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { CARGO, CARGO_IDS, type CargoId } from '@engine/economy/cargo';
import { cargoRoute } from '@engine/economy/Economy';
import type { WorldSettings } from '@engine/game/settings';
import { MAP_COLORS, type MapLayer } from '../scene/minimap';
import { LEVEL_COLORS } from '../scene/relief';
import { TOUCH } from '../device';
import { hexColor } from '../format';
import type { Scene3D } from '../scene/Scene3D';
import { ALL_LAYERS, MapView, type MapFilter } from './MapView';
import { Modal } from './Window';

const ZOOM = 16;

/** a legenda é o próprio filtro: o desenho de cada coisa ao lado do interruptor dela */
const LAYERS: { id: MapLayer; label: string; mark: ReactNode }[] = [
  { id: 'towns', label: 'Cidades', mark: <circle cx="8" cy="8" r="4.5" fill="#fff" stroke="#0b1116" strokeWidth="1.5" /> },
  { id: 'stations', label: 'Estações e paradas', mark: <><rect x="1.5" y="4.5" width="7" height="7" fill="#1c5fa3" stroke="#fff" strokeWidth="1.3" /><rect x="8.5" y="4.5" width="6" height="7" fill="#b36a08" stroke="#fff" strokeWidth="1.3" /></> },
  { id: 'industries', label: 'Indústrias', mark: <path d="M8 2.5 13.5 8 8 13.5 2.5 8Z" fill="#d0714c" stroke="#0b1116" strokeWidth="1.3" /> },
  { id: 'vehicles', label: 'Trens e rodoviários', mark: <path d="M14 8 3 13.2 5.4 8 3 2.8Z" fill={MAP_COLORS.train} stroke="#0b1116" strokeWidth="1.3" /> },
];

/** o filtro continua como estava ao abrir de novo */
let remembered: MapFilter = ALL_LAYERS;

/** O mapa inteiro numa janela grande, com legenda e o caminho de cada carga. O jogo continua andando atrás. */
export function WorldMap({ getScene, scale, rules, relief, onClose }: { getScene: () => Scene3D | null; scale: number; rules: WorldSettings; relief: boolean; onClose: () => void }) {
  const [filter, setFilter] = useState(remembered);
  const change = (f: Partial<MapFilter>) => setFilter((remembered = { ...filter, ...f }));
  const { cargo, layers } = filter;
  const route = cargo && cargoRoute(cargo, rules);
  // a indústria escondida não teria o que destacar
  const pick = (c: CargoId) => change(cargo === c ? { cargo: null } : { cargo: c, layers: { ...layers, industries: true } });

  return (
    <Modal title="Mapa" className="world-map" onClose={onClose}>
      <div className="world-map-body">
        <MapView getScene={getScene} uiScale={scale} mode="free" filter={filter} maxZoom={ZOOM} corner={[104, 36]}>
          {(zoomBy, z) => (
            <div className="map-btns">
              <button onClick={() => zoomBy(1 / ZOOM)} disabled={z <= 1} data-tip="Mapa inteiro" aria-label="Ver o mapa inteiro"><Scan size={15} /></button>
              <button onClick={() => zoomBy(1.8)} disabled={z >= ZOOM} aria-label="Aproximar"><Plus size={16} /></button>
              <button onClick={() => zoomBy(1 / 1.8)} disabled={z <= 1} aria-label="Afastar"><Minus size={16} /></button>
            </div>
          )}
        </MapView>

        <aside className="map-side">
          <h3>Mostrar</h3>
          {LAYERS.map((l) => (
            <button key={l.id} className="opt" role="switch" aria-checked={layers[l.id]} onClick={() => change({ layers: { ...layers, [l.id]: !layers[l.id] } })}>
              <span className="map-legend">
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">{l.mark}</svg>
                {l.label}
              </span>
              <i className="switch" />
            </button>
          ))}

          <button className="opt" role="switch" aria-checked={relief} onClick={() => getScene()?.toggleRelief()}>
            <span className="map-legend">
              <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M1 13.5 6 4l3 5.2L10.8 6.5 15 13.5Z" fill={hexColor(LEVEL_COLORS[4])} stroke="#0b1116" strokeWidth="1.3" strokeLinejoin="round" /></svg>
              Alturas do terreno
            </span>
            <i className="switch" />
          </button>

          <h3>Caminho da carga</h3>
          <div className="map-cargos">
            {CARGO_IDS.map((c) => (
              <button key={c} className={cargo === c ? 'on' : ''} aria-pressed={cargo === c} onClick={() => pick(c)}>
                <i className="cargo-dot" style={{ background: CARGO[c].css }} />
                {CARGO[c].name}
              </button>
            ))}
          </div>
          {route ? (
            <dl className="map-route" style={{ color: CARGO[cargo].css }}>
              <dt><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 1.8 14.2 8 8 14.2 1.8 8Z" fill="currentColor" stroke="#fff" strokeWidth="1.4" /></svg>Sai de</dt>
              <dd>{route.from.join(', ')}</dd>
              <dt><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="5" fill="#10171d" stroke="#fff" strokeWidth="6" /><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" strokeWidth="3.4" /></svg>Vai para</dt>
              <dd>{route.to.join(', ')}</dd>
            </dl>
          ) : (
            <p className="map-hint">Escolha uma carga para ver no mapa de onde ela sai e para onde vai.</p>
          )}
          <p className="map-hint map-keys">{TOUCH ? 'Toque para ir até o lugar. Arraste para mover e use dois dedos para aproximar.' : 'Clique para ir até o lugar. Arraste para mover e use a roda para aproximar.'}</p>
        </aside>
      </div>
    </Modal>
  );
}
