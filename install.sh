#!/usr/bin/env sh
# 安装 Adg PTC 模式 preset + 配套技能到本机 dsh 用户根。
# 用法： sh install.sh [--billion-context=auto|on|off] [--save-token=auto|on|off] [--compaction-weave=auto|on|off] [profile ...]
#        不带 profile 参数 = 所有能装 preset 的 profile；三个开关默认 auto（也可以用环境变量
#        ADG_BILLION_CONTEXT / ADG_SAVE_TOKEN / ADG_COMPACTION_WEAVE 给默认值）。
#
# preset 现在的形状是一个 bundle：包清单声明 dsh.bundle.patch，patch 里 insert 一行
# @deepseek-ai/dsh-agent-preset 声明（id/name/description/order/plugins）。
# `$DSH_HOME/.agent-presets/<id>/` 那套目录发现机制已不存在，拷 preset.yml + agent.cordis.yml
# 装出来的东西没有任何组件会去读。本脚本：生成 bundle → 放到 $DSH_HOME/bundles/ →
# 装进目标 profile 的 node_modules 并写进该 profile 的 dsh.profile.bundles。
#
# preset 的生成物有**八种味道**（三个注入组的所有组合），每种占一个稳定目录 ——
#   $DSH_HOME/bundles/dsh-adg-ptc                 plain（gen 不带旗标）
#   $DSH_HOME/bundles/dsh-adg-ptc-bili            bili（调度 persona 里带 compress 那四个）
#   $DSH_HOME/bundles/dsh-adg-ptc-save-token      save-token（带 save_token_expand）
#   $DSH_HOME/bundles/dsh-adg-ptc-weave           compaction-weave（带 context_compact / history_*）
#   …（其余是上述三组的组合，例如 …-bili-save-token-weave）
# 八种味道的**包名都是 dsh-adg-ptc**，所以 profile 的 dsh.profile.bundles 那一行八种味道通用，
# 差别只在它 node_modules 里的那个 link 指向哪一个目录。每个 profile 按**自己的**探测结果选，
# 于是混装（一个 profile 挂 bili、另一个没挂）也能各拿对的形状。味道表不在本脚本里手抄：第 0 节按组
# 探测、第 3 节让 `node tools/resolve-flavor.mjs --list` 把"全部味道 / 稳定目录名 / gen 旗标"一次给齐。
# **不要再退回"生成物全机共用一份 + 每个目标 profile 都挂着才注入"那套口径**：那种做法在混装机器上
# 必然给挂着 bili 的那个 profile 装 plain —— 子代理收到 bili 的压缩指令却没有工具可调（本机复现过：
# web 挂 bili、desktop 没挂 ⇒ auto 选中 plain ⇒ web 的子代理报 `unknown tool compress`）。
set -eu

root="${DSH_HOME:-$HOME/.dsh}"
here="$(cd "$(dirname "$0")" && pwd)"
bundle_name='dsh-adg-ptc'
# 各味道的稳定落点（包名都是 $bundle_name，见文件头）：名字不在本脚本里拼 —— 第 3 节问
# `node tools/resolve-flavor.mjs` 拿（拼法只写在 tools/flavors.mjs）。每个 profile 只 link 其中一个。

