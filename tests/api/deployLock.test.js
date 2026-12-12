/**
 * 部署互斥锁（第 130 轮）
 * ========================
 *
 * 事故来源：一个残留部署卡在 npm ci，第二个部署同时跑回归。旧进程清理/重装
 * node_modules，正在执行的 vitest 随即找不到 tinypool，发布被中止。
 *
 *   DL-1 持锁期间第二个 acquire 必须失败，且不能删掉原锁
 *   DL-2 正常退出与 TERM 都通过 EXIT trap 释放锁
 *   DL-3 非持锁者不能释放别人的锁
 *   DL-4 异常残留锁只报告、不自动删除（防回收竞态误删新锁）
 *   DL-5 deploy-aliyun.sh / package.sh 两个入口都在任何改动前接入
 */
import { describe, it, expect, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const HELPER = path.join(ROOT, 'scripts/deploy-lock.sh')
const tempDirs = []

function fixture () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-deploy-lock-'))
  tempDirs.push(dir)
  return {
    dir,
    lock: path.join(dir, 'deploy.lock'),
    errorFile: path.join(dir, 'second.err')
  }
}

function run (body, f) {
  return execFileSync('bash', ['-c', body, 'bash', HELPER, f.errorFile], {
    env: { ...process.env, DEPLOY_LOCK_DIR: f.lock },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

afterEach(() => {
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('部署互斥锁', () => {
  it('DL-1 第二个 acquire 被拒绝，原锁仍在', () => {
    const f = fixture()
    run(`
      set -e
      source "$1"
      acquire_deploy_lock
      if bash -c 'source "$1"; acquire_deploy_lock' bash "$1" 2>"$2"; then
        echo '第二个 acquire 不应成功' >&2
        exit 1
      fi
      grep -q '另一个部署正在运行' "$2"
      test -d "$DEPLOY_LOCK_DIR"
      release_deploy_lock
      test ! -e "$DEPLOY_LOCK_DIR"
    `, f)
  })

  it('DL-2 正常退出与 TERM 都释放锁', () => {
    for (const signal of ['EXIT', 'TERM']) {
      const f = fixture()
      try {
        run(`
          set -e
          source "$1"
          acquire_deploy_lock
          trap release_deploy_lock EXIT
          trap 'exit 143' TERM
          if [[ '${signal}' == 'TERM' ]]; then
            kill -TERM $$
            sleep 1
          fi
        `, f)
      } catch (e) {
        if (signal !== 'TERM' || e.status !== 143) throw e
      }
      expect(fs.existsSync(f.lock), `${signal} 后锁应被释放`).toBe(false)
    }
  })

  it('DL-3 非持锁者不能释放别人的锁', () => {
    const f = fixture()
    run(`
      set -e
      source "$1"
      acquire_deploy_lock
      bash -c 'source "$1"; release_deploy_lock' bash "$1"
      test -d "$DEPLOY_LOCK_DIR"
      release_deploy_lock
    `, f)
  })

  it('DL-4 异常残留锁不自动删除', () => {
    const f = fixture()
    fs.mkdirSync(f.lock)
    fs.writeFileSync(path.join(f.lock, 'pid'), 'not-a-pid\n')
    expect(() => run('source "$1"; acquire_deploy_lock', f)).toThrow()
    expect(fs.readFileSync(path.join(f.lock, 'pid'), 'utf8')).toBe('not-a-pid\n')
  })

  it('DL-5 部署与独立打包入口都在改动环境前持锁', () => {
    const deploy = fs.readFileSync(path.join(ROOT, 'scripts/deploy-aliyun.sh'), 'utf8')
    const pkg = fs.readFileSync(path.join(ROOT, 'package.sh'), 'utf8')

    expect(deploy.indexOf('acquire_deploy_lock')).toBeGreaterThan(-1)
    expect(deploy.indexOf('acquire_deploy_lock')).toBeLessThan(deploy.indexOf('check-build-fresh'))
    expect(deploy).toContain('export DEPLOY_LOCK_HELD=1')
    expect(deploy).toContain('trap release_deploy_lock EXIT')

    expect(pkg.indexOf('acquire_deploy_lock')).toBeGreaterThan(-1)
    expect(pkg.indexOf('acquire_deploy_lock')).toBeLessThan(pkg.indexOf('npm_ci'))
    expect(pkg).toContain('DEPLOY_LOCK_HELD:-0')
    expect(pkg).toContain('trap release_deploy_lock EXIT')
  })
})
