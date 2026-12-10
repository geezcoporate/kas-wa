import cron, { type ScheduledTask } from 'node-cron';
import { createChildLogger } from '../config/logger.ts';
import {
  addSimulatorMessage,
  getDistinctUsers,
  getRuntimeSettings,
} from '../db/repository.ts';
import { whatsappManager } from '../whatsapp/baileysManager.ts';
import { formatDailyRecapMessage, getDailyRecap } from './financeService.ts';

const log = createChildLogger('scheduler');

export interface RecapDispatchReport {
  triggeredAt: string;
  recipients: Array<{
    userPhone: string;
    deliveredViaWhatsApp: boolean;
    messagePreview: string;
  }>;
}

class DailyRecapScheduler {
  private task: ScheduledTask | null = null;
  private activeCron = '';
  private lastRun: RecapDispatchReport | null = null;

  public startOrRefresh(): void {
    const settings = getRuntimeSettings();

    if (this.task) {
      this.task.stop();
      this.task = null;
    }

    if (!settings.dailyRecapEnabled) {
      this.activeCron = '';
      log.info('Daily recap cron scheduler is disabled');
      return;
    }

    const expression = cron.validate(settings.dailyRecapCron)
      ? settings.dailyRecapCron
      : '0 21 * * *';

    this.task = cron.schedule(
      expression,
      () => {
        void this.dispatchDailyRecap();
      },
      { timezone: settings.timezone }
    );
    this.activeCron = expression;

    log.info(
      { cron: expression, timezone: settings.timezone },
      'Daily recap cron job scheduled'
    );
  }

  public async dispatchDailyRecap(targetPhone?: string): Promise<RecapDispatchReport> {
    const settings = getRuntimeSettings();
    const phones = targetPhone
      ? [targetPhone]
      : settings.allowedNumbers.length > 0
        ? settings.allowedNumbers
        : getDistinctUsers();

    const report: RecapDispatchReport = {
      triggeredAt: new Date().toISOString(),
      recipients: [],
    };

    for (const phone of phones) {
      const recap = getDailyRecap(phone);
      const message = `⏰ *Rekap Otomatis 21:00 WIB*\n\n${formatDailyRecapMessage(recap)}`;

      let deliveredViaWhatsApp = false;
      if (whatsappManager.isConnected()) {
        try {
          deliveredViaWhatsApp = await whatsappManager.sendTextMessage(phone, message);
        } catch (err) {
          log.error({ err, phone }, 'Failed delivering daily recap via WhatsApp');
        }
      }

      // Mirror into simulator history so users can inspect scheduled recaps in the Web Dashboard
      addSimulatorMessage({
        userPhone: phone,
        sender: 'BOT',
        content: message,
      });

      report.recipients.push({
        userPhone: phone,
        deliveredViaWhatsApp,
        messagePreview: message,
      });
    }

    this.lastRun = report;
    log.info({ recipientCount: report.recipients.length }, 'Daily recap dispatched');
    return report;
  }

  public getStatus() {
    const settings = getRuntimeSettings();
    return {
      enabled: settings.dailyRecapEnabled,
      cronExpression: this.activeCron || settings.dailyRecapCron,
      timezone: settings.timezone,
      lastRun: this.lastRun,
    };
  }
}

export const recapScheduler = new DailyRecapScheduler();
