/**
 * External document system client skeleton (timeout, rate-limit, circuit-breaker hooks).
 */

export interface DocSystemClient {
  sendStatusCallback(params: {
    eventId: string;
    sourceSystem: string;
    sourceDocNo: string;
    targetStatus: string;
    eventVersion: number;
    correlationId: string;
  }): Promise<void>;
  fetchAttachmentStream(params: {
    url: string;
    expectedSha256: string;
    maxBytes: number;
  }): Promise<{ contentType: string; bytes: Uint8Array }>;
}
