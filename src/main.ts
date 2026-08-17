import './styles.css';
import { App } from './app/App';

const app = new App();
app.boot();

if (import.meta.env.DEV) {
  // Handy for poking at simulation state from the console during development.
  (globalThis as unknown as { __app?: App }).__app = app;
}
