import { AsyncLocalStorage } from 'node:async_hooks';

export interface DbFailureContext {
  tableName: string;
  operation: string;
  dbErrorCode: string;
  detailMessage: string;
  stackTrace?: string | null;
}

export interface RequestMonitorContext {
  errorCode: string;
  lastDbError?: DbFailureContext | null;
}

export const requestMonitorStorage = new AsyncLocalStorage<RequestMonitorContext>();
