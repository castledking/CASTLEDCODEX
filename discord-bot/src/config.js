import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const configPath = join(__dirname, '..', 'projects.json');
const raw = JSON.parse(readFileSync(configPath, 'utf-8'));
const projects = raw.projects;

export { projects };
