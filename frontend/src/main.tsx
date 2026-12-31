import './pwa';
import { createRoot } from 'react-dom/client';
import { renew } from './renew';
import './styles.css';
import './phone.css';
import { Site } from './site/Site';

// página aberta desde antes de uma atualização: o pedaço que ela pede não existe mais no servidor
window.addEventListener('vite:preloadError', (e) => {
  if (renew()) e.preventDefault();
});

createRoot(document.getElementById('root')!).render(<Site />);
