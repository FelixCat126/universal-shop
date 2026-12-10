# 生产 nginx 配置快照

## 这是什么

- `conf.d/` ← 生产机 `/etc/nginx/conf.d/` 的快照（2026-11-23 采集，eshop.conf 于 2026-12-10 更新）
- `snippets/` ← 生产机 `/etc/nginx/snippets/` 的快照（第 99 轮新增，见下）

## 为什么要有它

这台机器上 **6 个域名站点共用同一个 nginx**：

| 域名 | 后端 | 归属 |
|---|---|---|
| `cider-bar.com` / `www.` | `127.0.0.1:3002`（cider_web docker） | 批发商城 |
| `eshop.cider-bar.com` | `127.0.0.1:3000`（PM2） | **本项目（universal-shop）** |
| `ctime.cider-bar.com` | `127.0.0.1:13100`（next-server） | ctime |
| `game.cider-bar.com` | 静态目录 `/var/www/game.cider-bar.com/site` | game |
| `mp.cider-bar.com` | `127.0.0.1:8787`（aether-gateway） | motorprice |
| `robot.cider-bar.com` | `127.0.0.1:8080`（PM2） | robot-cockpit |

**部署脚本不管理 `/etc/nginx`**（`scripts/deploy-on-server.sh` 的 rsync 只同步项目目录），
所以在这之前，生产 nginx 配置**完全没有版本控制** ——
改了什么、为什么改，只能靠记忆和服务器上的历史文件。

这份快照解决两件事：
1. **可追溯**：改了哪些配置、为什么改，仓库里有记录
2. **可恢复**：机器重建 / 配置被误改时，有一份可对照的基线

## ⚠️ 重要：改这里**不会**自动生效

生效的是服务器上的 `/etc/nginx/conf.d/`。改完仓库里的文件，要手动同步：

```bash
scp deploy/nginx/conf.d/*.conf root@<host>:/etc/nginx/conf.d/
scp deploy/nginx/snippets/*.conf root@<host>:/etc/nginx/snippets/
ssh root@<host> 'nginx -t && systemctl reload nginx'
```

**必须先 `nginx -t`**：测试不过就别 reload。
（`reload` 失败时 nginx 会继续用内存里的旧配置，看起来"没事"，
但磁盘上的坏配置会在**下次重启时**让 nginx 起不来。）

**服务器上的才是权威**，仓库这份是**快照**。两者不一致时以服务器为准，
但差异本身通常意味着"有人改了服务器没同步仓库" —— 那是需要补的债。

## 只改了 eshop 的哪些地方

第 52 轮只动了 `eshop.conf`（本项目自己的站点），**其余站点配置一字未改**：

1. **HTTP/3（QUIC）**
   ```nginx
   listen 443 ssl;
   listen 443 quic reuseport;
   http2 on;
   ```
   需要阿里云安全组放行 **UDP 443**（TCP 443 早已放行）。
   未放行也不会坏 —— 客户端自动回退 HTTP/2，只是没有 QUIC 收益。

2. **gzip**
   静态资源（`/portal/assets/*.js`，288KB）此前**完全未压缩** ——
   Express 的 `compression()` 只管得到达应用层的响应，
   而静态文件是 nginx 直接吐的，绕过了它。
   放在 server 块内，**只影响本站点**。

## 第 100 轮：限流回 429 + 放宽动态限流（治 NAT 误伤）

两个改动（都只动 `eshop.conf`）：

1. **`limit_req_status 429`**（原来默认 503）
   503 的语义是「服务不可用」—— 监控会把限流超限当成"服务挂了"告警；
   429 Too Many Requests 才是 RFC 6585 的正确语义，
   也与应用层 express-rate-limit 的 429 对齐。

2. **rate 30r/s → 100r/s，burst 50 → 200**
   限流按 `$binary_remote_addr`（客户端 IP）算，而泰国移动网络大量用户
   共用运营商 NAT 的少数出口 IP —— 30r/s 时几十个用户同时逛就能把一个
   IP 打满，**正常顾客被拒**。实测：放宽后 60 并发动态请求全 200
   （放宽前 7 个被拒）；400 连发仍会得到 183 个 429（滥用照拦）。

   敏感路径的防滥用**不靠这里**：loginLimiter / passwordResetLimiter /
   exportLimiter 在应用层按端点独立计数，这里只是兜底。

## 第 99 轮：静态资源不再被限流

**症状**：管理端商品列表页打开后，有的样式没生效、商品图裂开；
浏览器控制台报
`Refused to apply style from '.../Products-xxx.css' because its MIME type ('text/html')`。

**根因**：`limit_req` 挂在 `location /` 上，**连 JS/CSS/图片一起限**
（`rate=30r/s burst=50`）。一个商品列表页一加载就是 17 张图 + 十几个分包
≈ 50 个并发请求 —— 实测 60 个并发里有 **8 个被 503 打掉**，
而 nginx 的 `limit_req` 超限默认回 **503 + HTML 错误页**，
于是浏览器拿到的是 HTML 而不是 CSS。

**改法**：静态路径各自一个 `location ^~`，**不带** `limit_req`：

```nginx
location ^~ /portal/assets/  { include /etc/nginx/snippets/eshop-proxy-common.conf; }
location ^~ /admin/assets/   { include /etc/nginx/snippets/eshop-proxy-common.conf; }
location ^~ /partner/assets/ { include /etc/nginx/snippets/eshop-proxy-common.conf; }
location ^~ /uploads/        { include /etc/nginx/snippets/eshop-proxy-common.conf; }

location / {
    limit_req zone=eshop_rate_limit burst=50 nodelay;
    include /etc/nginx/snippets/eshop-proxy-common.conf;
}
```

动态请求（页面 + `/api`）**仍然限流** —— 改完复测：静态 60 并发全 200，
`/api/products` 60 并发仍有 7 个被限。

### `snippets/eshop-proxy-common.conf` 为什么不在 `conf.d/`

`/etc/nginx/conf.d/` 是 nginx 在 **http 层** include 的，
而 `proxy_pass` 只允许出现在 `location` 里 → 放进去 `nginx -t` 直接报
`"proxy_pass" directive is not allowed here`。
所以它放在 `/etc/nginx/snippets/`，只被各个 `location` include。

抽成一份是为了让"不限流的 location"与主 location **共用同一套反代参数**
—— 两处各写一份，以后改超时/头就会漏掉一边。

## 证书

所有站点共用一张 SAN 证书 `/etc/letsencrypt/live/cider-bar-subs/`
（覆盖 eshop / ctime / game / mp / robot 五个域名），由 certbot 续期。

**certbot 用的是 nginx authenticator + installer** —— 续期时会**改写配置并 reload nginx**。
换 nginx 版本后必须验一次：

```bash
certbot renew --dry-run
```
