import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AccessGuard } from './common/access.guard.js';
import { ErrorFilter } from './common/http.js';
import { InfraModule } from './common/infra.module.js';
import { RateLimiter } from './common/rate-limiter.js';
import { AuditService } from './modules/audit/audit.service.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthService } from './modules/auth/auth.service.js';
import { SessionService } from './modules/auth/session.service.js';
import { BillingController } from './modules/credits/billing.controller.js';
import { CreditsService } from '@omniai/database';
import { DashboardController } from './modules/dashboard/dashboard.controller.js';
import { HealthController } from './modules/health/health.controller.js';
import { MailService } from './modules/mail/mail.service.js';
import { NotificationsController } from './modules/notifications/notifications.controller.js';
import { OrganizationsController } from './modules/organizations/organizations.controller.js';
import { OrganizationsService } from './modules/organizations/organizations.service.js';
import { UsersController } from './modules/users/users.controller.js';

/** Identity and tenancy: the core every later module depends on. */
@Module({
  controllers: [AuthController, UsersController, OrganizationsController, BillingController, DashboardController, NotificationsController, HealthController],
  providers: [
    AuditService, AuthService, CreditsService, MailService, OrganizationsService, RateLimiter, SessionService,
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
  exports: [AuditService, CreditsService, MailService],
})
export class CoreModule {}

@Module({ imports: [InfraModule, CoreModule] })
export class AppModule {}
