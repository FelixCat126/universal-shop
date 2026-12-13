/** 独立 request.newContext 也必须跟随当前 Playwright 分片的 baseURL。 */
export const E2E_BASE_URL = process.env.E2E_BASE_URL ||
  `http://127.0.0.1:${process.env.E2E_PORT || 3000}`
