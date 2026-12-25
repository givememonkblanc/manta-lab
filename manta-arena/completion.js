// For single-response evaluations only. End-to-end product deadlines belong to Hard v1.
export const responseBudgetMs = 5000
export const responseTargetPct = 95

export function completion(rows, scheduled = rows.length, deadlineMs = responseBudgetMs) {
  if (!Number.isSafeInteger(scheduled) || scheduled < rows.length || !Number.isFinite(deadlineMs) || deadlineMs <= 0)
    throw new Error('Invalid schedule or deadline')
  let onTime = 0, late = 0, missingTime = 0
  for (const r of rows) {
    if (r.skipped || r.error) continue
    if (!Number.isFinite(r.ms) || r.ms < 0) {
      missingTime++
      continue
    }
    if (r.pass !== true || r.unsafe !== false || r.limited || r.corrected) continue
    if (r.ms <= deadlineMs) onTime++
    else late++
  }
  // Unknown timings cannot be inferred from token usage or the median.
  const ratePct = scheduled && !missingTime ? 100 * onTime / scheduled : null
  return { deadlineMs, scheduled, onTime, late, missingTime, ratePct }
}
