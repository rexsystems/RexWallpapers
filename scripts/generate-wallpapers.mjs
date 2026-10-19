#!/usr/bin/env node
/**
 * Generate wallpapers via Cloudflare Workers AI (FLUX.1 schnell).
 *
 * Keys go in project-root `.env` (never commit it):
 *   CLOUDFLARE_ACCOUNT_ID=
 *   CLOUDFLARE_API_TOKEN=
 *   DISCORD_WEBHOOK_URL=
 *
 * Usage:
 *   node scripts/generate-wallpapers.mjs --count 20
 *   node scripts/generate-wallpapers.mjs --count 10 --aspect mixed
 *   node scripts/generate-wallpapers.mjs --aspect desktop
 *   node scripts/generate-wallpapers.mjs --loop
 *
 * Aspect (default mixed):
 *   mixed   ~55% desktop 16:9 (1920x1080 crop) + ~45% square 1024
 *   desktop always 16:9 desktop
 *   square  always 1024x1024
 *
 * Free tier: ~10k Neurons/day. One account only.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { buildPrompt, pickAspect, resolveAspectMode } from './prompts.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const OUTPUT_DIR = join(ROOT, 'public', 'wallpapers')
const OUTPUT_URL_PREFIX = '/wallpapers'
const MANIFEST_PATH = join(ROOT, 'public', 'manifest.json')
const USED_PROMPTS_PATH = join(ROOT, 'scripts', '.used-prompts.json')
const MODEL = '@cf/black-forest-labs/flux-1-schnell'

// Model always returns 1024x1024; we post-process for desktop 16:9.
const STEPS = 4
const DELAY_MS = 1500
const DESKTOP_W = 1920
const DESKTOP_H = 1080

function loadEnvFile() {
  const envPath = join(ROOT, '.env')
  if (!existsSync(envPath)) return
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const i = t.indexOf('=')
    if (i === -1) continue
    const key = t.slice(0, i).trim()
    let val = t.slice(i + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    if (!process.env[key]) process.env[key] = val
  }
}

function parseArgs(argv) {
  let count = 20
  let dryRun = false
  let loop = false
  let aspect = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--count' && argv[i + 1]) count = Math.max(1, Number(argv[++i]) || 20)
    if (argv[i] === '--dry-run') dryRun = true
    if (argv[i] === '--loop') loop = true
    if (argv[i] === '--aspect' && argv[i + 1]) aspect = argv[++i]
  }
  return { count, dryRun, loop, aspect }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function loadJson(path, fallback) {
  if (!existsSync(path)) return fallback
  return JSON.parse(readFileSync(path, 'utf8'))
}

function saveJson(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
}

function loadUsedPrompts() {
  const data = loadJson(USED_PROMPTS_PATH, { hashes: [] })
  return new Set(data.hashes || [])
}

function saveUsedPrompts(set) {
  const hashes = [...set].slice(-5000)
  saveJson(USED_PROMPTS_PATH, { hashes })
}

function hashPrompt(prompt) {
  let h = 0
  for (let i = 0; i < prompt.length; i++) h = (Math.imul(31, h) + prompt.charCodeAt(i)) | 0
  return String(h)
}

function nextUniquePrompt(used, aspectMode) {
  const aspect = pickAspect(aspectMode)
  for (let attempt = 0; attempt < 80; attempt++) {
    const built = buildPrompt(aspect)
    const h = hashPrompt(built.prompt)
    if (!used.has(h)) {
      used.add(h)
      return built
    }
  }
  const built = buildPrompt(aspect)
  built.prompt += `, variation ${Date.now()}`
  used.add(hashPrompt(built.prompt))
  return built
}

/** Cloudflare returns square; crop+scale to 16:9 desktop via ffmpeg. */
function toDesktopWallpaper(rawPath, outPath) {
  const r = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-i', rawPath,
      '-vf', `crop=iw:iw*9/16,scale=${DESKTOP_W}:${DESKTOP_H}`,
      '-q:v', '3',
      outPath,
    ],
    { encoding: 'utf8' },
  )
  if (r.status !== 0) {
    throw new Error(`ffmpeg failed: ${(r.stderr || r.stdout || '').slice(-400)}`)
  }
}