# 先把 DSH_HOME 归一成绝对路径：稳定落点、探测与生成日志都按绝对路径用。
case "$root" in
  /*) ;;
  *)
    resolved="$(cd "$root" 2>/dev/null && pwd)" || resolved=""
    if [ -z "$resolved" ]; then
      echo "DSH_HOME 得是绝对路径，或者一个已存在的相对路径：$root" >&2
      exit 1
    fi
    root="$resolved"
    ;;
esac

# ── 目标 profile ────────────────────────────────────────────────────────────────
# 默认：能装 preset 的所有 profile —— 判据是它的 bundle 列表里有 @deepseek-ai/dsh-web-app，
# 因为 agent-preset-registry（agentPresets 服务）正是这个 bundle 声明的（实测：dsh-base 和
# dsh-headless 都不声明它）。往缺 registry 的 profile 里塞声明行会让该 profile 启动失败。
#
# 注入组探测（bili / save-token / compaction-weave 三组各探一次，与 install.ps1 同一份实现 tools/has-bundle.mjs）：
#   口径是"**先探测这个 profile 装了哪几个 bundle，据此挑味道目录、决定要不要关 preset realm 的自动压缩**"
#      —— 工具名一个都不由这里决定（补哪些上下文工具是 `delegate` 派发时按本进程实际注册的名字算的，
#      **与味道无关**）。每个 profile 链接**自己该拿的**那份味道的生成物（八种味道、各一个稳定目录，见文件头）：
#      挂了 billion-context 的那份要关掉 preset realm 里 compaction-basic 的自动压缩（否则两边抢着折叠
#      同一段历史），没挂的那份里它是唯一的压缩手段、绝不能关 —— 这个键只能二选一，所以每种组合必须分开装。
#      探错一组的后果只有这一条：挑错目录、`auto` 写错；子代理该拿到哪些工具名不受影响。
#      `--billion-context=on|off` / `--save-token=on|off` / `--compaction-weave=on|off` 是整体覆盖。
# 覆盖：--billion-context=auto|on|off，或环境变量 ADG_BILLION_CONTEXT（默认 auto）；
#       --save-token=auto|on|off，或环境变量 ADG_SAVE_TOKEN（默认 auto）；
#       --compaction-weave=auto|on|off，或环境变量 ADG_COMPACTION_WEAVE（默认 auto）。三者完全并列、
#       语义相同，且彼此独立：各探各的 —— 探的是"装没装"，不是"注不注入"。
billion_context_mode="${ADG_BILLION_CONTEXT:-auto}"
save_token_mode="${ADG_SAVE_TOKEN:-auto}"
compaction_weave_mode="${ADG_COMPACTION_WEAVE:-auto}"
positional=""
has_positional=0
for arg in "$@"; do
  case "$arg" in
    --billion-context=*) billion_context_mode="${arg#--billion-context=}" ;;
    --billion-context)
      echo "--billion-context 需要值：--billion-context=auto|on|off" >&2
      exit 1
      ;;
    --save-token=*) save_token_mode="${arg#--save-token=}" ;;
    --save-token)
      echo "--save-token 需要值：--save-token=auto|on|off" >&2
      exit 1
      ;;
    --compaction-weave=*) compaction_weave_mode="${arg#--compaction-weave=}" ;;
    --compaction-weave)
      echo "--compaction-weave 需要值：--compaction-weave=auto|on|off" >&2
      exit 1
      ;;
    *)
      positional="$positional $arg"
      has_positional=1
      ;;
  esac
done
case "$billion_context_mode" in
  auto | on | off) ;;
  *)
    echo "billion-context 模式只认 auto|on|off，给的是：$billion_context_mode" >&2
    exit 1
    ;;
esac
case "$save_token_mode" in
  auto | on | off) ;;
  *)
    echo "save-token 模式只认 auto|on|off，给的是：$save_token_mode" >&2
    exit 1
    ;;
esac
case "$compaction_weave_mode" in
  auto | on | off) ;;
  *)
    echo "compaction-weave 模式只认 auto|on|off，给的是：$compaction_weave_mode" >&2
    exit 1
    ;;
esac

profiles=""
package_failed=0
if [ "$has_positional" -eq 1 ]; then
  # shellcheck disable=SC2086
  profiles="$positional"
else
  profiles="$(node -e '
    const fs = require("fs"), path = require("path");
    const dir = process.argv[1];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name === "node_modules") continue;
      const m = path.join(dir, e.name, "package.json");
      if (!fs.existsSync(m)) continue;
      let j;
      try { j = JSON.parse(fs.readFileSync(m, "utf8")); } catch { continue; }
      const bundles = (j.dsh && j.dsh.profile && j.dsh.profile.bundles) || [];
      if (bundles.includes("@deepseek-ai/dsh-web-app")) console.log(e.name);
    }' "$root/profiles")"
fi
if [ -z "$profiles" ]; then
  echo "在 $root/profiles 下没找到可装 preset 的 profile（判据：dsh.profile.bundles 含 @deepseek-ai/dsh-web-app）" >&2
  exit 1
fi

# ── 0. 注入组探测（billion-context / save-token / compaction-weave；三组各探一次，共用 tools/has-bundle.mjs）────
# 口径：**先探测这个 profile 装了哪几组，据此挑味道目录、决定要不要关 preset realm 的自动压缩** ——
# 工具名一个都不由这里决定（机制见文件头那段）。
# 每组两张名单：
#   bili_on / save_token_on / weave_on = 装着该组的 profile —— 它拿含该组的生成物
#   *_off                    = 没装的 profile —— 它拿不含该组的生成物
# shellcheck disable=SC2086
bili_map="$(node "$here/tools/has-bundle.mjs" "$root/profiles" $profiles)"
# shellcheck disable=SC2086
save_token_map="$(node "$here/tools/has-bundle.mjs" "$root/profiles" $profiles --package=dsh-plugin-save-token)"
# shellcheck disable=SC2086
compaction_weave_map="$(node "$here/tools/has-bundle.mjs" "$root/profiles" $profiles --package=dsh-compaction-weave)"
tab="$(printf '\t')"
bili_on=""
bili_off=""
while IFS="$tab" read -r bili_name bili_flag; do
  [ -n "$bili_name" ] || continue
  if [ "$bili_flag" = "1" ]; then bili_on="$bili_on $bili_name"; else bili_off="$bili_off $bili_name"; fi
done <<EOF
$bili_map
EOF
save_token_on=""
save_token_off=""
while IFS="$tab" read -r st_name st_flag; do
  [ -n "$st_name" ] || continue
  if [ "$st_flag" = "1" ]; then save_token_on="$save_token_on $st_name"; else save_token_off="$save_token_off $st_name"; fi
done <<EOF
$save_token_map
EOF
weave_on=""
weave_off=""
while IFS="$tab" read -r wv_name wv_flag; do
  [ -n "$wv_name" ] || continue
  if [ "$wv_flag" = "1" ]; then weave_on="$weave_on $wv_name"; else weave_off="$weave_off $wv_name"; fi
done <<EOF
$compaction_weave_map
EOF
# has_bili / has_save_token <profile> → 打印 0/1（auto 判定与覆盖提醒都问它）
has_bili() {
  printf '%s\n' "$bili_map" | awk -F'\t' -v want="$1" '$1 == want { print $2 }'
}
has_save_token() {
  printf '%s\n' "$save_token_map" | awk -F'\t' -v want="$1" '$1 == want { print $2 }'
}
has_compaction_weave() {
  printf '%s\n' "$compaction_weave_map" | awk -F'\t' -v want="$1" '$1 == want { print $2 }'
}
# 每组按 auto/on/off 解析：auto = 这个 profile 自己的探测值；on / off 强制。
want_bili_of() {
  case "$billion_context_mode" in
    on) echo 1 ;;
    off) echo 0 ;;
    *) if [ "$(has_bili "$1")" = "1" ]; then echo 1; else echo 0; fi ;;
  esac
}
want_save_token_of() {
  case "$save_token_mode" in
    on) echo 1 ;;
    off) echo 0 ;;
    *) if [ "$(has_save_token "$1")" = "1" ]; then echo 1; else echo 0; fi ;;
  esac
}
want_compaction_weave_of() {
  case "$compaction_weave_mode" in
    on) echo 1 ;;
    off) echo 0 ;;
    *) if [ "$(has_compaction_weave "$1")" = "1" ]; then echo 1; else echo 0; fi ;;
  esac
}
# 每个目标 profile 的三列解析结果（每个 profile 只起一次 node），一行一个：
#   `<profile>\t<味道键>\t<稳定目录名>\t<gen 旗标>`；三列都由 tools/resolve-flavor.mjs 给
#   （拼法只写在 tools/flavors.mjs，本脚本不重拼）。它只做映射、**不做探测**。
flavor_table=""
for name in $profiles; do
  group_flags=""
  if [ "$(want_bili_of "$name")" = "1" ]; then group_flags="$group_flags --billion-context"; fi
  if [ "$(want_save_token_of "$name")" = "1" ]; then group_flags="$group_flags --save-token"; fi
  if [ "$(want_compaction_weave_of "$name")" = "1" ]; then group_flags="$group_flags --compaction-weave"; fi
  # shellcheck disable=SC2086
  resolved="$(node "$here/tools/resolve-flavor.mjs" $group_flags)"
  # 行用 printf 的格式串拼：`$(printf '\n')` 会被命令替换吞掉末尾的换行（值变成空串），几行就会挤成一行，
  # 于是除第一个 profile 外谁都查不到自己的味道（实测踩过）。
  flavor_table="$(printf '%s\n%s\t%s' "$flavor_table" "$name" "$resolved")"
done
flavor_of() { printf '%s\n' "$flavor_table" | awk -F'\t' -v want="$1" '$1 == want { print $2 }'; }
bundle_dir_of() { printf '%s\n' "$flavor_table" | awk -F'\t' -v want="$1" '$1 == want { print $3 }'; }
# 每组最终注入与否的名单（供日志与覆盖提醒用）。
bili_wanted_profiles=""
bili_unwanted_profiles=""
save_token_wanted_profiles=""
save_token_unwanted_profiles=""
weave_wanted_profiles=""
weave_unwanted_profiles=""
for name in $profiles; do
  if [ "$(want_bili_of "$name")" = "1" ]; then
    bili_wanted_profiles="$bili_wanted_profiles $name"
  else
    bili_unwanted_profiles="$bili_unwanted_profiles $name"
  fi
  if [ "$(want_save_token_of "$name")" = "1" ]; then
    save_token_wanted_profiles="$save_token_wanted_profiles $name"
  else
    save_token_unwanted_profiles="$save_token_unwanted_profiles $name"
  fi
  if [ "$(want_compaction_weave_of "$name")" = "1" ]; then
    weave_wanted_profiles="$weave_wanted_profiles $name"
  else
    weave_unwanted_profiles="$weave_unwanted_profiles $name"
  fi
done
echo "billion-context 探测：$([ -n "$bili_on" ] && echo "已挂载 [${bili_on# }]" || echo "没有任何目标 profile 挂载") / 未挂载 $([ -n "$bili_off" ] && echo "[${bili_off# }]" || echo "无")"
echo "save-token 探测：$([ -n "$save_token_on" ] && echo "已挂载 [${save_token_on# }]" || echo "没有任何目标 profile 挂载") / 未挂载 $([ -n "$save_token_off" ] && echo "[${save_token_off# }]" || echo "无")"
echo "compaction-weave 探测：$([ -n "$weave_on" ] && echo "已挂载 [${weave_on# }]" || echo "没有任何目标 profile 挂载") / 未挂载 $([ -n "$weave_off" ] && echo "[${weave_off# }]" || echo "无")"
# 味道键 → 一句人读的说明：按 + 切分后逐组取标签。**不手抄味道表** —— 组标签只跟"哪一组"有关，
# 与味道键怎么组合无关，所以加入注入组时这里只多一行 case。
group_label() {
  case "$1" in
    bili) printf 'bili：关掉 preset realm 的 compaction-basic auto' ;;
    save-token) printf 'save-token（兼容目录，无构建期差异）' ;;
    weave) printf 'compaction-weave（兼容目录，无构建期差异）' ;;
    *) printf '%s' "$1" ;;
  esac
}
flavor_note_of() {
  if [ "$1" = "plain" ]; then printf '无构建期差异（工具名与味道无关，由 delegate 派发时补入）'; return 0; fi
  note=""
  old_ifs="$IFS"
  IFS='+'
  for token in $1; do
    label="$(group_label "$token")"
    note="${note:+$note + }$label"
  done
  IFS="$old_ifs"
  printf '构建期差异：%s；工具名与味道无关（由 delegate 派发时补入）' "$note"
}
for name in $profiles; do
  flavor="$(flavor_of "$name")"
  flavor_note="$(flavor_note_of "$flavor")"
  echo "  味道 -> $name : $flavor（$flavor_note）"
done
# 覆盖开关与探测结果对不上时必须明说：判断错的那一方不是少个能力就是每次委派都挂（红线 7）。
# 每组三档的错配都要报出来：on 但一个都没装 / on 被强制套到没装的 profile / off 把装着的关掉。
bili_forced_onto_off=""
bili_forced_off_of_on=""
for name in $bili_wanted_profiles; do
  if [ "$(has_bili "$name")" != "1" ]; then bili_forced_onto_off="$bili_forced_onto_off $name"; fi
done
for name in $bili_unwanted_profiles; do
  if [ "$(has_bili "$name")" = "1" ]; then bili_forced_off_of_on="$bili_forced_off_of_on $name"; fi
done
save_token_forced_onto_off=""
save_token_forced_off_of_on=""
for name in $save_token_wanted_profiles; do
  if [ "$(has_save_token "$name")" != "1" ]; then save_token_forced_onto_off="$save_token_forced_onto_off $name"; fi
done
for name in $save_token_unwanted_profiles; do
  if [ "$(has_save_token "$name")" = "1" ]; then save_token_forced_off_of_on="$save_token_forced_off_of_on $name"; fi
done
weave_forced_onto_off=""
weave_forced_off_of_on=""
for name in $weave_wanted_profiles; do
  if [ "$(has_compaction_weave "$name")" != "1" ]; then weave_forced_onto_off="$weave_forced_onto_off $name"; fi
done
for name in $weave_unwanted_profiles; do
  if [ "$(has_compaction_weave "$name")" = "1" ]; then weave_forced_off_of_on="$weave_forced_off_of_on $name"; fi
done
if [ "$billion_context_mode" = "on" ] && [ -z "$bili_wanted_profiles" ]; then
  echo "  注意：--billion-context=on 但按名单没有任何 profile 挂着 billion-context —— 仍按 on 装带 bili 那一组的味道，" >&2
  echo "    请确认这些 profile 之后会装上 billion-context（否则调度者照说明把那四个名字写进委派时，delegate 会逐条写进 tools_note 的「忽略」清单）。" >&2
fi
if [ -n "$bili_forced_onto_off" ]; then
  echo "  注意：--billion-context=on 强制注入，但这些目标 profile 没挂 bili：${bili_forced_onto_off# } ——" >&2
  echo "    那四个名字会一直出现在 tools_note 的「忽略」清单里（要么装上 bili，要么改回 auto）。" >&2
fi
if [ -n "$bili_forced_off_of_on" ]; then
  echo "  注意：--billion-context=off 强制不注入，但这些目标 profile 挂着 bili：${bili_forced_off_of_on# } ——" >&2
  echo "    它们的子代理会收到 bili 的压缩指令却没有工具可调（改回 auto 才会按 profile 选味道）。" >&2
fi
if [ "$save_token_mode" = "on" ] && [ -z "$save_token_wanted_profiles" ]; then
  echo "  注意：--save-token=on 但按名单没有任何 profile 装着 dsh-plugin-save-token —— 仍按 on 装带 save-token 那一组的味道，" >&2
  echo "    请确认这些 profile 之后会装上 dsh-plugin-save-token（否则调度者把 save_token_expand 写进委派时不生效 —— delegate 会写进 tools_note）。" >&2
fi
if [ -n "$save_token_forced_onto_off" ]; then
  echo "  注意：--save-token=on 强制注入，但这些目标 profile 没装 dsh-plugin-save-token：${save_token_forced_onto_off# } ——" >&2
  echo "    save_token_expand 会一直出现在 tools_note 的「忽略」清单里（要么给它们装上那个插件，要么改回 auto）。" >&2
fi
if [ "$compaction_weave_mode" = "on" ] && [ -z "$weave_wanted_profiles" ]; then
  echo "  注意：--compaction-weave=on 但按名单没有任何 profile 装着 dsh-compaction-weave —— 仍按 on 装带 weave 那一组的味道，" >&2
  echo "    请确认这些 profile 之后会装上 dsh-compaction-weave（否则调度者照说明点名那四个名字时会被剔掉）。" >&2
fi
if [ -n "$weave_forced_onto_off" ]; then
  echo "  注意：--compaction-weave=on 强制注入，但这些目标 profile 没装 dsh-compaction-weave：${weave_forced_onto_off# } ——" >&2
  echo "    context_compact / history_* 会一直出现在 tools_note 的「忽略」清单里（要么给它们装上那个插件，要么改回 auto）。" >&2
fi
if [ -n "$weave_forced_off_of_on" ]; then
  echo "  注意：--compaction-weave=off 强制不注入，但这些目标 profile 装着 dsh-compaction-weave：${weave_forced_off_of_on# } ——" >&2
  echo "    它们的子代理会收到压缩回执与归档提示里点名的 history_* 却没有工具可查（改回 auto 才会按 profile 选味道）。" >&2
fi
if [ -n "$save_token_forced_off_of_on" ]; then
  echo "  注意：--save-token=off 强制不注入，但这些目标 profile 装着 dsh-plugin-save-token：${save_token_forced_off_of_on# } ——" >&2
  echo "    它们的子代理会收到 \"Call the save_token_expand tool\" 的取回通知却没有工具可调（改回 auto 才会按 profile 选味道）。" >&2
fi

# ── 1. 用户技能 ────────────────────────────────────────────────────────────────
# 拷 skills/ 下的**所有**目录（技能目录 + 资源目录）：技能是渐进式披露的载体，调度者按绝对路径让子代理先 read 它 ——
# 少拷一份，那条「先 read 该文件再动手」的委派就读不到东西。
skill_count=0
for skill_dir in "$here"/skills/*/; do
  skill_name=$(basename "$skill_dir")
  rm -rf "$root/skills/$skill_name"   # 先删后拷，清掉上一版本可能残留的附属文件
  mkdir -p "$root/skills/$skill_name"
  # 整目录拷贝（不只是 SKILL.md）：技能可带附属文件（scripts/ 检查器、review-prompt.md 等），
  # 只拷 SKILL.md 会让这些附属文件在安装后消失、技能里写的用法指向空。
  cp -R "$skill_dir." "$root/skills/$skill_name/"
  # 含 SKILL.md 的才是技能、计入技能数；不含的（如 no-prose 依赖的资源目录 poteto-mode/playbooks/eval.md）也整目录照拷，
  # 只是不计入技能数 —— 不拷的话，装到 ~/.dsh/skills 后 no-prose 的 ../poteto-mode/playbooks/eval.md 会指向空、盲测跑不起来。
  if [ -f "$skill_dir/SKILL.md" ]; then
    skill_count=$((skill_count + 1))
  fi
