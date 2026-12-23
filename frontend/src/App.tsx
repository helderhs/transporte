import { useEffect, useRef } from 'react';
import { game } from './engine/Game';
import { useGame } from './store';
import { CursorTag } from './ui/CursorTag';
import { DepotPanel } from './ui/DepotPanel';
import { HelpOverlay } from './ui/HelpOverlay';
import { InfoPanel } from './ui/InfoPanel';
import { LoadingScreen } from './ui/LoadingScreen';
import { Minimap } from './ui/Minimap';
import { OrdersPanel } from './ui/OrdersPanel';
import { RailDepotPanel } from './ui/RailDepotPanel';
import { StationPanel } from './ui/StationPanel';
import { Toasts } from './ui/Toasts';
import { Toolbar } from './ui/Toolbar';
import { TopBar } from './ui/TopBar';
import { TownPanel } from './ui/TownPanel';
import { TrainsPanel } from './ui/TrainsPanel';

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const loading = useGame((s) => s.loading);

  useEffect(() => {
    game.mount(host.current!).catch((err) => {
      console.error(err);
      useGame.setState({ loading: `Erro ao iniciar: ${String(err?.message ?? err)}` });
    });
  }, []);

  return (
    <div className="app">
      <div ref={host} className="viewport" />
      <div className="atmosphere" aria-hidden />
      {!loading && (
        <>
          <TopBar />
          <TrainsPanel />
          <DepotPanel />
          <StationPanel />
          <OrdersPanel />
          <RailDepotPanel />
          <TownPanel />
          <InfoPanel />
          <Toolbar />
          <Minimap />
          <Toasts />
          <CursorTag />
          <HelpOverlay />
        </>
      )}
      {loading && <LoadingScreen text={loading} />}
    </div>
  );
}
