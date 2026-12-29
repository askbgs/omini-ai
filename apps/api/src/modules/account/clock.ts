import { Injectable, type BeforeApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { AccountService } from './account.service.js';

/** Finishes interrupted removals. Several copies of the API may do this: a lock keeps them apart. */
@Injectable()
export class AccountClock implements OnModuleInit, BeforeApplicationShutdown {
  private timer?: NodeJS.Timeout;
  constructor(private readonly account: AccountService) {}
  onModuleInit() { this.timer = setInterval(() => void this.account.sweep().catch(() => undefined), 300_000).unref(); }
  beforeApplicationShutdown() { clearInterval(this.timer); }
}