done
# 清掉已从仓库移除 / 改名的旧技能，免得旧安装里残留同名目录：
#   elegant-framework     —— 不再随包分发（技能注入改由设置页从可用技能里选）；
#   adg-session-handoff   —— 已从仓库删除；
#   adg-grill-me          —— 已改名为 grill-me（新目录会拷成 grill-me，旧的 adg- 前缀名要清掉）；
#   retro                 —— 2026-12-25 已并进 reflect（复盘往期会话与七类环境改进搬进 reflect 正文）。
#   adg-browser-use       —— 2026-12-29 已移入 legacy/（待删除目录）；
#   adg-computer-use      —— 2026-12-29 已移入 legacy/（待删除目录）；
#   adg-doc-criterion     —— 2026-12-29 已移入 legacy/（待删除目录）。
for stale_name in elegant-framework adg-session-handoff adg-grill-me retro adg-browser-use adg-computer-use adg-doc-criterion; do
  rm -rf "$root/skills/$stale_name"
done
skill_note="用户技能 -> $root/skills（$skill_count 个技能目录，整目录拷贝）"

# ── 2. browser/ 工具链 ─────────────────────────────────────────────────────────
# 它是普通文件、不是插件也不是 preset：重新跑一次本脚本就生效，**不需要重启 dsh**。
# 先删后拷，避免上一层版本的残留。
browser_src="$here/browser"
browser_dest="$root/browser"
if [ -d "$browser_src" ]; then
  rm -rf "$browser_dest"
  mkdir -p "$browser_dest"
  cp -R "$browser_src/." "$browser_dest/"
  browser_note="browser/ 工具链 -> $browser_dest"
