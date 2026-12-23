#!/usr/bin/env node
// Local development: db and storage in Docker, API (cargo run) and web (Vite) on the host.
//
//   node scripts/dev.mjs
//
// Reads .env.local (staging and production use .env), starts `db` and `storage` with compose, then runs
// the API and, once that answers, the Vite dev server, with prefixed logs. Ctrl+C stops both; db and storage
// keep running (`npm run infra:down` stops them). See docs/DEVELOPMENT.md.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const isWin = process.platform === 'win32'
const color = (n) => (s) => (process.stdout.isTTY ? `\x1b[${n}m${s}\x1b[0m` : s)
const [cyan, magenta, red, dim] = [color(36), color(35), color(31), color(2)]

function readEnv(file) {
  const out = {}
  if (!existsSync(file)) return out
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (m && !line.trimStart().startsWith('#')) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return out
}

const envFile = '.env.local'
const dotenv = readEnv(join(root, envFile))
const env = (k, d) => process.env[k] || dotenv[k] || d
if (!existsSync(join(root, envFile))) {
  console.error(red(`No ${envFile} found. Run: cp .env.example ${envFile}  (set the secrets), then try again.`))
  process.exit(1)
}

const apiPort = env('DEV_API_PORT', '8080')
const webPort = env('DEV_WEB_PORT', '5173')
const dbPort = env('DB_PORT', '5432')
const storagePort = env('STORAGE_PORT', '9000')
const scratch = join(tmpdir(), 'geohub-dev')

// npm sits next to node, which is not always on PATH (version managers)
process.env.PATH = `${dirname(process.execPath)}${delimiter}${process.env.PATH}`

const need = (cmd, hint) => {
  const r = spawnSync(cmd, ['--version'], { stdio: 'ignore', shell: isWin })
  if (r.status !== 0) {
    console.error(red(`'${cmd}' not found. ${hint}`))
    process.exit(1)
  }
}
need('docker', 'Install Docker Desktop.')
need('cargo', 'Install Rust (rustup).')
need('npm', 'Install Node.js 24.')

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: isWin, ...opts })

// 1. db and storage
console.log(cyan('› starting db and storage'))
if (run('docker', ['compose', '--env-file', envFile, 'up', '-d', '--wait', 'db', 'storage']).status !== 0) {
  console.error(red('docker compose could not start db and storage.'))
  process.exit(1)
}
const project = env('COMPOSE_PROJECT_NAME', 'geohub')
const clash = spawnSync('docker', ['ps', '--filter', `name=^${project}-api$`, '--format', '{{.Names}}'], { encoding: 'utf8', shell: isWin })
if (clash.stdout?.trim()) {
  console.warn(red(`! the ${project}-api container is also running on the same database; two APIs run migrations and schedulers twice. Stop it with: docker compose --env-file .env.local stop api web`))
}

// 2. the import worker binary sits next to the API binary, and `cargo run` builds only the API
console.log(cyan('› building geohub-ingest'))
if (run('cargo', ['build', '-p', 'geohub-ingest']).status !== 0) process.exit(1)

if (!existsSync(join(root, 'apps/web/node_modules'))) {
  console.log(cyan('› installing web dependencies (npm ci)'))
  if (run('npm', ['ci'], { cwd: join(root, 'apps/web') }).status !== 0) process.exit(1)
}

// The API also reads .env by itself, for whatever is not set here. That file is staging's or production's:
// an empty value counts as unset and keeps its settings out of development.
const notOurs = Object.fromEntries(Object.keys(readEnv(join(root, '.env'))).map((k) => [k, '']))

