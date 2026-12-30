import { Camera, Compass, Globe, Maximize2, Minus, Moon, Mountain, Orbit, Plus, Sun, SunMoon, Sunset, Tag, Video } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { MINI_ZOOM } from '../prefs';
import type { Scene3D } from '../scene/Scene3D';
import type { GameUIState, LightingMode } from '../types';
import { MapView } from './MapView';

export const LIGHTS: Record<LightingMode, { label: string; next: LightingMode; icon: JSX.Element }> = {
  auto: { label: 'automática', next: 'day', icon: <SunMoon size={17} /> },
  day: { label: 'dia', next: 'golden', icon: <Sun size={17} /> },
  golden: { label: 'entardecer', next: 'night', icon: <Sunset size={17} /> },
  night: { label: 'noite', next: 'auto', icon: <Moon size={17} /> },
};

interface MinimapProps {
  getScene: () => Scene3D | null;
  ui: GameUIState;
  scale: number;
  zoom: number;
  onZoom: (zoom: number) => void;
  onLight: (mode: LightingMode) => void;
}

/** Minimapa que gira com a câmera (o "para cima" daqui é o "para a frente" da tela), com os botões de câmera em cima. */
export function Minimap({ getScene, ui, scale, zoom, onZoom, onLight }: MinimapProps) {
  const light = LIGHTS[ui.light];
  const following = !!ui.followKey;
  // a roda dispara várias vezes seguidas: guarda só onde parou
  const save = useRef(0);
  useEffect(() => () => window.clearTimeout(save.current), []);

  return (
    <div className="minimap panel">
      <div className="map-tools">
        <button onClick={() => getScene()?.faceNorth()} data-tip="Vista padrão" aria-label="Voltar à vista padrão"><Compass size={17} /></button>
        <button onClick={() => getScene()?.focusOverview()} data-tip="Ver o mapa todo" aria-label="Ver o mapa todo"><Globe size={17} /></button>
        <button
          className={following ? 'active' : ''}
          onClick={() => (following ? getScene()?.follow(null) : getScene()?.focusNextTrain())}
          data-tip={following ? 'Parar de seguir' : 'Seguir um trem'}
          aria-label={following ? 'Parar de seguir' : 'Seguir um trem'}
        >
          <Video size={17} />
        </button>
        <button className={ui.orbit ? 'active' : ''} onClick={() => getScene()?.toggleAutoOrbit()} data-tip="Girar devagar" aria-label="Girar a câmera devagar"><Orbit size={17} /></button>
        <button className={ui.labels ? 'active' : ''} onClick={() => getScene()?.toggleLabels()} data-tip="Nomes no mapa" aria-label="Nomes no mapa"><Tag size={17} /></button>
        <button className={ui.relief ? 'active' : ''} aria-pressed={ui.relief} onClick={() => getScene()?.toggleRelief()} data-tip="Ver alturas (G)" aria-label="Ver as alturas do terreno"><Mountain size={17} /></button>
        <button onClick={() => onLight(light.next)} data-tip={`Luz: ${light.label}`} aria-label={`Luz: ${light.label}. Trocar`}>{light.icon}</button>
        <button onClick={() => getScene()?.setPhoto(true)} data-tip="Modo foto (P)" aria-label="Modo foto"><Camera size={17} /></button>
      </div>
      <MapView
        getScene={getScene}
        uiScale={scale}
        mode="follow"
        maxZoom={MINI_ZOOM}
        zoom={zoom}
        onZoom={(z) => {
          window.clearTimeout(save.current);
          save.current = window.setTimeout(() => onZoom(z), 400);
        }}
        corner={[96, 34]}
        paused={ui.dialog === 'map'}
      >
        {(zoomBy, z) => (
          <div className="map-btns">
            <button onClick={() => getScene()?.setDialog('map')} data-tip="Mapa grande (N)" aria-label="Abrir o mapa grande"><Maximize2 size={14} /></button>
            <button onClick={() => zoomBy(1.8)} disabled={z >= MINI_ZOOM} aria-label="Aproximar o minimapa"><Plus size={15} /></button>
            <button onClick={() => zoomBy(1 / 1.8)} disabled={z <= 1} aria-label="Afastar o minimapa"><Minus size={15} /></button>
          </div>
        )}
      </MapView>
    </div>
  );
}
