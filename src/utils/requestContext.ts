import { AsyncLocalStorage } from 'node:async_hooks';

export type ApiUserKind = 'USER';

export interface RequestContextStore {
  callId?: string;
  inboundMethod?: string;
  inboundPath?: string;
  inboundRequestLogRef?: string;
  apiUserId?: string;
  apiUserKind?: ApiUserKind;
}

const requestContext = new AsyncLocalStorage<RequestContextStore>();

export function runWithRequestContext<T>(initial: RequestContextStore, fn: () => T): T {
  return requestContext.run({ ...initial }, fn);
}

export function getRequestContext(): RequestContextStore | undefined {
  return requestContext.getStore();
}

export function updateRequestContext(patch: Partial<RequestContextStore>): void {
  const store = requestContext.getStore();
  if (!store) return;
  Object.assign(store, patch);
}

export function getCallId(): string | undefined {
  return requestContext.getStore()?.callId;
}

export function setAuthenticatedUserContext(apiUserId: string, apiUserKind: ApiUserKind): void {
  updateRequestContext({ apiUserId, apiUserKind });
}
