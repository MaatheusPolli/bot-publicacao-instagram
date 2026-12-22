export function evaluateHealth({ now = Date.now(), lastTickAt, backupConfigured = false, startedAt = now, lastBackupAt = null }) {
  const issues = [];
  if (!Number.isFinite(lastTickAt) || now - lastTickAt > 10 * 60_000) issues.push('scheduler_stale');
  if (backupConfigured) {
    if (!lastBackupAt && now - startedAt > 10 * 60_000) issues.push('backup_missing');
    if (lastBackupAt && now - lastBackupAt > 26 * 60 * 60_000) issues.push('backup_stale');
  }
  return { ok: issues.length === 0, issues };
}
