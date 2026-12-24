/**
 * `request.create` (spec 054 FR-009). Off unless `AI_REQUEST_CREATE_ENABLED=1`: assistant
 * directories review a fixed tool list, so every place that would reveal the tool asks here.
 */
export function requestCreateEnabled(): boolean {
  return process.env.AI_REQUEST_CREATE_ENABLED === '1';
}
