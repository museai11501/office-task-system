import { redactSensitiveFields } from '@office-task/contracts';

export interface StructuredLogEntry {
  level: 'info' | 'warn' | 'error';
  message: string;
  correlation_id: string;
  context?: Record<string, unknown>;
}

export function formatStructuredLog(entry: StructuredLogEntry): string {
  const safeContext = entry.context ? redactSensitiveFields(entry.context) : undefined;
  return JSON.stringify({
    ts: new Date().toISOString(),
    level: entry.level,
    message: entry.message,
    correlation_id: entry.correlation_id,
    ...(safeContext !== undefined ? { context: safeContext } : {}),
  });
}

export function logStructuredEvent(entry: StructuredLogEntry): void {
  const line = formatStructuredLog(entry);
  if (entry.level === 'error') {
    console.error(line);
  } else if (entry.level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}