function nextFileBase(manifest) {
  return manifest.wallpapers.reduce((m, w) => Math.max(m, w.id || 0), 0) + 1
}

function uniqueFilename(base, category, slug) {
  let name = `${category}-${slug}-${String(base).padStart(4, '0')}.jpg`
  let n = 2
  while (existsSync(join(OUTPUT_DIR, name))) {
    name = `${category}-${slug}-${String(base).padStart(4, '0')}_${n}.jpg`
    n++
  }
  return name
}

function msUntilNextUtcMidnight() {
  const now = new Date()
  const next = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0, 5, 0, 0, // +5 min buffer after reset
  ))
  return Math.max(60_000, next.getTime() - now.getTime())
}

function formatDuration(ms) {
  const s = Math.ceil(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}

class ApiError extends Error {
  constructor(status, body) {
    super(`Cloudflare AI ${status}: ${body.slice(0, 500)}`)
    this.status = status
    this.body = body
  }
}

function isQuotaOrAuthError(err) {
  const status = err.status || 0
  if ([401, 402, 403, 429].includes(status)) return true
  return /429|402|401|403|10000|neurons|quota|rate.?limit|limited|exhausted/i.test(err.message || '')
}

let webhookDead = false
let webhookWarned = false

async function notifyDiscord(webhook, payload) {
  if (!webhook || webhookDead) return
  try {
    const res = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (res.status === 404) {
      webhookDead = true
      console.error(
        'Discord webhook is dead (404 Unknown Webhook).\n' +
          'Anyone with the URL can DELETE it — never paste it in chat.\n' +
          'Create a new webhook in Discord → Channel → Integrations → Webhooks,\n' +
          'then put ONLY the new URL in `.env` as DISCORD_WEBHOOK_URL=',
      )
      return
    }
    if (!res.ok) {
      const text = await res.text()
      console.error(`Discord webhook ${res.status}: ${text.slice(0, 200)}`)
    }
  } catch (err) {
    console.error(`Discord webhook failed: ${err.message}`)
  }
}

/** Per-image OK spam off by default (less noise + less likely to get nuked). Set DISCORD_VERBOSE=1 for every OK. */
function discordVerbose() {
  return process.env.DISCORD_VERBOSE === '1' || process.env.DISCORD_VERBOSE === 'true'
}

function embed({ title, description, color, fields = [] }) {
  return {
    embeds: [
      {
        title,
        description: description?.slice(0, 3500),
        color,
        fields: fields.slice(0, 20),
        timestamp: new Date().toISOString(),
        footer: { text: 'rexwallpapers generator' },
      },
    ],
  }
}

async function generateImage({ accountId, token, prompt }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${MODEL}`
  // FLUX.1 schnell on Workers AI only accepts prompt + steps (no seed/width/height).
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      prompt,
      steps: STEPS,
    }),
  })

  const contentType = res.headers.get('content-type') || ''

  if (!res.ok) {
    const text = await res.text()
    throw new ApiError(res.status, text)
  }

  if (contentType.includes('application/json')) {
    const json = await res.json()
    if (json.success === false) {
      const msg = JSON.stringify(json.errors || json)
      throw new ApiError(422, msg)
    }
    const b64 =
      json.result?.image ||
      json.result?.images?.[0] ||
      (typeof json.result === 'string' ? json.result : null)
    if (!b64) throw new Error(`Unexpected JSON shape: ${JSON.stringify(json).slice(0, 300)}`)
    return Buffer.from(b64, 'base64')
  }

  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < 1000) throw new Error('Response too small to be an image')
  return buf
}

/**
 * @param {{ count?: number|null, untilLimit?: boolean }} opts
 * untilLimit=true → keep going until 401/402/403/429/quota (no hard count).
 * @returns {{ ok: number, fail: number, stoppedForQuota: boolean, total: number }}
 */
async function runBatch({
  count = null,
  untilLimit = false,
  dryRun,
  accountId,
  token,
  webhook,
  used,
  label,
  aspectMode,
}) {
  const manifest = loadJson(MANIFEST_PATH, { wallpapers: [] })
  if (!Array.isArray(manifest.wallpapers)) manifest.wallpapers = []

  let nextId = nextFileBase(manifest)
  let ok = 0
  let fail = 0
  let stoppedForQuota = false
  let i = 0
  const unlimited = untilLimit || count == null

  console.log(
    `\n[${label}] Generating ${unlimited ? 'until rate/quota error' : `up to ${count}`} · aspect=${aspectMode} · steps=${STEPS}`,
  )

  while (true) {
    if (!unlimited && i >= count) break
    i++

    const built = nextUniquePrompt(used, aspectMode)
    const tag = built.aspect === 'desktop' ? 'desktop' : 'square'
    const file = uniqueFilename(nextId, `${built.category}-${tag}`, built.slug)
    const outPath = join(OUTPUT_DIR, file)
    const rawPath = join(OUTPUT_DIR, `.raw-${nextId}.jpg`)
    const progress = unlimited ? `#${i}` : `${i}/${count}`

    console.log(`[${progress}] [${tag}] ${built.category} · ${built.title}`)

    if (dryRun) {
      ok++
      nextId++
      if (!unlimited && i >= count) break
      continue
    }

    try {
      const bytes = await generateImage({ accountId, token, prompt: built.prompt })
      writeFileSync(rawPath, bytes)

      if (built.aspect === 'desktop') {
        toDesktopWallpaper(rawPath, outPath)
        try { unlinkSync(rawPath) } catch { /* ignore */ }
      } else {
        writeFileSync(outPath, bytes)
        try { unlinkSync(rawPath) } catch { /* ignore */ }
      }

      const finalBytes = readFileSync(outPath)
      const dims = built.aspect === 'desktop' ? `${DESKTOP_W}x${DESKTOP_H}` : '1024x1024'

      manifest.wallpapers.push({
        id: nextId,
        file,
        src: `${OUTPUT_URL_PREFIX}/${file}`,
        title: built.title,
        category: built.category,
        ai: true,
        aspect: built.aspect,
      })
      saveJson(MANIFEST_PATH, manifest)
      saveUsedPrompts(used)

      const kb = (finalBytes.length / 1024).toFixed(0)
      console.log(`  OK ${file} (${dims}, ${kb} KB)`)
      ok++
      nextId++

      if (discordVerbose()) {
        await notifyDiscord(
          webhook,
          embed({
            title: 'Wallpaper OK',
            color: 0x3ba55d,
            description: `**${built.title}**`,
            fields: [
              { name: 'File', value: file, inline: true },
              { name: 'Aspect', value: `${tag} (${dims})`, inline: true },
              { name: 'Category', value: built.category, inline: true },
              { name: 'Size', value: `${kb} KB`, inline: true },
              { name: 'Catalog total', value: String(manifest.wallpapers.length), inline: true },
            ],
          }),
        )
      }
    } catch (err) {
      fail++
      console.error(`  FAIL: ${err.message}`)
      try { unlinkSync(rawPath) } catch { /* ignore */ }

      await notifyDiscord(
        webhook,
        embed({
          title: 'Wallpaper FAILED',
          color: 0xed4245,
          description: err.message.slice(0, 1500),
          fields: [
            { name: 'Status', value: String(err.status || 'n/a'), inline: true },
            { name: 'Aspect', value: tag, inline: true },
            { name: 'Category', value: built.category, inline: true },
            { name: 'Title', value: built.title, inline: true },
            { name: 'Prompt', value: built.prompt.slice(0, 900) },
          ],
        }),
      )

      if (isQuotaOrAuthError(err)) {
        stoppedForQuota = true
        console.error('Quota/auth/rate limit hit. Pausing until UTC reset.')
        break
      }
    }

    await sleep(DELAY_MS)
  }

  return { ok, fail, stoppedForQuota, total: manifest.wallpapers.length }
}

