import {
  isServiceEndpointAllowed,
  type ConfirmAttachmentRequest,
  type CreateTaskFromDocRequest,
  type HttpMethod,
  type PresignAttachmentRequest,
  type PresignAttachmentResponse,
  type ServiceAccountName,
  type TaskListQuery,
  type TaskRecord,
  type TaskRollupStats,
} from '@office-task/contracts';

export interface ServiceTokenProvider {
  getServiceToken(accountName: ServiceAccountName): Promise<string>;
}

export interface CoreApiRequestContext {
  accountName: ServiceAccountName;
  correlationId: string;
  idempotencyKey?: string;
}

export interface CoreApiClient {
  createTaskFromDoc(
    ctx: CoreApiRequestContext,
    payload: CreateTaskFromDocRequest,
  ): Promise<TaskRecord>;
  listTasks(ctx: CoreApiRequestContext, query: TaskListQuery): Promise<TaskRecord[]>;
  getRollupStats(ctx: CoreApiRequestContext): Promise<TaskRollupStats[]>;
  presignAttachment(
    ctx: CoreApiRequestContext,
    payload: PresignAttachmentRequest,
  ): Promise<PresignAttachmentResponse>;
  confirmAttachment(
    ctx: CoreApiRequestContext,
    payload: ConfirmAttachmentRequest,
  ): Promise<{ id: string }>;
}

/**
 * Guard invoked before every outbound service-to-service request.
 * Enforces deny-by-default allowlist locally in addition to Core API RBAC.
 */
export function assertServiceCallAllowed(
  accountName: ServiceAccountName,
  method: HttpMethod,
  routeTemplate: string,
  idempotencyKey?: string,
): void {
  if (!isServiceEndpointAllowed(accountName, method, routeTemplate)) {
    throw new Error(`ENDPOINT_NOT_ALLOWLISTED: ${accountName} cannot call ${method} ${routeTemplate}`);
  }
  if (method === 'POST' && !idempotencyKey) {
    throw new Error(`MISSING_IDEMPOTENCY_KEY: ${method} ${routeTemplate} requires Idempotency-Key`);
  }
}
