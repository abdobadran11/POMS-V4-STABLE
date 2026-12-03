import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import { ThemeProvider } from './context/ThemeContext';
import './index.css';
import { installModalA11y } from './ui/modalA11y';

registerSW({
  immediate: true,
});

installModalA11y(); // keyboard/screen-reader basics for the existing hand-built modals (src/ui/modalA11y.ts)

createRoot(document.getElementById('root')!).render(<ThemeProvider><App /></ThemeProvider>);