const apiEnv = {
  ...notOurs,
  ...dotenv,
  ...process.env,
  APP_ENV: 'development',
  BIND_ADDR: `127.0.0.1:${apiPort}`,
  DATABASE_URL: `postgres://${env('POSTGRES_USER', 'geohub')}:${encodeURIComponent(env('POSTGRES_PASSWORD', ''))}@127.0.0.1:${dbPort}/${env('POSTGRES_DB', 'geohub')}`,
  JWT_SECRET: env('JWT_SECRET', ''),
  GEOHUB_SECRETS_KEY: env('GEOHUB_SECRETS_KEY', ''),
  S3_ENDPOINT: `http://127.0.0.1:${storagePort}`,
  S3_PUBLIC_ENDPOINT: `http://localhost:${storagePort}`,
  S3_BUCKET: env('S3_BUCKET', 'geohub'),
  S3_REGION: env('S3_REGION', 'us-east-1'),
  S3_ACCESS_KEY: env('S3_ACCESS_KEY', ''),
  S3_SECRET_KEY: env('S3_SECRET_KEY', ''),
  GEOHUB_INGEST_TMP: join(scratch, 'ingest'),
  GEOHUB_EXPORT_TMP: join(scratch, 'export'),
  GEOHUB_ORG_SLUG: env('GEOHUB_ORG_SLUG', 'geohub'),
  GEOHUB_ORG_NAME: env('GEOHUB_ORG_NAME', 'GeoHub'),
  GEOHUB_ADMIN_USERNAME: env('GEOHUB_ADMIN_USERNAME', ''),
  GEOHUB_ADMIN_EMAIL: env('GEOHUB_ADMIN_EMAIL', ''),
  GEOHUB_ADMIN_PASSWORD: env('GEOHUB_ADMIN_PASSWORD', ''),
  RUST_LOG: env('RUST_LOG', 'info,tower_http=warn')
}
const webEnv = { ...process.env, VITE_API_PROXY_TARGET: `http://localhost:${apiPort}` }

// 3. the two long-running processes
const children = []
let stopping = false
function start(name, paint, cmd, args, cwd, childEnv) {
  const child = spawn(cmd, args, { cwd, env: childEnv, shell: isWin, detached: !isWin, stdio: ['ignore', 'pipe', 'pipe'] })
  const tag = paint(`[${name}]`.padEnd(6))
  const pipe = (stream, out) => {
    let buf = ''
    stream.on('data', (d) => {
      buf += d.toString()
      const lines = buf.split(/\r?\n/)
      buf = lines.pop() ?? ''
      for (const l of lines) out.write(`${tag} ${l}\n`)
    })
  }
  pipe(child.stdout, process.stdout)
  pipe(child.stderr, process.stderr)
  child.on('exit', (code) => {
    if (!stopping) {
      console.error(red(`[${name}] exited (${code ?? 'signal'}); stopping the other process`))
      stop(code ?? 1)
    }
  })
  children.push(child)
}

function kill(child) {
  if (child.exitCode !== null || !child.pid) return
  if (isWin) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  else {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      /* already gone */
    }
  }
}
function stop(code = 0) {
  if (stopping) return
  stopping = true
  children.forEach(kill)
  console.log(dim('\nstopped the API and the web app. db and storage are still running (npm run infra:down).'))
  setTimeout(() => process.exit(code), 300)
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

// Compiling the API can take a minute or more. The web app starts after it, so no page opens without an API.
async function answers(url) {
  while (!stopping) {
    try {
      if ((await fetch(url)).ok) return !stopping
    } catch {
      /* still compiling or starting */
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  return false
}

start('api', magenta, 'cargo', ['run', '-p', 'geohub-api'], root, apiEnv)
console.log(cyan('› waiting for the API; the web app starts after it'))
if (await answers(`http://127.0.0.1:${apiPort}/health`)) {
  start('web', cyan, 'npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', webPort, '--strictPort'], join(root, 'apps/web'), webEnv)

  // 4. say when it is ready
  if (await answers(`http://127.0.0.1:${webPort}/`)) {
    console.log(cyan(`\n✔ ready  web http://localhost:${webPort}  ·  API http://localhost:${apiPort}  ·  Ctrl+C to stop\n`))
  }
}
