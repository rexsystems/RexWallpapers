/** PM2: wallpaper generator 24/7 (Cloudflare Workers AI free tier) */
module.exports = {
  apps: [
    {
      name: 'wp-generator',
      cwd: '/var/www/rexwallpapers',
      script: 'scripts/generate-wallpapers.mjs',
      args: '--loop',
      interpreter: 'node',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_restarts: 50,
      min_uptime: '10s',
      restart_delay: 15000,
      // Logs under ~/.pm2/logs/ by default; also keep local copies:
      out_file: 'logs/generator-out.log',
      error_file: 'logs/generator-err.log',
      merge_logs: true,
      time: true,
    },
  ],
}
