#!/usr/bin/env node
/**
 * 兼容入口：历史上的自签名 HTTPS 独立 Express 启动脚本（`npm run start:production` / `start-https.sh`）。
 *
 * 为什么收口到标准入口：
 * 旧实现手工另起一个 Express，未挂 helmet、CORS 任意源反射、credentials 全开、
 * 50MB JSON 未认证直进内存、缺 globalLimiter / securityRoutes（验证码端点缺失导致
 * 风控触发后连验证码都拉不到）。安全中间件维护一套，绝不留第二套"裸奔后端"。
 *
 * 生产 HTTPS 由 Nginx 终止并反代 127.0.0.1:3000（见 deploy/nginx/ 与 deploy/RUNTIME.md）。
 */
import { startServer } from './src/server/app.js'

startServer()
