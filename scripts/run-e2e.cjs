const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const viteCli = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const firebaseCli = path.join(root, 'node_modules', 'firebase-tools', 'lib', 'bin', 'firebase.js');
const playwrightCli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
const postbuildScript = path.join(root, 'scripts', 'postbuild-web.cjs');
const forwardedPlaywrightArgs = process.argv.slice(2);

function findPortableJavaHome() {
  const base = path.join(root, '.tools', 'temurin-21');
  if (!fs.existsSync(base)) return '';
  const candidates = fs.readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(base, entry.name));
  return candidates.find((candidate) => fs.existsSync(path.join(candidate, 'bin', 'java.exe')))
    || '';
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    env: options.env || process.env,
    shell: false
  });
  if (result.error) throw result.error;
  return Number(result.status ?? 1);
}

function runWebBuild(env) {
  const viteCode = run(process.execPath, [
    viteCli,
    'build',
    '--config',
    'vite.config.mjs'
  ], { env });
  if (viteCode !== 0) return viteCode;
  return run(process.execPath, [postbuildScript], { env });
}

function quoteCommandArgument(value) {
  const text = String(value);
  if (!/[\s"]/u.test(text)) return text;
  return `"${text.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1')}"`;
}

const javaHome = process.env.JAVA_HOME || findPortableJavaHome();
const e2eEnv = {
  ...process.env,
  VITE_TD_E2E: '1',
  TD_E2E_MODE: '1',
  FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true',
  XDG_CONFIG_HOME: path.join(root, '.firebase', 'e2e-config')
};

if (javaHome) {
  e2eEnv.JAVA_HOME = javaHome;
  e2eEnv.PATH = `${path.join(javaHome, 'bin')}${path.delimiter}${process.env.PATH || ''}`;
}

let exitCode = 0;
let failedStage = '';
try {
  console.log('[e2e] Building the isolated emulator web app...');
  exitCode = runWebBuild(e2eEnv);
  if (exitCode !== 0) failedStage = 'E2E web build';
  if (exitCode === 0) {
    const playwrightCommand = [
      quoteCommandArgument(process.execPath),
      quoteCommandArgument(playwrightCli),
      'test',
      '--config',
      'playwright.e2e.config.mjs',
      ...forwardedPlaywrightArgs.map(quoteCommandArgument)
    ].join(' ');
    console.log('[e2e] Running Playwright scenarios against Firebase emulators...');
    exitCode = run(process.execPath, [
      firebaseCli,
      'emulators:exec',
      '--project',
      'demo-training-diary-e2e',
      '--only',
      'auth,firestore,storage,functions,hosting',
      playwrightCommand
    ], { env: e2eEnv });
    if (exitCode !== 0) failedStage = 'Playwright/Firebase emulator scenarios';
  }
} finally {
  console.log('[e2e] Restoring production web assets after the isolated test build...');
  const restoreCode = runWebBuild({
    ...process.env,
    VITE_TD_E2E: '0',
    TD_E2E_MODE: '0'
  });
  if (exitCode === 0 && restoreCode !== 0) {
    exitCode = restoreCode;
    failedStage = 'production web asset restore';
  }
}

if (exitCode !== 0) {
  console.error(
    `[e2e] FAILED: ${failedStage || 'unknown stage'} returned exit code ${exitCode}. `
    + 'The successful Vite output immediately above only restored production assets.'
  );
} else {
  console.log('[e2e] PASSED: all scenarios completed and production assets were restored.');
}

process.exit(exitCode);
