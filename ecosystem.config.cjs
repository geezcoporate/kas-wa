module.exports = {
  apps: [
    {
      name: 'kaswa-server',
      script: 'npx',
      args: 'tsx server.ts',
      instances: 1, // WAJIB 1 instance agar sesi Baileys & SQLite WAL tidak konflik
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
        TZ: 'Asia/Jakarta',
        WHATSAPP_AUTO_CONNECT: 'true',
      },
      error_file: './logs/kaswa-error.log',
      out_file: './logs/kaswa-out.log',
      merge_logs: true,
      time: true,
    },
    {
      name: 'kaswa-bot-cli',
      script: 'npx',
      args: 'tsx src/bot.ts',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '384M',
      env: {
        NODE_ENV: 'production',
        TZ: 'Asia/Jakarta',
      },
      error_file: './logs/bot-cli-error.log',
      out_file: './logs/bot-cli-out.log',
      merge_logs: true,
      time: true,
    },
  ],
};
