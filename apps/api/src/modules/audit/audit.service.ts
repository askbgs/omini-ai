import { Injectable } from '@nestjs/common';
import type { Tx } from '@omniai/database';
import type { RequestContext } from '../../common/context.js';

export type AuditAction =
  | 'user.deleted' | 'user.registered' | 'user.logged_in' | 'user.login_failed' | 'user.email_verified' | 'user.password_reset' | 'user.password_changed' | 'user.session_revoked'
  | 'org.created' | 'org.updated' | 'member.invited' | 'member.invite_revoked' | 'member.joined' | 'member.role_changed' | 'member.removed' | 'member.left'
  | 'credits.granted' | 'admin.ai_key_saved' | 'admin.ai_key_removed' | 'admin.ai_settings_changed' | 'admin.ai_model_changed' | 'admin.email_saved' | 'admin.email_removed'
  | 'knowledge.created' | 'knowledge.removed' | 'knowledge.document_removed' | 'agent.created' | 'agent.updated' | 'agent.removed' | 'agent.shared' | 'agent.unshared' | 'agent.visitor_removed' | 'agent.email_sent' | 'agent.api_called'
  | 'whatsapp.connected' | 'whatsapp.disconnected' | 'whatsapp.number_changed' | 'whatsapp.contact_removed'
  | 'workflow.created' | 'workflow.published' | 'workflow.activated' | 'workflow.deactivated' | 'workflow.removed' | 'integration.connected' | 'integration.removed' | 'admin.google_saved' | 'admin.google_login_on' | 'admin.google_login_off' | 'user.google_linked' | 'user.password_set' | 'admin.google_removed'
  | 'assistant.account_connected' | 'assistant.account_removed' | 'assistant.email_sent' | 'assistant.event_changed' | 'admin.microsoft_saved' | 'admin.microsoft_removed' | 'admin.speech_changed'
  | 'billing.started' | 'billing.trial' | 'billing.cancelled' | 'billing.refunded' | 'billing.refund_asked' | 'billing.chargeback' | 'billing.given' | 'credits.adjusted' | 'admin.plan_changed' | 'admin.billing_settings'
  | 'user.two_step_on' | 'user.two_step_off' | 'user.two_step_failed' | 'user.recovery_code_used' | 'user.recovery_codes_renewed' | 'member.role_created' | 'member.role_updated' | 'member.role_removed' | 'org.suspended' | 'org.unsuspended' | 'org.activity_exported'
  | 'admin.user_suspended' | 'admin.user_unsuspended' | 'admin.user_logged_out' | 'admin.user_confirmed' | 'admin.two_step_reset' | 'admin.staff_changed' | 'admin.platform_changed' | 'admin.activity_exported' | 'admin.failures_cleared' | 'support.opened' | 'support.answered' | 'support.closed'
  | 'admin.embedding_changed' | 'chat.shared' | 'chat.unshared';

@Injectable()
export class AuditService {
  /** Written in the caller's transaction, so an action and its audit entry commit together. */
  async record(tx: Tx, ctx: RequestContext, action: AuditAction, organizationId: string | null, metadata: Record<string, string> = {}) {
    await tx.auditLog.create({
      data: {
        action, organizationId, metadata,
        actorId: ctx.user?.id ?? null, actorName: ctx.user?.name ?? null, ipAddress: ctx.ip, requestId: ctx.requestId,
      },
    });
  }
}