else
  browser_note="未找到 $browser_src，跳过 browser/ 工具链部署"
fi

# ── 2c. desktop/ 工具链 ────────────────────────────────────────────────────────
# 与 2. browser/ 同口径：普通文件、不是插件也不是 preset，重新跑一次本脚本就生效，
# **不需要重启 dsh**。先删后拷，避免上一层版本的残留。
# 注意：它只是把 CLI 与随附的 PowerShell 桥拷过去；本模块是 Windows 专用
# （非 Windows 上 profile 会如实报 WINDOWS_ONLY=true），拷贝本身无害。
desktop_src="$here/desktop"
desktop_dest="$root/desktop"
if [ -d "$desktop_src" ]; then
  rm -rf "$desktop_dest"
  mkdir -p "$desktop_dest"
  cp -R "$desktop_src/." "$desktop_dest/"
  desktop_note="desktop/ 工具链 -> $desktop_dest"
else
  desktop_note="未找到 $desktop_src，跳过 desktop/ 工具链部署"
fi

# ── 2b. 19 枚子插件：稳定副本（表驱动；文件集只由 tools/deploy-plan.mjs 推导）───────────────
# 与 preset bundle 的区别（别混成一条，两者是不同的加载路径）：
#   preset bundle 靠 profile 里的 link: 依赖 + dsh.profile.bundles 装载；
#   子插件是**普通插件包**，靠 profile 里的 file: 依赖 + dsh.profile.bundles 装载。
# 先把源码拷到用户根下的**稳定副本**，再让每个 profile 依赖它：file: 指向仓库工作区的话，
# 仓库一移动 / 删除，那个 profile 就解析不到包了。代价是「改了源码要跑一次本脚本才生效」。
# 稳定副本按内容比对：内容没变就不碰，免得 pnpm 在下次 add 时又要重装一遍。
#
# **这里没有第二份文件清单。** 每枚装哪些文件只有 tools/deploy-plan.mjs 一个推导处（package.json 的
# files + 入口声明 + 相对 import 闭包 + package.json 自身 + dsh.deploy.extra），本脚本只消费它的输出。
# 此前这里是 4 张手写清单（notify / delegate / settings / skill-inject）—— 18 枚里另外 14 枚在 sh 这条
# 路上根本没人装：Linux / macOS 上的 profile 装了 bundle 却没有 notify_user / delegate，调度者手上
# 没有任何委派工具（不报错，静默失去能力）。现在两个安装脚本装的是同一张表、同一批文件。
#
# 两个方向都查：源里缺文件（missing）与拷完目标仍缺文件（absent）。只查源的话，一次失败的 cp 会落到
# 「已是最新」那一支里假装成功。
plan_rows=''
plan_failed=0
plan_report=''
pair_args=''
if ! plan_rows=$(node "$here/tools/deploy-plan.mjs" --list 2>&1); then
  plan_failed=1
  echo "部署计划算不出来（node 不在 PATH 上，或 tools/deploy-plan.mjs 报错）：$plan_rows" >&2
  echo "  19 枚子插件一枚都不会被部署 —— 先修好 node 再重跑本脚本。" >&2
  plan_rows=''
