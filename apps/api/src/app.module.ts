import { Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { TinyAsr } from '@omniai/ai';
import type { Env } from '@omniai/shared/server';
import type { Logger } from 'pino';
import { AccessGuard } from './common/access.guard.js';
import { ErrorFilter } from './common/http.js';
import { ENV, InfraModule, LOGGER } from './common/infra.module.js';
import { RateLimiter } from './common/rate-limiter.js';
import { AgentRunner } from './modules/agents/agent-runner.js';
import { AgentExecutionsController, AgentsController } from './modules/agents/agents.controller.js';
import { AgentsService } from './modules/agents/agents.service.js';
import { AdminAiController } from './modules/ai/admin-ai.controller.js';
import { AiController } from './modules/ai/ai.controller.js';
import { AiService } from './modules/ai/ai.service.js';
import { SpeechService } from './modules/ai/speech.service.js';
import { TextService } from './modules/ai/text.service.js';
import { AdminAuditController, AuditController } from './modules/audit/audit.controller.js';
import { AuditReader } from './modules/audit/audit-reader.service.js';
import { TwoStepService } from './modules/auth/two-step.service.js';
import { PlatformAdminController, PlatformController } from './modules/platform/platform.controller.js';
import { MonitoringController, StatusController } from './modules/monitoring/monitoring.controller.js';
import { MonitoringService } from './modules/monitoring/monitoring.service.js';
import { Watch } from './modules/monitoring/watch.js';
import { PlatformService } from './modules/platform/platform.service.js';
import { Switchboard } from './modules/platform/switchboard.js';
import { AdminSupportController, SupportController } from './modules/support/support.controller.js';
import { SupportService } from './modules/support/support.service.js';
import { AuditService } from './modules/audit/audit.service.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthService } from './modules/auth/auth.service.js';
import { SessionService } from './modules/auth/session.service.js';
import { ChatController, SharedChatController } from './modules/chat/chat.controller.js';
import { ChatService } from './modules/chat/chat.service.js';
import { GenerationService } from './modules/chat/generation.service.js';
import { AdminBillingController } from './modules/billing/admin-billing.controller.js';
import { GoogleLoginController } from './modules/google-login/google-login.controller.js';
import { AccountClock } from './modules/account/clock.js';
import { AccountController } from './modules/account/account.controller.js';
import { AccountService } from './modules/account/account.service.js';
import { BillingController, BillingWebhookController, PaddlePageController, PricesController } from './modules/billing/billing.controller.js';
import { BillingService } from './modules/billing/billing.service.js';
import { BillingClock } from './modules/billing/clock.js';
import { PlansService } from './modules/billing/plans.service.js';
import { BillingSettings } from './modules/billing/settings.service.js';
import { CreditsService } from '@omniai/database';
import { DashboardController } from './modules/dashboard/dashboard.controller.js';
import { HealthController } from './modules/health/health.controller.js';
import { KnowledgeController } from './modules/knowledge/knowledge.controller.js';
import { KnowledgeService } from './modules/knowledge/knowledge.service.js';
import { AdminEmailController } from './modules/mail/admin-email.controller.js';
import { MailService } from './modules/mail/mail.service.js';
import { ImagesController, MediaController, VideosController } from './modules/media/media.controller.js';
import { MediaService } from './modules/media/media.service.js';
import { StoryboardsService } from './modules/media/storyboards.service.js';
import { NotificationsController } from './modules/notifications/notifications.controller.js';
import { OrganizationsController } from './modules/organizations/organizations.controller.js';
import { OrganizationsService } from './modules/organizations/organizations.service.js';
import { ChannelService } from './modules/whatsapp/channel.service.js';
import { ConnectionsService } from './modules/whatsapp/connections.service.js';
import { InboxService } from './modules/whatsapp/inbox.service.js';
import { IncomingService } from './modules/whatsapp/incoming.service.js';
import { WhatsappController, WhatsappWebhookController } from './modules/whatsapp/whatsapp.controller.js';
import { AssistantController } from './modules/assistant/assistant.controller.js';
import { AssistantService } from './modules/assistant/assistant.service.js';
import { AssistantClock } from './modules/assistant/clock.js';
import { AccountsService } from './modules/integrations/accounts.service.js';
import { AdminGoogleController, AdminMicrosoftController, GoogleCallbackController, IntegrationsController, MicrosoftCallbackController } from './modules/integrations/integrations.controller.js';
import { IntegrationsService } from './modules/integrations/integrations.service.js';
import { WorkflowEngine } from './modules/workflows/engine.js';
import { WorkflowStarter } from './modules/workflows/starter.js';
import { StepsService } from './modules/workflows/steps.js';
import { PublicWorkflowsController, WorkflowRunsController, WorkflowsController } from './modules/workflows/workflows.controller.js';
import { WorkflowsService } from './modules/workflows/workflows.service.js';
import { AgentShareController, PublicAgentsController } from './modules/visitors/visitors.controller.js';
import { VisitorsService } from './modules/visitors/visitors.service.js';
import { UsersController } from './modules/users/users.controller.js';

/** Asked everywhere, also by the modules below the core. */
@Global()
@Module({ providers: [Switchboard], exports: [Switchboard] })
export class SwitchModule {}

/** Identity and tenancy: the core every later module depends on. */
@Module({
  controllers: [AuthController, UsersController, OrganizationsController, DashboardController, NotificationsController, HealthController, AdminEmailController, AuditController, AdminAuditController, SupportController, AdminSupportController],
  providers: [
    AuditService, AuthService, CreditsService, MailService, OrganizationsService, PlansService, RateLimiter, SessionService, TwoStepService, AuditReader, SupportService,
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
  exports: [AuthService, AuditService, CreditsService, MailService, PlansService, SessionService, TwoStepService, OrganizationsService],
})
export class CoreModule {}

@Module({ imports: [CoreModule], controllers: [AiController, AdminAiController], providers: [AiService, TextService, SpeechService, { provide: TinyAsr, inject: [ENV, LOGGER], useFactory: (env: Env, logger: Logger) => new TinyAsr(env.SPEECH_DIR, (err) => logger.error({ err }, 'speech recognition stopped')) }], exports: [AiService, TextService, SpeechService, TinyAsr] })
export class AiModule {}

@Module({ imports: [CoreModule, AiModule], controllers: [ChatController, SharedChatController], providers: [ChatService, GenerationService] })
export class ChatModule {}

@Module({ imports: [CoreModule, AiModule], controllers: [KnowledgeController], providers: [KnowledgeService], exports: [KnowledgeService] })
export class KnowledgeModule {}

@Module({ imports: [CoreModule, AiModule, KnowledgeModule], controllers: [AgentsController, AgentExecutionsController], providers: [AgentsService, AgentRunner], exports: [AgentRunner, AgentsService] })
export class AgentsModule {}

@Module({ imports: [CoreModule, AiModule, KnowledgeModule], controllers: [AgentShareController, PublicAgentsController], providers: [VisitorsService] })
export class VisitorsModule {}

@Module({ imports: [CoreModule, AiModule], controllers: [ImagesController, VideosController, MediaController], providers: [MediaService, StoryboardsService] })
export class MediaModule {}

/** Only starts workflows, so that WhatsApp can do it without knowing the engine, which itself sends through WhatsApp. */
@Module({ providers: [WorkflowStarter], exports: [WorkflowStarter] })
export class WorkflowStartModule {}

@Module({ imports: [CoreModule, AiModule, KnowledgeModule, WorkflowStartModule], controllers: [WhatsappWebhookController, WhatsappController], providers: [ChannelService, ConnectionsService, InboxService, IncomingService], exports: [ChannelService, ConnectionsService] })
export class WhatsappModule {}

@Module({ imports: [CoreModule], controllers: [GoogleCallbackController, MicrosoftCallbackController, IntegrationsController, AdminGoogleController, AdminMicrosoftController], providers: [IntegrationsService, AccountsService], exports: [IntegrationsService, AccountsService] })
export class IntegrationsModule {}

@Module({ imports: [CoreModule, AiModule, AgentsModule, WhatsappModule, IntegrationsModule, WorkflowStartModule], controllers: [PublicWorkflowsController, WorkflowRunsController, WorkflowsController], providers: [WorkflowsService, WorkflowEngine, StepsService] })
export class WorkflowsModule {}

@Module({ imports: [CoreModule, AiModule, KnowledgeModule, AgentsModule, IntegrationsModule], controllers: [AssistantController], providers: [AssistantService, AssistantClock] })
export class AssistantModule {}

@Module({ imports: [CoreModule, AiModule], controllers: [BillingWebhookController, PaddlePageController, PricesController, BillingController, AdminBillingController], providers: [BillingService, BillingSettings, BillingClock], exports: [BillingService] })
export class BillingModule {}

@Module({ imports: [CoreModule, IntegrationsModule], controllers: [GoogleLoginController] })
export class GoogleLoginModule {}

/** Knows all the others, because everything of a person has to go. */
@Module({ imports: [CoreModule, BillingModule, IntegrationsModule, WhatsappModule], controllers: [AccountController], providers: [AccountService, AccountClock] })
export class AccountModule {}

@Module({ imports: [CoreModule, AiModule], controllers: [PlatformController, PlatformAdminController, StatusController, MonitoringController], providers: [PlatformService, MonitoringService, Watch] })
export class PlatformModule {}

@Module({ imports: [InfraModule, SwitchModule, CoreModule, AiModule, ChatModule, KnowledgeModule, AgentsModule, MediaModule, WhatsappModule, IntegrationsModule, WorkflowsModule, AssistantModule, BillingModule, AccountModule, GoogleLoginModule, VisitorsModule, PlatformModule] })
export class AppModule {}
