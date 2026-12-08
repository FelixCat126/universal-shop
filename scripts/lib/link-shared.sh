#!/usr/bin/env bash
# 共享数据软链（可单测的纯函数库）
# ==================================
#
# 背景：第 73 轮起代码进 releases/<时间戳>-<commit>/，共享数据（.env / database /
# logs / ssl / public/uploads）留在 DEPLOY_PATH，在每个 release 里软链过去。
#
# 第 92 轮事故：原来写死 ln -s "../../$1" —— 对直接挂在 release 下的名字
# （database / logs / ssl）是对的，但 public/uploads 多嵌套一层（链接在
# release/public/ 里），少了一层 .. → 实际指向 releases/public/uploads（不存在）
# → express.static(release/public/uploads) 断链 → 商品图全部 404，
# 而部署照样成功、巡检 15 项全绿（没有任何一项看上传目录）。
#
# 现在：用绝对路径建链（不受嵌套深度影响），并在建完立刻验证可达；
# 不可达就让调用方失败 —— 静默断链必须变成部署失败。
#
# 用法：
#   source scripts/lib/link-shared.sh
#   link_shared "public/uploads" "$DEPLOY_PATH" "$RELEASE_DIR"
#
# @param $1 name        共享数据在 DEPLOY_PATH 下的相对路径（如 public/uploads）
# @param $2 deploy_path 共享数据所在根目录
# @param $3 release_dir 版本目录
# @returns 0 = 成功（含「共享数据不存在，跳过」）；1 = 建链失败或不可达
link_shared () {
  local name="$1" deploy_path="$2" release_dir="$3"
  local target="${deploy_path}/${name}" link="${release_dir}/${name}"

  # 共享数据不存在 = 首次部署（还没有 uploads / ssl），不是错误
  if [[ ! -e "$target" ]]; then
    return 0
  fi

  mkdir -p "$(dirname "$link")"
  rm -rf "$link" 2>/dev/null || true
  ln -s "$target" "$link"

  # 建完立刻验证：解析不到就是部署失败（这一条就是本次事故的兜底）
  if [[ ! -e "$link" ]]; then
    echo "❌ 共享数据软链不可达：${link} -> ${target}" >&2
    return 1
  fi
  return 0
}
