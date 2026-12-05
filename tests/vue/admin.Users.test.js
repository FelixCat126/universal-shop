/**
 * VA-Users — 管理端用户列表
 *
 * 策略：不 mount 整个组件（Element Plus 的表格/弹窗太重），
 * 只验证**加载守卫**与**无障碍属性**这些静态可判定的关键点。
 *
 * 覆盖：
 *   US-1 Users 是有效 Vue 组件
 *   US-2 列表加载有**请求序号守卫**（过期响应被丢弃，不会覆盖新筛选结果）
 *   US-3 表格加载容器有 aria-busy
 *   US-4 加载失败走 i18n 文案（不甩服务端中文）
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const SRC = path.resolve(process.cwd(), 'src/admin/views/Users.vue');
const content = fs.readFileSync(SRC, 'utf-8');

const Users = (await import('@admin/views/Users.vue')).default;

describe('VA.admin.Users', () => {
  it('US-1 Users 是有效 Vue 组件', () => {
    expect(Users).toBeDefined();
    expect(Users.setup || Users.render || Users.template).toBeTruthy();
  });

  it('US-2 列表加载有请求序号守卫', () => {
    expect(content).toContain('userLoadSeq');
    expect(content).toMatch(/seq !== userLoadSeq/);
  });

  it('US-3 表格加载容器有 aria-busy', () => {
    expect(content).toContain(':aria-busy="isLoading"');
  });

  it('US-4 加载失败走 i18n 文案', () => {
    expect(content).toContain("t('users.messages.loadFailed')");
  });
});
