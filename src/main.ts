import { Game } from './game';
import { installTestApi } from './debug/test-api';

const params = new URLSearchParams(location.search);
const test = params.get('test') === '1';
const seedParam = params.get('seed');
const seed = seedParam !== null ? Number(seedParam) || 1 : (Math.random() * 1e6) | 0;

const app = document.getElementById('app')!;
const container = document.createElement('div');
container.id = 'stage';
container.style.cssText = 'position:fixed;inset:0;';
const hudRoot = document.createElement('div');
hudRoot.id = 'hud-root';
app.append(container, hudRoot);

const game = new Game(container, hudRoot, { seed, test });

if (import.meta.env.DEV || test) installTestApi(game);
