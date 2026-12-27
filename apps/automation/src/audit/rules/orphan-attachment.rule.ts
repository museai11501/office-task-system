import type { AnomalyFinding } from './burst-mutation.rule.js';

export function detectOrphanAttachments(
  _dbObjectKeys: ReadonlySet<string>,
  _s3ObjectKeys: ReadonlySet<string>,
): AnomalyFinding[] {
  // Stub: compares task_attachments metadata against S3 prefix listing.
  return [];
}
