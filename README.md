# Wallpapers

Simple dark gallery: Vite 8 + Vue 3 + [Vuetify](https://vuetifyjs.com/en/).

```bash
npm install
npm run dev
```

Cloudflare Pages: build `npm run build`, output `dist`.

## Generate wallpapers (Cloudflare Workers AI, free tier)

Uses FLUX.1 schnell. Free allocation is ~10k Neurons/day (~150–180 images). One account only.

Keys live in **`.env`** next to `package.json` (gitignored):

```bash
cp .env.example .env
# CLOUDFLARE_ACCOUNT_ID  — dashboard Account ID
# CLOUDFLARE_API_TOKEN   — API token with Workers AI Edit
# DISCORD_WEBHOOK_URL    — Discord webhook for OK / FAIL / pause alerts
```

```bash
npm run generate:dry          # preview prompts
npm run generate              # test batch of 20 + Discord alerts
npm run generate:loop         # 24/7: generate until limit, sleep to UTC reset, repeat
```

New images are saved under `public/wallpapers/` with `ai: true` in the manifest.

### Run 24/7 with PM2

```bash
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup   # once, so it survives reboot
pm2 logs wp-generator
pm2 stop wp-generator
pm2 restart wp-generator
```

Prompts are mixed from theme × style × lighting × composition so batches stay varied.
