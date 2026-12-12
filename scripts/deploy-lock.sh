#!/usr/bin/env bash
# 本地部署互斥锁（第 130 轮）。
#
# 为什么不能用"记得别同时跑"代替：
#   旧部署卡在 npm ci 时，第二个部署仍会继续跑回归；旧进程随后清理/重装
#   node_modules，会让正在执行的 vitest 突然找不到 tinypool 等依赖。
#   这不是测试 flake，而是两个发布流程互相破坏运行环境。
#
# 锁放在仓库外，避免触发 package.sh 的 dirty-tree 门禁。mkdir 在 macOS 与
# Linux 上都是原子操作，不依赖本机未必安装的 flock。异常断电/kill -9 留下的
# 锁不自动删：先让人核实没有部署在跑，避免自动回收时误删刚被换入的新锁。

deploy_lock_dir () {
  printf '%s\n' "${DEPLOY_LOCK_DIR:-${TMPDIR:-/tmp}/universal-shop-deploy.lock}"
}

deploy_lock_owner () {
  local lock_dir
  lock_dir="$(deploy_lock_dir)"
  if [[ -r "$lock_dir/pid" ]]; then
    IFS= read -r DEPLOY_LOCK_OWNER < "$lock_dir/pid" || true
  else
    DEPLOY_LOCK_OWNER=""
  fi
}

acquire_deploy_lock () {
  local lock_dir
  lock_dir="$(deploy_lock_dir)"
  if mkdir "$lock_dir" 2>/dev/null; then
    printf '%s\n' "$$" > "$lock_dir/pid"
    return 0
  fi

  deploy_lock_owner
  if [[ "$DEPLOY_LOCK_OWNER" =~ ^[0-9]+$ ]] && kill -0 "$DEPLOY_LOCK_OWNER" 2>/dev/null; then
    echo "❌ 另一个部署正在运行（PID ${DEPLOY_LOCK_OWNER}）—— 已拒绝并发部署" >&2
    echo "   不要同时执行 deploy-aliyun.sh / package.sh；先等待或终止旧部署。" >&2
  else
    echo "❌ 检测到上次异常退出留下的部署锁：$lock_dir" >&2
    echo "   确认没有部署进程后，删除该锁目录再重试（不会自动清理，防误删新锁）。" >&2
  fi
  return 1
}

release_deploy_lock () {
  local lock_dir
  lock_dir="$(deploy_lock_dir)"
  deploy_lock_owner
  # 非持锁者不能释放：否则第二个进程虽然 acquire 失败，却可能在退出时
  # 把第一个进程的锁删掉，互斥就形同虚设。
  if [[ "$DEPLOY_LOCK_OWNER" == "$$" ]]; then
    rm -f "$lock_dir/pid"
    rmdir "$lock_dir" 2>/dev/null || true
  fi
}
