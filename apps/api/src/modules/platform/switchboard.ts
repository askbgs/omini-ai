import { Injectable } from '@nestjs/common';
import { FEATURES, platformSettingsSchema, type Feature, type PlatformSettings } from '@omniai/shared';
import { Database } from '../../common/infra.module.js';

export const PLATFORM_KEY = 'platform';
/** Other copies of the API notice a change after this long. */
const FRESH_MS = 5000;

/** What the administrators have switched on, and for whom. Asked on every request, so it is kept for a moment. */
@Injectable()
export class Switchboard {
  private kept: { value: Promise<PlatformSettings>; until: number } | null = null;
  constructor(private readonly db: Database) {}

  settings(): Promise<PlatformSettings> {
    if (!this.kept || this.kept.until < Date.now()) {
      const value = this.db.system.systemSetting.findUnique({ where: { key: PLATFORM_KEY } }).then((row) => platformSettingsSchema.parse(row?.value ?? {}));
      value.catch(() => { this.kept = null; });
      this.kept = { value, until: Date.now() + FRESH_MS };
    }
    return this.kept.value;
  }
  forget() { this.kept = null; }

  async open(organizationId: string | null, feature: Feature): Promise<boolean> {
    const f = (await this.settings()).features[feature];
    return !f || f.mode === 'ON' || (f.mode === 'SOME' && !!organizationId && f.workspaces.includes(organizationId));
  }
  async features(organizationId: string): Promise<Feature[]> { const on = await Promise.all(FEATURES.map((f) => this.open(organizationId, f))); return FEATURES.filter((_, i) => on[i]); }
  /** For work that nobody asked for just now: schedules, incoming messages, waiting runs. */
  async mayWork(organizationId: string, feature: Feature): Promise<boolean> {
    if (!(await this.open(organizationId, feature))) return false;
    return (await this.db.system.organization.count({ where: { id: organizationId, suspendedAt: null, deletedAt: null } })) > 0;
  }
}