fi
pkg_list=$(printf '%s\n' "$plan_rows" | cut -f1)
# 行内是制表符分隔的三列 —— 默认 IFS 会把制表符也当分隔符切碎整行，所以外层按「只认换行」遍历，
# 进循环体第一件事就把 IFS 还回去（内层遍历文件清单要用默认 IFS）。for 的列表在进入循环前就已展开，
# 循环体里改 IFS 不影响本次遍历。
old_ifs=$IFS
IFS='
'
for plan_row in $plan_rows; do
  IFS=$old_ifs
  pkg=$(printf '%s\n' "$plan_row" | cut -f1)
  src_rel=$(printf '%s\n' "$plan_row" | cut -f2)
  src="$here/$src_rel"
  # 稳定副本目录名 = 包名（plugins/<包名>），与 file: 依赖的落点同名：重装即原地换指、不产生第二份。
  dest="$root/plugins/$pkg"
  pair_args="$pair_args $pkg=$dest"
  note=''
  if [ ! -f "$src/package.json" ]; then
    note="未找到 $src，跳过 $pkg 插件部署"
    plan_failed=1
  else
    files=$(node "$here/tools/deploy-plan.mjs" "$pkg")
    copied=0
    missing=''
    for rel in $files; do
      if [ ! -f "$src/$rel" ]; then missing="$missing $rel"; continue; fi
      mkdir -p "$dest/$(dirname "$rel")"
      if [ -f "$dest/$rel" ] && cmp -s "$src/$rel" "$dest/$rel"; then continue; fi
      if cp "$src/$rel" "$dest/$rel"; then copied=$((copied + 1)); else missing="$missing $rel"; fi
    done
    absent=''
    for rel in $files; do
      if [ ! -f "$dest/$rel" ]; then absent="$absent $rel"; fi
    done
    if [ -n "$missing" ]; then
      note="$pkg 部署不完整：源里缺$missing"
      plan_failed=1
    elif [ -n "$absent" ]; then
      note="$pkg 部署失败：$dest 下缺$absent"
      plan_failed=1
    elif [ "$copied" -gt 0 ]; then
      note="$pkg -> $dest（本次更新 $copied 个文件）"
    else
      note="$pkg -> $dest（已是最新，无需拷贝）"
    fi
  fi
  plan_report="$plan_report  $pkg -> $note
"
done
IFS=$old_ifs

# 唯一的特例：super-power 的出厂正文每次安装都用稳定副本里的种子无条件覆盖目标。它必须排在拷贝循环
# **之后** —— 种子读的是稳定副本里的 defaults/adg-super-power.txt，拷贝在这一轮刚把它更新。
# 每次安装都覆盖，正文不再归用户单独维护；种子源不存在时给出下面的错误提示。
if [ -f "$root/plugins/adg-super-power/defaults/adg-super-power.txt" ]; then
  cp -f "$root/plugins/adg-super-power/defaults/adg-super-power.txt" "$root/adg-super-power.md"
  echo "  已用出厂种子覆盖 $root/adg-super-power.md（每次安装都覆盖）"
else
  echo "  种子 $root/plugins/adg-super-power/defaults/adg-super-power.txt 不在（稳定副本里缺 defaults/adg-super-power.txt）"
fi

# ── 3. preset bundle：每种味道都生成 → 各自落到自己的稳定位置（每 profile 只 link 一份）──
# 源文件永远只有 preset/preset.yml + preset/agent.cordis.yml；bundle/adg-*/ 是构建产物
# （在 .gitignore 里），每次安装都重新生成，所以没有人需要手改 patch。
# 各注入组的工具名既不进源文件、也不进生成物：由 delegate 派发时按本进程实际注册的名字补入。
# 味道仍要各生成一份，但差异只剩 bili 那一行 compaction-basic.auto。
# **每种味道都无条件生成**：省掉"这一跑要不要重建那一份"的判断，稳定目录里的形状永远等于它该有的形状。
# 味道表**不在本脚本里手抄**：`node tools/resolve-flavor.mjs --list` 一次给出全部味道的
# "味道键 / 稳定目录名 / gen 旗标"（拼法只写在 tools/flavors.mjs），以后再加入注入组不用改这里。
# 输出目录按"味道键里的 + 换成 -"；outDir 传绝对路径：gen 脚本用的是 process.cwd()，
# 不能跟着"用户从哪个目录调用本脚本"漂。
flavor_list="$(node "$here/tools/resolve-flavor.mjs" --list)"
if [ -z "$flavor_list" ]; then
  echo "tools/resolve-flavor.mjs --list 什么也没给出（味道表在 tools/flavors.mjs）" >&2
  exit 1
fi
gen_flavors=""
bundle_dest_table=""
while IFS="$tab" read -r gen_flavor gen_dir_name gen_flags; do
  [ -n "$gen_flavor" ] || continue
  gen_out="$here/bundle/adg-$(printf '%s' "$gen_flavor" | tr '+' '-')"
  # shellcheck disable=SC2086
  node "$here/tools/gen-preset-bundle.mjs" $gen_flags "$gen_out"
  # $DSH_HOME/bundles/ 是稳定位置：profile 只引用这里，仓库可以随便挪/删。
  gen_dest="$root/bundles/$gen_dir_name"
  rm -rf "$gen_dest"
  mkdir -p "$gen_dest"
  cp "$gen_out/cordis.patch.yml" "$gen_dest/cordis.patch.yml"
  cp "$gen_out/package.json" "$gen_dest/package.json"
  gen_flavors="$gen_flavors $gen_flavor"
  # 同上：换行由 printf 的格式串给，别用 `$(printf '\n')`（命令替换会把末尾换行吞掉，几行挤成一行）。
  bundle_dest_table="$(printf '%s\n%s\t%s' "$bundle_dest_table" "$gen_flavor" "$gen_dest")"
done <<EOF
$flavor_list
EOF
# 每种味道的 package.json 必须**逐字节相同、包名都叫 $bundle_name**（profile 的 dsh.profile.bundles
# 那一行各味道通用，差别只在 link 指向哪个目录），所以拷完当场验一遍。
plain_dest="$(printf '%s\n' "$bundle_dest_table" | awk -F'\t' -v want='plain' '$1 == want { print $2 }')"
for gen_flavor in $gen_flavors; do
  gen_dest="$(printf '%s\n' "$bundle_dest_table" | awk -F'\t' -v want="$gen_flavor" '$1 == want { print $2 }')"
  if ! cmp -s "$plain_dest/package.json" "$gen_dest/package.json"; then
    echo "$gen_dest/package.json 与 plain 那一份不是逐字节相同 —— 各味道的包名与清单必须一致，profile 的 dsh.profile.bundles 才能通用" >&2
    exit 1
  fi
