import { createRoot } from 'react-dom/client';
import './styles.css';
import { Site } from './site/Site';

createRoot(document.getElementById('root')!).render(<Site />);
