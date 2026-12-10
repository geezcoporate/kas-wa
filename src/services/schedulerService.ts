import cron, { type ScheduledTask } from 'node-cron';
import { createChildLogger } from '../config/logger.ts';
import {
  addSimulatorMessage,
  getApprovedUsers,
  getDistinctUsers,
  getRuntimeSettings,
  getUserRuntimeSettings,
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

  public async dispatchDailyRecap(target?: {
    userId?: number;
    userPhone: string;
  }): Promise<RecapDispatchReport> {
    const report: RecapDispatchReport = {
      triggeredAt: new Date().toISOString(),
      recipients: [],
    };

    const targets: Array<{ userId?: number; userPhone: string }> = [];

    if (target?.userPhone) {
      targets.push(target);
    } else {
      const approvedUsers = getApprovedUsers();
      if (approvedUsers.length > 0) {
        for (const u of approvedUsers) {
          if (!u.whatsappPhone) continue;
          const userSettings = getUserRuntimeSettings(u.id);
          if (!userSettings.dailyRecapEnabled) continue;
          targets.push({ userId: u.id, userPhone: u.whatsappPhone });
        }
      } else {
        // Fallback for standalone headless CLI without registered web users
        const settings = getRuntimeSettings();
        const phones =
          settings.allowedNumbers.length > 0 ? settings.allowedNumbers : getDistinctUsers();
        for (const phone of phones) {
          targets.push({ userPhone: phone });
        }
      }
    }

    for (const item of targets) {
      const recap = getDailyRecap(item.userPhone);
      const message = `⏰ *Rekap Otomatis 21:00 WIB*\n\n${formatDailyRecapMessage(recap)}`;

      let deliveredViaWhatsApp = false;
      try {
        if (typeof item.userId === 'number' && whatsappManager.isConnectedForUser(item.userId)) {
          deliveredViaWhatsApp = await whatsappManager.sendTextMessageForUser(
            item.userId,
            item.userPhone,
            message
          );
        } else if (whatsappManager.isConnected()) {
          deliveredViaWhatsApp = await whatsappManager.sendTextMessage(item.userPhone, message);
        }
      } catch (err) {
        log.error({ err, phone: item.userPhone }, 'Failed delivering daily recap via WhatsApp');
      }

      addSimulatorMessage({
        userPhone: item.userPhone,
        sender: 'BOT',
        content: message,
      });

      report.recipients.push({
        userPhone: item.userPhone,
        deliveredViaWhatsApp,
        messagePreview: message,
      });
    }

    this.lastRun = report;
    log.info({ recipientCount: report.recipients.length }, 'Daily recap dispatched');
    return report;
  }

  public getStatus(userId?: number) {
    const settings =
      typeof userId === 'number' ? getUserRuntimeSettings(userId) : getRuntimeSettings();
    return {
      enabled: settings.dailyRecapEnabled,
      cronExpression: this.activeCron || settings.dailyRecapCron,
      timezone: settings.timezone,
      lastRun: this.lastRun,
    };
  }
}

export const recapScheduler = new DailyRecapScheduler();
