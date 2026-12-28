import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AccessGuard } from './common/access.guard.js';
import { ErrorFilter } from './common/http.js';
import { InfraModule } from './common/infra.module.js';
import { RateLimiter } from './common/rate-limiter.js';
import { AgentRunner } from './modules/agents/agent-runner.js';
import { AgentExecutionsController, AgentsController } from './modules/agents/agents.controller.js';
import { AgentsService } from './modules/agents/agents.service.js';
import { AdminAiController } from './modules/ai/admin-ai.controller.js';
import { AiController } from './modules/ai/ai.controller.js';
import { AiService } from './modules/ai/ai.service.js';
import { TextService } from './modules/ai/text.service.js';
import { AuditService } from './modules/audit/audit.service.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthService } from './modules/auth/auth.service.js';
import { SessionService } from './modules/auth/session.service.js';
import { ChatController, SharedChatController } from './modules/chat/chat.controller.js';
import { ChatService } from './modules/chat/chat.service.js';
import { GenerationService } from './modules/chat/generation.service.js';
import { BillingController } from './modules/credits/billing.controller.js';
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
import { UsersController } from './modules/users/users.controller.js';

/** Identity and tenancy: the core every later module depends on. */
@Module({
  controllers: [AuthController, UsersController, OrganizationsController, BillingController, DashboardController, NotificationsController, HealthController, AdminEmailController],
  providers: [
    AuditService, AuthService, CreditsService, MailService, OrganizationsService, RateLimiter, SessionService,
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
  exports: [AuditService, CreditsService, MailService],
})
export class CoreModule {}

@Module({ imports: [CoreModule], controllers: [AiController, AdminAiController], providers: [AiService, TextService], exports: [AiService, TextService] })
export class AiModule {}

@Module({ imports: [CoreModule, AiModule], controllers: [ChatController, SharedChatController], providers: [ChatService, GenerationService] })
export class ChatModule {}

@Module({ imports: [CoreModule, AiModule], controllers: [KnowledgeController], providers: [KnowledgeService], exports: [KnowledgeService] })
export class KnowledgeModule {}

@Module({ imports: [CoreModule, AiModule, KnowledgeModule], controllers: [AgentsController, AgentExecutionsController], providers: [AgentsService, AgentRunner] })
export class AgentsModule {}

@Module({ imports: [CoreModule, AiModule], controllers: [ImagesController, VideosController, MediaController], providers: [MediaService, StoryboardsService] })
export class MediaModule {}

@Module({ imports: [CoreModule, AiModule, KnowledgeModule], controllers: [WhatsappWebhookController, WhatsappController], providers: [ChannelService, ConnectionsService, InboxService, IncomingService] })
export class WhatsappModule {}

@Module({ imports: [InfraModule, CoreModule, AiModule, ChatModule, KnowledgeModule, AgentsModule, MediaModule, WhatsappModule] })
export class AppModule {}