done
pkg_name="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).name)' "$plain_dest/package.json")"
if [ "$pkg_name" != "$bundle_name" ]; then
  echo "稳定目录里的包名是 $pkg_name，期望 $bundle_name（profile 的 dsh.profile.bundles 那一行按这个包名写）" >&2
  exit 1
fi

# ── 4. 装进目标 profile（依赖 link + 写进该 profile 的 dsh.profile.bundles）────────
for name in $profiles; do
  profile_dir="$root/profiles/$name"
  manifest="$profile_dir/package.json"
  if [ ! -f "$manifest" ]; then
    echo "profile 不存在：$profile_dir" >&2
    exit 1
  fi

  # 4a. 依赖（等价于 `dsh plugin --profile <name> add link:<dir>`，那是一条 pnpm 直通命令）。
  # 用 link: 而不是把文件真拷进 node_modules：目标目录在 $DSH_HOME 下的稳定位置，
  # 重新生成 preset 之后不用重装就生效。
  # pnpm 在 **dsh 正在运行时**会失败：它发现 node_modules 不是自己管的（.modules.yaml 缺失）
  # 就想整目录重建，而文件被运行中的 dsh 占着（实测：os error 32 / ERR_PNPM_…_REMOVE_MODULES_DIR）。
  # 那要先关掉 dsh，重跑没用 —— 所以这里只报告，不中断后面的步骤。
  # 这个 profile 该拿哪一种味道的稳定目录（见上面第 0 节的 flavor_of / bundle_dir_of）。换味道也只在这一步发生：
  # 同一个包名 link: 到另一个目录，profile 的 dsh.profile.bundles 一行都不用改（各味道包名相同）。
  flavor="$(flavor_of "$name")"
  want_bundle="$root/bundles/$(bundle_dir_of "$name")"
  pnpm_failed=0
  if command -v pnpm >/dev/null 2>&1; then
    if (cd "$profile_dir" && pnpm add "link:$want_bundle"); then
      echo "  profile -> $name : 已 link $bundle_name（$flavor 味道）"
    else
      pnpm_failed=1
      echo "  profile -> $name : pnpm add 失败 —— 常见原因是 dsh 正在运行、node_modules 被占用；关掉 dsh 后重跑本脚本" >&2
    fi
  else
    pnpm_failed=1
    echo "  profile -> $name : 未找到 pnpm，跳过依赖安装 —— 请在该 profile 里执行 pnpm add link:$want_bundle"
  fi

  # 4b. bundle 必须被选进 dsh.profile.bundles，否则它的 patch 层根本不会被读。
  # 但"选进列表"和"包装上了"必须同时成立：只写列表而包装不上，会让这个 profile 启动时报
  # 未安装的 bundle。所以先确认包真的解析得到，包不在就只报告、不写列表。
  if [ ! -f "$profile_dir/node_modules/$bundle_name/package.json" ]; then
    package_failed=1
    echo "  profile -> $name : $bundle_name 还没装进这个 profile 的 node_modules —— 未写入 dsh.profile.bundles"
    continue
  fi
  # pnpm 那一步失败、但包其实早就在位（例如上一次安装留下的）时不算失败，只说明本次没重装依赖。
  if [ "$pnpm_failed" -eq 1 ]; then
    echo "  profile -> $name : pnpm 那一步没成功，但 $bundle_name 已在 node_modules 里 —— 本次安装不受影响"
  fi
  # 4b-1. 断言**已经链接进去的那一份**的味道，正是这个 profile 该拿的味道。
  # 判据不能是"包在不在"：各味道的 package.json 逐字节相同、包名也一样，只有产物本体不同 ——
  # 所以让 tools/check-bundle-flavor.mjs 逐行验调度 persona 里那段注入说明与 compaction-basic 的 auto
  # （每种味道各按自己的注入组断言：该有的全有、不该有的一个都不能出现）。
  # 这一格是本缺陷的"静默失效"出口：味道换错时一切看起来都正常，只有调度 persona 少了那段说明（子代理的工具面就少那几个名字）。
  linked_patch="$profile_dir/node_modules/$bundle_name/cordis.patch.yml"
  flavor_ok=0
  flavor_report=""
  if [ -f "$linked_patch" ]; then
    flavor_report="$(node "$here/tools/check-bundle-flavor.mjs" "$linked_patch" "$flavor" 2>&1)" || flavor_ok=$?
  else
    flavor_ok=1
    flavor_report="$linked_patch 不存在"
  fi
  if [ "$flavor_ok" -eq 0 ]; then
    echo "  profile -> $name : 落点味道 = $flavor（tools/check-bundle-flavor.mjs 通过）"
  else
    echo "  profile -> $name : 落点味道 ≠ $flavor —— 链接到的还是另一种味道（换味道那一步没成功；调度 persona 会少/多一段「委派时要带上哪些上下文工具」的说明）" >&2
    printf '%s\n' "$flavor_report" | while IFS= read -r flavor_line; do
      echo "      $flavor_line"
    done
    package_failed=1
  fi

  # 4c. 19 枚子插件装进这个 profile：`dsh plugin --profile <n> add file:<稳定副本>`，然后读回来断言。
  # **这是硬依赖，不是可选项**：notify_user / delegate / ask_user 这些名字都在全局层，调度者随时可能
  # 把它们写进某次委派的 tools —— 哪个 profile 装了 bundle 却没装这些插件，那个名字就会被 delegate
  # 剔掉并写进 tools_note（子代理当场没有它）；而 delegate 缺失时整套 PTC 模式静默退回单智能体。
  # 用 dsh plugin add 而不是手抄 manifest：它自己会 (1) pnpm add（包以真目录落进该 profile 的 node_modules）
  # (2) reconcile 一遍，把声明了 dsh.bundle 的依赖追加进 dsh.profile.bundles。(2) 是它内部做的，
  # 所以下面**一律读回来断言**，不拿它的返回码当证据。
  #
  # 每枚的「已装」判据是两个条件：包在 node_modules 里 **且** 依赖串指向本脚本的稳定副本。只有前者不够 ——
  # 并入本仓库维护的 5 枚原先指在各自的原始仓库上，包在位但指错了地方，改了源码重跑也不生效。
  # 依赖串里 dsh / pnpm 写成正斜杠（file:/home/…），归一后再比，免得每次重跑都误判成没指向、反复 add。
  if [ "$plan_failed" -eq 1 ] && [ -z "$pkg_list" ]; then
    echo "  profile -> $name : 每枚子插件都未部署 —— 部署计划没算出来（node 缺失或 tools/deploy-plan.mjs 报错）" >&2
  else
    need_list=$(node -e '
      const fs = require("fs"), path = require("path");
      const [manifest, profileDir, root, ...pkgs] = process.argv.slice(1);
      let deps = {};
      try { deps = (JSON.parse(fs.readFileSync(manifest, "utf8")).dependencies) || {}; } catch (e) { deps = {}; }
      const norm = (s) => String(s || "").toLowerCase().replace(/\\\\/g, "/");
      for (const pkg of pkgs) {
        const dest = path.join(root, "plugins", pkg);
        const spec = norm(deps[pkg]);
        // 依赖串的判据有两条：精确相等（本机把路径原样记下来了），或**尾巴**是 plugins/<包名>。
        // 后者为的是同一张表在两种路径口味下都成立：git-bash 传进去的是 /d/…，dsh 记下来的可能是
        // D:\…；两者的共同尾巴恰好就是稳定副本的落点约定。判据松在这一层不算放过坏配置 ——
        // 旧的上游仓库路径（file:/c/Users/…/win-notifier）尾巴对不上，照样会被换指。
        const points = spec === norm("file:" + dest) || spec === norm("link:" + dest) || spec.endsWith(norm("/plugins/" + pkg));
        const here = fs.existsSync(path.join(profileDir, "node_modules", pkg, "package.json")) && points;
        if (!here) console.log(pkg);
      }' "$manifest" "$profile_dir" "$root" $pkg_list)
    for pkg in $pkg_list; do
      dest="$root/plugins/$pkg"
      if ! printf '%s\n' "$need_list" | grep -qx "$pkg"; then
        echo "  profile -> $name : $pkg 已经在 node_modules 里（依赖已指向稳定副本）"
        continue
      fi
      if ! command -v dsh >/dev/null 2>&1; then
        echo "  profile -> $name : 未找到 dsh 命令，跳过 $pkg 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add file:$dest" >&2
        continue
      fi
      if (cd "$profile_dir" && dsh plugin --profile "$name" add "file:$dest"); then
        echo "  profile -> $name : 已装 $pkg"
      else
        # 宿主正在运行时 pnpm 换目录会被拒绝（os error 32 / EPERM）。这不是插件的缺陷：
        # 按「已知限制」口径如实报告 + 继续，**不要**为此杀掉 dsh 进程。
        echo "  profile -> $name : $pkg 没装进 $profile_dir（dsh plugin add 失败）—— 关掉 dsh 后重跑本脚本" >&2
      fi
    done
    # 读回来断言每枚的三格：node_modules 真目录（包名对得上）+ dependencies + dsh.profile.bundles。
    # 只满足其中一部分是最坏的情况（bundle 装了、插件没装；或只写了列表而包装不上），所以判据读的是
    # 刚落盘的文件，不信任任何上一步的返回值。
    if [ -n "$pkg_list" ]; then
      node -e '
        const fs = require("fs"), path = require("path");
        const [manifest, profileDir, ...pkgs] = process.argv.slice(1);
        const j = JSON.parse(fs.readFileSync(manifest, "utf8"));
        const deps = j.dependencies || {};
        const bundles = (j.dsh && j.dsh.profile && j.dsh.profile.bundles) || [];
        for (const pkg of pkgs) {
          let name = "";
          try { name = JSON.parse(fs.readFileSync(path.join(profileDir, "node_modules", pkg, "package.json"), "utf8")).name; } catch (e) { name = ""; }
          const dep = Boolean(deps[pkg]);
          const listed = bundles.includes(pkg);
          if (name === pkg && dep && listed) console.log(pkg + " 三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）");
          else if (name === pkg) console.log(pkg + " 包在位，但 manifest 缺一格（dependencies=" + dep + " / dsh.profile.bundles=" + listed + "）—— 手工补上再重启");
          else console.log(pkg + " **没装进 node_modules**（dependencies=" + dep + " / dsh.profile.bundles=" + listed + "）");
        }' "$manifest" "$profile_dir" $pkg_list \
        | while IFS= read -r verdict_line; do
            echo "  profile -> $name : $verdict_line"
          done
    fi
  fi

  # 4c-30. adg-health 已退场 —— 把装过它的 profile 从 dsh.profile.bundles 里摘掉（同 4c-10 的迁移口径）。
  # 这个插件（DSH 升级后的子插件体检）已从本仓库删除；装过它的 profile 仍会留一份旧副本，需从 bundles 摘掉才不再加载。
  # 磁盘上的东西一分不少：node_modules 与 dependencies 各留一份，$DSH_HOME/plugins/adg-health 的稳定副本也留着 —— 不在 bundles 里就不加载。
  node -e '
    const fs = require("fs");
    const [manifest, stale] = process.argv.slice(1);
    const j = JSON.parse(fs.readFileSync(manifest, "utf8"));
    const bundles = (j.dsh && j.dsh.profile && j.dsh.profile.bundles) || [];
    if (!bundles.includes(stale)) { console.log("absent"); process.exit(0); }
    fs.writeFileSync(manifest + ".bak-adg-bundle", fs.readFileSync(manifest));
    j.dsh.profile.bundles = bundles.filter((b) => b !== stale);
    fs.writeFileSync(manifest, JSON.stringify(j, null, 2) + "\n");
    console.log("removed");' "$manifest" adg-health 2>&1 \
    | while read -r stale_verdict; do
        case "$stale_verdict" in
          removed) echo "  profile -> $name : 已停用旧的 adg-health（从 dsh.profile.bundles 摘掉；node_modules 里的残留不动，重启 dsh 后不再加载该插件）" ;;
          absent) : ;;
          *) echo "  profile -> $name : 摘 adg-health 失败（$stale_verdict）—— 手工从 dsh.profile.bundles 删掉这一行再重启" >&2 ;;
        esac
      done

  # 4c-10.（改任）adg-context-tools 已停用 —— 把装过它的 profile 从 dsh.profile.bundles 里摘掉。
  # 原来这一格是「装 adg-context-tools」（那段「派子代理要带上哪些工具名」的系统提示词说明）。
  # 那份责任现在归 `delegate`：派发时自动把上下文工具补进那次委派的工具集合（design.md 的 I19）。
  # 摘掉即停用：dsh 的 profile-boot 按 dsh.profile.bundles 的顺序组装 patch 层，不在列表里的包不加载。
  # 磁盘上的东西一分不少：profile 的 node_modules 与 package.json 的 dependencies 各留一份（删包要走
  # pnpm；把 bundle 行加回去也还能恢复旧行为），用户根下 $DSH_HOME/plugins/adg-context-tools 的稳定副本
  # 也留着 —— 它已不在任何 bundles 里，不会被加载。本步写的 <profile>/package.json.bak-adg-bundle 是
  # **每次摘除时覆盖写**的整份拷贝（写于摘之前那一刻），不是"首装前的原始文件"。
  node -e '
    const fs = require("fs");
    const [manifest, stale] = process.argv.slice(1);
    const j = JSON.parse(fs.readFileSync(manifest, "utf8"));
    const bundles = (j.dsh && j.dsh.profile && j.dsh.profile.bundles) || [];
    if (!bundles.includes(stale)) { console.log("absent"); process.exit(0); }
    fs.writeFileSync(manifest + ".bak-adg-bundle", fs.readFileSync(manifest));
    j.dsh.profile.bundles = bundles.filter((b) => b !== stale);
    fs.writeFileSync(manifest, JSON.stringify(j, null, 2) + "\n");
    console.log("removed");' "$manifest" adg-context-tools 2>&1 \
    | while read -r stale_verdict; do
        case "$stale_verdict" in
          removed) echo "  profile -> $name : 已停用旧的 adg-context-tools（从 dsh.profile.bundles 摘掉；node_modules 里的残留不动，重启 dsh 后系统提示词里不再有那段说明）" ;;
          absent) : ;;
          *) echo "  profile -> $name : 摘 adg-context-tools 失败（$stale_verdict）—— 手工从 dsh.profile.bundles 删掉这一行再重启" >&2 ;;
        esac
      done

  # 4c-11.（已退场）adg-context-tools 的三格断言 —— 该插件已删除，这一格没有断言可做。
  # 编号不重排（旧说明里的 4c-11 仍指这一格）：摘除结果在 4c-10 的迁移里报。

  node -e '
    const fs = require("fs");
    const [manifest, bundleName] = process.argv.slice(1);
    const j = JSON.parse(fs.readFileSync(manifest, "utf8"));
    j.dsh = j.dsh || {}; j.dsh.profile = j.dsh.profile || {}; j.dsh.profile.bundles = j.dsh.profile.bundles || [];
    if (j.dsh.profile.bundles.includes(bundleName)) { console.log("present"); process.exit(0); }
    fs.writeFileSync(manifest + ".bak-adg-bundle", fs.readFileSync(manifest));
    j.dsh.profile.bundles.push(bundleName);
    fs.writeFileSync(manifest, JSON.stringify(j, null, 2) + "\n");
    console.log("added");' "$manifest" "$bundle_name" \
    | while read -r verdict; do
        case "$verdict" in
          added) echo "  profile -> $name : 已把 $bundle_name 加进 dsh.profile.bundles（原文件备份 $manifest.bak-adg-bundle）" ;;
          *) echo "  profile -> $name : $bundle_name 已在 dsh.profile.bundles 里" ;;
        esac
      done
