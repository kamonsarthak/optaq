import { createRoot } from 'react-dom/client';
import '../styles.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<App />);

// Browsers only allow this on HTTPS or localhost. Elsewhere the app works the
// same, it just can't open while the laptop is off.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/m/sw.js').catch(() => {});
