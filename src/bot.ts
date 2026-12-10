import { env } from './config/env.ts';
import { createChildLogger } from './config/logger.ts';
import './db/index.ts';
import { recapScheduler } from './services/schedulerService.ts';
import { whatsappManager } from './whatsapp/baileysManager.ts';

const log = createChildLogger('cli-bot');

async function bootstrapStandaloneBot() {
  log.info(
    {
      authMethod: env.WHATSAPP_AUTH_METHOD,
      databasePath: env.DATABASE_PATH,
      dailyRecapEnabled: env.DAILY_RECAP_ENABLED,
    },
    'Starting KasWA standalone WhatsApp Finance Bot'
  );

  recapScheduler.startOrRefresh();

  await whatsappManager.connect({
    method: env.WHATSAPP_AUTH_METHOD,
    phoneNumber: env.PAIRING_PHONE_NUMBER,
  });

  const handleShutdown = async (signal: string) => {
    log.info({ signal }, 'Shutting down KasWA bot gracefully...');
    await whatsappManager.disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void handleShutdown('SIGINT'));
  process.on('SIGTERM', () => void handleShutdown('SIGTERM'));
}

void bootstrapStandaloneBot();
