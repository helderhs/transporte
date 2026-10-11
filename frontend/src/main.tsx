import { createRoot } from 'react-dom/client';
import App from './App';
import { game } from './engine/Game';
import './styles.css';

// Gancho de depuração no console do navegador (somente em desenvolvimento).
if (import.meta.env.DEV) (window as unknown as { __game: typeof game }).__game = game;

// Sem StrictMode: a engine (Pixi) é montada uma única vez fora do ciclo do React.
createRoot(document.getElementById('root')!).render(<App />);