done

echo "已安装到 dsh 用户根：$root"
echo "  skill   -> $skill_note"
for gen_flavor in $gen_flavors; do
  gen_dest="$(printf '%s\n' "$bundle_dest_table" | awk -F'\t' -v want="$gen_flavor" '$1 == want { print $2 }')"
  gen_note="$(flavor_note_of "$gen_flavor")"
  case "$gen_flavor" in
    *bili*) gen_note="$gen_note + compaction-basic auto: false" ;;
  esac
  echo "  bundle  -> $gen_dest（$gen_flavor 味道：$gen_note；生成物来自 preset/preset.yml + preset/agent.cordis.yml）"
done
# ── 稳定副本 ↔ profile 副本：逐文件核一遍，别让"新加的文件没传播"静默发生 ─────────────
# 两个副本是**逐文件**硬链接，pnpm 只在 `dsh plugin add` 时拷文件 ⇒ 往某个包里加一个新文件后，
# 重跑本脚本只更新稳定副本，已经装好的 profile 副本仍然缺那个文件 —— 表现是装载时 import 找不到
# 模块（工具整条消失 / 设置页不出现），而且没有任何提示（2026-10-08 真发生过一次）。
node -e '
const fs = require("fs"), path = require("path");
const [root, ...pairs] = process.argv.slice(1);
for (const pair of pairs) {
  const i = pair.indexOf("=");
  const pkg = pair.slice(0, i), dest = pair.slice(i + 1);
  if (!fs.existsSync(dest)) continue;
  const expected = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? rel + "/" + e.name : e.name;
      if (e.isDirectory()) { if (r !== "node_modules") walk(path.join(dir, e.name), r); }
      else expected.push(r);
    }
  };
  walk(dest, "");
  const profilesDir = path.join(root, "profiles");
  if (!fs.existsSync(profilesDir)) continue;
  for (const name of fs.readdirSync(profilesDir)) {
    const copy = path.join(profilesDir, name, "node_modules", pkg);
    if (!fs.existsSync(copy)) continue;
    const stale = expected.filter(r => {
      const to = path.join(copy, r), from = path.join(dest, r);
      if (!fs.existsSync(to)) return true;
      try { if (fs.statSync(to).nlink < 2) return true; return fs.readFileSync(to).compare(fs.readFileSync(from)) !== 0; } catch (e) { return false; }
    });
    if (stale.length) {
      for (const r of stale) {
        const to = path.join(copy, r), from = path.join(dest, r);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        if (fs.existsSync(to)) fs.rmSync(to, { force: true });
        try { fs.linkSync(from, to); } catch (e) { fs.copyFileSync(from, to); }
      }
      console.log("  profile -> " + name + " : " + pkg + " 的 profile 副本 " + stale.length + " 个文件缺失或未同步 —— 已重建硬链接，重启 dsh 后生效");
    }
  }
}' "$root" $pair_args

