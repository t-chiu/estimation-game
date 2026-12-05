import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './src/config.js';
import { createApp } from './src/http.js';
import { openStore } from './src/store.js';

const appDir = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 3000);
const dataDir = process.env.DATA_DIR ?? join(appDir, 'data');
const privateQuestions = join(appDir, 'questions.local.json');
const questionsFile = process.env.QUESTIONS_FILE ?? (existsSync(privateQuestions) ? privateQuestions : join(appDir, 'questions.json'));

let adminPassword = process.env.ADMIN_PASSWORD;
const generated = !adminPassword;
if (generated) adminPassword = randomBytes(9).toString('base64url');

let gamePassword = process.env.GAME_PASSWORD;
const gameGenerated = !gamePassword;
if (gameGenerated) gamePassword = randomBytes(4).toString('hex');

let config;
let store;
try {
  config = loadConfig(questionsFile);
  store = openStore(dataDir);
  if ((store.state.phase.index ?? 0) >= config.questions.length) {
    throw new Error('The saved round is on a question that is no longer in the questions file. Restore the file or delete the saved game.');
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const server = createServer(createApp({ config, store, adminPassword, gamePassword, joinUrl: process.env.JOIN_URL }));
server.listen(port, () => {
  const hosts = ['localhost'];
  for (const addresses of Object.values(networkInterfaces())) {
    for (const a of addresses ?? []) if (a.family === 'IPv4' && !a.internal) hosts.push(a.address);
  }
  console.log(`${config.title}: ${config.questions.length} questions from ${questionsFile}`);
  for (const host of hosts) console.log(`Players: http://${host}:${port}/`);
  for (const host of hosts) console.log(`Screen:  http://${host}:${port}/board`);
  for (const host of hosts) console.log(`Admin:   http://${host}:${port}/admin`);
  console.log(gameGenerated ? `Game password (generated, changes every start): ${gamePassword}` : 'Game password: set from GAME_PASSWORD');
  if (generated) console.log(`Admin password (generated, changes every start): ${adminPassword}`);
});
