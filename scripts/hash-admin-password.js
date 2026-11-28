'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const dotenv = require('dotenv');
const { hashPassword } = require('../js/admin-password');

const envPath = path.resolve(__dirname, '..', '.env');

function promptPassword() {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('Lancez cet outil dans un terminal interactif pour saisir le mot de passe sans l’afficher.');
  }
  return new Promise((resolve, reject) => {
    let password = '';
    process.stdout.write('Nouveau mot de passe administrateur (14 caractères minimum, saisie masquée) : ');
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const cleanup = () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener('keypress', onKeypress);
      process.stdout.write('\n');
    };
    const onKeypress = (character, key) => {
      if (key && key.ctrl && key.name === 'c') {
        cleanup();
        reject(new Error('Opération annulée.'));
      } else if (key && (key.name === 'return' || key.name === 'enter')) {
        cleanup();
        if (password.length < 14) reject(new Error('Le mot de passe doit contenir au moins 14 caractères.'));
        else resolve(password);
      } else if (key && key.name === 'backspace') {
        password = Array.from(password).slice(0, -1).join('');
      } else if (character && !(key && (key.ctrl || key.meta))) {
        password += character;
      }
    };
    process.stdin.on('keypress', onKeypress);
  });
}

async function main() {
  if (!fs.existsSync(envPath)) throw new Error('Fichier .env introuvable. Copiez .env.example vers .env.');
  const contents = fs.readFileSync(envPath, 'utf8');
  const config = dotenv.parse(contents);
  if (config.ADMIN_PASSWORD_HASH) {
    throw new Error('ADMIN_PASSWORD_HASH est déjà configuré. Aucun changement effectué.');
  }

  const password = config.ADMIN_PASSWORD || await promptPassword();
  if (password.length < 14) throw new Error('Le mot de passe doit contenir au moins 14 caractères.');
  const encodedHash = hashPassword(password);
  const lines = contents.split(/\r?\n/);
  const passwordIndex = lines.findIndex((line) => /^\s*ADMIN_PASSWORD\s*=/.test(line));
  if (passwordIndex >= 0) lines[passwordIndex] = `ADMIN_PASSWORD_HASH=${encodedHash}`;
  else lines.push(`ADMIN_PASSWORD_HASH=${encodedHash}`);
  const newline = contents.includes('\r\n') ? '\r\n' : '\n';
  fs.writeFileSync(envPath, lines.join(newline), 'utf8');
  process.stdout.write('Mot de passe remplacé par un hash scrypt dans .env. Valeur secrète non affichée.\n');
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