echo "  browser -> $browser_note"
echo "  desktop -> $desktop_note"
printf '%s' "$plan_report"
echo ""
echo "下一步：重启 dsh，然后在新建对话里选择「Adg PTC 模式」。"
echo "（preset 走的是一条独立的 patch 层：dsh --profile <name> --dump-config 能确认它被读到，"
echo "  但只有真的新建一个会话才算挂载成功 —— 静态文件与 --dump-config 都证明不了挂载。）"
echo "（browser/ 与 desktop/ 工具链又是另一回事：用户根下的普通文件，重新跑本脚本即生效，不用重启 dsh。"
echo "  desktop 是 Windows 专用，自检：node \"$desktop_dest/cli.mjs\" profile（要真正驱动普通用户窗口，得在完全权限的会话里调它）。）"
echo "（19 枚子插件都要重启 dsh 才注册 —— loader 按解析路径缓存 ES 模块；带浏览器半边的还要重启后新建会话才看得到界面。两个例外：adg-effort-scrub 的界面半边改完即生效、不用重启也不用刷新；adg-super-power 只改开关不用重启，只改 $root/adg-super-power.md 的正文后下一次 pre-step 会补发新版全文并在消息里说明取代早先版本，也不用重启。每枚的职责、漏装后果与判据见各自稳定副本里的 AGENTS.md / README.md。）"
if [ "$package_failed" -eq 1 ]; then
  echo ""
  echo "注意：至少有一步 pnpm 没成功，$bundle_name 可能还没装进 profile（上面的 profile 行里写明了）。" >&2
  echo "先关掉正在运行的 dsh（它占着 node_modules 里的文件，pnpm 无法重建目录），再重跑本脚本。" >&2
  exit 2
fi