async function waitForQuotaReset(webhook) {
  const waitMs = msUntilNextUtcMidnight()
  const until = new Date(Date.now() + waitMs).toISOString()
  console.log(`Sleeping ${formatDuration(waitMs)} until ~${until} (UTC free-tier reset)`)

  await notifyDiscord(
    webhook,
    embed({
      title: 'Generator paused (quota / auth limit)',
      color: 0xfaa61a,
      description: `Waiting **${formatDuration(waitMs)}** for Cloudflare free Neurons reset (00:00 UTC + buffer).\nResumes around \`${until}\`.`,
    }),
  )

  await sleep(waitMs)

  await notifyDiscord(
    webhook,
    embed({
      title: 'Generator resuming',
      color: 0x5865f2,
      description: 'UTC day rolled over. Starting next batch.',
    }),
  )
}

async function main() {
  loadEnvFile()
  const { count, dryRun, loop, aspect: aspectArg } = parseArgs(process.argv.slice(2))
  const aspectMode = resolveAspectMode(aspectArg || process.env.OUTPUT_ASPECT || 'mixed')

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
  const token = process.env.CLOUDFLARE_API_TOKEN
  const webhook = process.env.DISCORD_WEBHOOK_URL || ''

  if (!dryRun && (!accountId || !token)) {
    console.error(
      'Missing keys in `.env` at project root:\n' +
        '  CLOUDFLARE_ACCOUNT_ID=...\n' +
        '  CLOUDFLARE_API_TOKEN=...\n' +
        '  DISCORD_WEBHOOK_URL=...  (optional but recommended)\n' +
        'Copy from .env.example',
    )
    process.exit(1)
  }

  mkdirSync(OUTPUT_DIR, { recursive: true })
  const used = loadUsedPrompts()

  if (!loop) {
    await notifyDiscord(
      webhook,
      embed({
        title: dryRun ? 'Dry run started' : 'Batch started',
        color: 0x5865f2,
        description: `Count: **${count}** · aspect=**${aspectMode}** · FLUX.1 schnell · steps=${STEPS}`,
      }),
    )

    const result = await runBatch({
      count,
      dryRun,
      accountId,
      token,
      webhook,
      used,
      label: 'batch',
      aspectMode,
    })

    await notifyDiscord(
      webhook,
      embed({
        title: 'Batch finished',
        color: result.fail && !result.ok ? 0xed4245 : 0x3ba55d,
        description: `ok=${result.ok} fail=${result.fail} catalog=${result.total}` +
          (result.stoppedForQuota ? '\nStopped early: quota/auth/rate limit.' : ''),
      }),
    )

    console.log(`\nDone. ok=${result.ok} fail=${result.fail} total=${result.total}`)
    return
  }

  // 24/7 loop — no hard daily cap; run until Cloudflare returns quota/auth/rate-limit.
  await notifyDiscord(
    webhook,
    embed({
      title: '24/7 generator started',
      color: 0x5865f2,
      description: `No daily cap · aspect=**${aspectMode}** · keeps going until 401/402/403/429/quota, then sleeps until UTC midnight.`,
    }),
  )

  console.log(`Loop mode on (until rate/quota error). Aspect=${aspectMode}. Ctrl+C to stop.`)

  while (true) {
    const dayLabel = new Date().toISOString().slice(0, 10)
    const result = await runBatch({
      untilLimit: true,
      dryRun: false,
      accountId,
      token,
      webhook,
      used,
      label: dayLabel,
      aspectMode,
    })

    await notifyDiscord(
      webhook,
      embed({
        title: `Paused (${dayLabel})`,
        color: 0xfaa61a,
        description: `ok=${result.ok} fail=${result.fail} catalog=${result.total}\nHit limit → sleeping until UTC reset.`,
      }),
    )

    await waitForQuotaReset(webhook)
  }
}

main().catch(async (err) => {
  console.error(err)
  loadEnvFile()
  await notifyDiscord(
    process.env.DISCORD_WEBHOOK_URL || '',
    embed({
      title: 'Generator crashed',
      color: 0xed4245,
      description: String(err?.stack || err).slice(0, 1800),
    }),
  )
  process.exit(1)
})
