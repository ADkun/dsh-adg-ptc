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
#   elegant-framework     —— 不再随包分发（框架注入改由设置页从可用技能里选）；
#   adg-session-handoff   —— 已从仓库删除；
#   adg-grill-me          —— 已改名为 grill-me（新目录会拷成 grill-me，旧的 adg- 前缀名要清掉）。
for stale_name in elegant-framework adg-session-handoff adg-grill-me; do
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

# ── 2b. subplugins/notify/ 插件（notify_user 工具）────────────────────────────────────────
# 与 preset bundle 的区别（别混成一条，两者是不同的加载路径）：
#   preset bundle 靠 profile 里的 link: 依赖 + dsh.profile.bundles 装载；
#   本插件是**普通插件包**，靠 profile 里的 file: 依赖 + dsh.profile.bundles 装载。
#   本机的 anysearch-dsh 与 dsh-windows-notifier 都是 file: 形状（装成 profile node_modules
#   下的真目录），本插件与它们同形。preset bundle 用 link:、普通插件包用 file:，
#   两条装载路径都可用 —— 本插件用 file:（与两个在跑的插件一致）。
#
# 先把源码拷到用户根下的**稳定副本**，再让每个 profile 依赖它：profile 里的 file: 指向仓库
# 工作区的话，仓库一移动/删除那个 profile 就解析不到包了。代价是改源码后要跑一次本脚本。
# 稳定副本按内容比对——内容没变就不碰，免得 pnpm 在下次 add 时又要重装（dsh 在跑时那步会失败）。
notify_src="$here/subplugins/notify"
notify_dest="$root/plugins/adg-notify"
notify_note=""
notify_skipped=0
# 4c-1 的断言要用它；在这里初始化，免得 set -u 下某个分支没赋值就展开而整个脚本退出。
notify_in_profile=""
if [ ! -f "$notify_src/package.json" ]; then
  notify_note="未找到 $notify_src，跳过 subplugins/notify/ 插件部署"
  notify_skipped=1
else
  # 这里的清单与 subplugins/notify/package.json 的 `files` 字段**故意不同**：本清单比它多 `cli.mjs`（仓库内自测 / 手工发通知用）与 `package.json`（稳定副本要能当包被 `dsh plugin add "file:…"` 解析）。`files` 那 8 条是给 npm pack 用的，所以各 profile 里那份副本是 9 个文件、没有 `cli.mjs` 是预期。差异是刻意的，见 subplugins/notify/testing-guide.md 的漂移检测一节。
  # 注意：稳定副本 ↔ profile 副本是**逐文件**硬链接，往这里加一个新文件（比如 lib/user-settings.mjs）
  # **不会**自己传播到已经装好的 profile —— pnpm 只在 `add` 时拷文件。脚本尾部的核对会把这种情况报出来。
  mkdir -p "$notify_dest/lib" "$notify_dest/scripts"
  notify_copied=0
  for notify_rel in health.mjs index.mjs cli.mjs lib/toast.mjs lib/user-settings.mjs scripts/toast.ps1 cordis.patch.yml \
    package.json AGENTS.md design.md testing-guide.md; do
    if [ ! -f "$notify_src/$notify_rel" ]; then
      notify_note="subplugins/notify/ 部署不完整：源里缺 $notify_rel"
      notify_skipped=1
      break
    fi
    if [ -f "$notify_dest/$notify_rel" ] && cmp -s "$notify_src/$notify_rel" "$notify_dest/$notify_rel"; then
      continue
    fi
    cp "$notify_src/$notify_rel" "$notify_dest/$notify_rel"
    notify_copied=$((notify_copied + 1))
  done
  if [ "$notify_skipped" -eq 0 ]; then
    if [ "$notify_copied" -gt 0 ]; then
      notify_note="subplugins/notify/ 插件 -> $notify_dest（本次更新 $notify_copied 个文件）"
    else
      notify_note="subplugins/notify/ 插件 -> $notify_dest（已是最新，无需拷贝）"
    fi
  fi
fi

# ── 2b-2. subplugins/delegate/ 插件（`delegate` 工具）─────────────────────────────────────
# 与 2b 同形（普通插件包、file: 依赖、用户根下的稳定副本）。它是**唯一的委派入口**：
# preset 里那条委派行只是"子代理后端"（toolName `agent`），调度者真正用来开子代理、并给那一次
# 指定目标 / 工具面 / persona 的是本插件的 `delegate`。漏装的后果比另两个更重 —— 调度者手上会
# 没有任何委派工具（`agent` 在它自己的内置 deny 名单里，子代理永远拿不到它）。同样必须重启 dsh 才注册。
delegate_src="$here/subplugins/delegate"
delegate_dest="$root/plugins/adg-delegate"
delegate_note=""
delegate_skipped=0
# 4c-5 的断言要用它；在这里初始化，免得 set -u 下某个分支没赋值就展开而整个脚本退出。
delegate_in_profile=""
if [ ! -f "$delegate_src/package.json" ]; then
  delegate_note="未找到 $delegate_src，跳过 subplugins/delegate/ 插件部署"
  delegate_skipped=1
else
  # 本清单与 subplugins/delegate/package.json 的 `files` 字段**故意不同**：多一个 `package.json`
  # （稳定副本要能当包被 `dsh plugin add "file:…"` 解析）。本插件没有 cli.mjs。
  mkdir -p "$delegate_dest/lib"
  delegate_copied=0
  for delegate_rel in health.mjs index.mjs lib/delegate.mjs lib/context-tools.mjs cordis.patch.yml \
    package.json AGENTS.md design.md testing-guide.md; do
    if [ ! -f "$delegate_src/$delegate_rel" ]; then
      delegate_note="subplugins/delegate/ 部署不完整：源里缺 $delegate_rel"
      delegate_skipped=1
      break
    fi
    if [ -f "$delegate_dest/$delegate_rel" ] && cmp -s "$delegate_src/$delegate_rel" "$delegate_dest/$delegate_rel"; then
      continue
    fi
    cp "$delegate_src/$delegate_rel" "$delegate_dest/$delegate_rel"
    delegate_copied=$((delegate_copied + 1))
  done
  if [ "$delegate_skipped" -eq 0 ]; then
    if [ "$delegate_copied" -gt 0 ]; then
      delegate_note="subplugins/delegate/ 插件 -> $delegate_dest（本次更新 $delegate_copied 个文件）"
    else
      delegate_note="subplugins/delegate/ 插件 -> $delegate_dest（已是最新，无需拷贝）"
    fi
  fi
fi

# ── 2b-3. subplugins/settings/ 插件（设置页「Adg 设置」）──────────────────────────────────
# 与 2b / 2b-1 / 2b-2 同形（普通插件包、file: 依赖、用户根下的稳定副本）。这是唯一带前端的
# 一枚：宿主半边 index.js 注册同源路由 /api/adg-settings，客户端半边 client.js 往
# settings.section 挂一页（order 38），两半由同一份登记表 lib/schema.mjs 驱动。
# 漏装的症状是"设置页里少一页"，而不是委派报错；它也**不影响 notify 的默认值**：adg-notify
# 只按文件契约读 adg-settings.json，文件不在就回落到出厂默认。同样必须重启 dsh 才注册。
settings_src="$here/subplugins/settings"
settings_dest="$root/plugins/adg-settings"
settings_note=""
settings_skipped=0
# 4c-7 的断言要用它；在这里初始化，免得 set -u 下某个分支没赋值就展开而整个脚本退出。
settings_in_profile=""
if [ ! -f "$settings_src/package.json" ]; then
  settings_note="未找到 $settings_src，跳过 subplugins/settings/ 插件部署"
  settings_skipped=1
else
  # 本清单与 subplugins/settings/package.json 的 `files` 字段**故意不同**：多一个 `package.json`
  # （稳定副本要能当包被 `dsh plugin add "file:…"` 解析）。
  mkdir -p "$settings_dest/lib"
  settings_copied=0
  for settings_rel in health.mjs index.js client.js lib/schema.mjs lib/skills.mjs lib/presets.mjs lib/sections.mjs cordis.patch.yml \
    package.json AGENTS.md design.md testing-guide.md; do
    if [ ! -f "$settings_src/$settings_rel" ]; then
      settings_note="subplugins/settings/ 部署不完整：源里缺 $settings_rel"
      settings_skipped=1
      break
    fi
    if [ -f "$settings_dest/$settings_rel" ] && cmp -s "$settings_src/$settings_rel" "$settings_dest/$settings_rel"; then
      continue
    fi
    cp "$settings_src/$settings_rel" "$settings_dest/$settings_rel"
    settings_copied=$((settings_copied + 1))
  done
  if [ "$settings_skipped" -eq 0 ]; then
    if [ "$settings_copied" -gt 0 ]; then
      settings_note="subplugins/settings/ 插件 -> $settings_dest（本次更新 $settings_copied 个文件）"
    else
      settings_note="subplugins/settings/ 插件 -> $settings_dest（已是最新，无需拷贝）"
    fi
  fi
fi

# ── 2b-4. subplugins/skill-inject/ 插件（框架注入）──────────────────────────────────────
# 与 2b / 2b-1 / 2b-2 / 2b-3 同形（普通插件包、file: 依赖、用户根下的稳定副本）。
# 它不注册任何工具：在 agent/created 时判定"这个 agent 的 preset 是不是 adg-ptc"（判定只看
# preset；子代理是否也注入由两个设置键 skillInjectSkillsSubagent / skillInjectTextSubagent
# 分别决定，默认都关），是就在它自己的 agent.ctx 上注册一段系统提示词 section，正文按设置键
# skillInjectSkills 有序列表逐个取用户技能根下的 skills/<技能名>/SKILL.md（列表由设置页从
# 当前可用技能里增删排序，出厂默认 thinking-framework），自定义正文追加在技能正文之后。
# 技能文件都是本脚本第 1 节拷的。
# 漏装的症状是调度者的系统提示词里没有框架段（静默退回"靠模型自觉 read"的旧状态），不报错。
inject_src="$here/subplugins/skill-inject"
inject_dest="$root/plugins/adg-skill-inject"
inject_note=""
inject_skipped=0
# 4c-9 的断言要用它；在这里初始化，免得 set -u 下某个分支没赋值就展开而整个脚本退出。
inject_in_profile=""
if [ ! -f "$inject_src/package.json" ]; then
  inject_note="未找到 $inject_src，跳过 subplugins/skill-inject/ 插件部署"
  inject_skipped=1
else
  # 本清单与 subplugins/skill-inject/package.json 的 `files` 字段**故意不同**：多一个 `package.json`
  # （稳定副本要能当包被 `dsh plugin add "file:…"` 解析）。有子目录 lib/。
  mkdir -p "$inject_dest/lib"
  inject_copied=0
  for inject_rel in health.mjs index.mjs lib/section.mjs lib/user-settings.mjs cordis.patch.yml \
    package.json AGENTS.md design.md testing-guide.md; do
    if [ ! -f "$inject_src/$inject_rel" ]; then
      inject_note="subplugins/skill-inject/ 部署不完整：源里缺 $inject_rel"
      inject_skipped=1
      break
    fi
    if [ -f "$inject_dest/$inject_rel" ] && cmp -s "$inject_src/$inject_rel" "$inject_dest/$inject_rel"; then
      continue
    fi
    cp "$inject_src/$inject_rel" "$inject_dest/$inject_rel"
    inject_copied=$((inject_copied + 1))
  done
  if [ "$inject_skipped" -eq 0 ]; then
    if [ "$inject_copied" -gt 0 ]; then
      inject_note="subplugins/skill-inject/ 插件 -> $inject_dest（本次更新 $inject_copied 个文件）"
    else
      inject_note="subplugins/skill-inject/ 插件 -> $inject_dest（已是最新，无需拷贝）"
    fi
  fi
fi

# ── 2b-15. subplugins/health/ 插件（子插件体检 adg-health）────────────────────────────
# 与 2b / 2b-1..2b-4 同形（普通插件包、file: 依赖、用户根下的稳定副本）。
# 它不注册工具：只在 agent 创建时自查一遍 —— 每个子插件 health.mjs 登记的外部名字还在不在、
# 各 profile 装配对不对、插件在宿主里是 active 还是 pending / failed；有坏项时往系统提示词里
# 放一句（点名 + 日志路径），并把证据追加进 $root/adg-health.log。
# 漏装的症状是"DSH 升级后没人提醒你哪些功能失效了" —— 不报错、也不影响别的插件。
health_src="$here/subplugins/health"
health_dest="$root/plugins/adg-health"
health_note=""
health_skipped=0
# 4c-31 的断言要用它；在这里初始化，免得 set -u 下某个分支没赋值就展开而整个脚本退出。
health_in_profile=""
if [ ! -f "$health_src/package.json" ]; then
  health_note="未找到 $health_src，跳过 subplugins/health/ 插件部署"
  health_skipped=1
else
  # 本清单与 subplugins/health/package.json 的 `files` 字段**故意不同**：多一个 `package.json`
  # （稳定副本要能当包被 `dsh plugin add "file:…"` 解析）。
  mkdir -p "$health_dest/lib"
  health_copied=0
  for health_rel in index.mjs health.mjs verified.json cordis.patch.yml package.json \
    lib/checks.mjs lib/contracts.mjs lib/locate.mjs lib/log.mjs lib/paths.mjs lib/profile.mjs \
    lib/report.mjs lib/runtime.mjs lib/scan.mjs lib/version.mjs AGENTS.md design.md testing-guide.md; do
    if [ ! -f "$health_src/$health_rel" ]; then
      health_note="subplugins/health/ 部署不完整：源里缺 $health_rel"
      health_skipped=1
      break
    fi
    if [ -f "$health_dest/$health_rel" ] && cmp -s "$health_src/$health_rel" "$health_dest/$health_rel"; then
      continue
    fi
    cp "$health_src/$health_rel" "$health_dest/$health_rel"
    health_copied=$((health_copied + 1))
  done
  if [ "$health_skipped" -eq 0 ]; then
    if [ "$health_copied" -gt 0 ]; then
      health_note="subplugins/health/ 插件 -> $health_dest（本次更新 $health_copied 个文件）"
    else
      health_note="subplugins/health/ 插件 -> $health_dest（已是最新，无需拷贝）"
    fi
  fi
fi

# ── 2b-5.（已退场）subplugins/context-tools/ 插件 ───────────────────────────────────────
# 2026-12-14 起不再有这一格：该插件只干一件事 —— 往系统提示词里塞「派子代理时要把这些上下文工具名
# 一并写进 tools」。那句话改由 `delegate` 派发时自己承担（见 subplugins/delegate/lib/context-tools.mjs
# 的目录表与 lib/delegate.mjs 的 planToolFilter）：自动补进那次委派的工具集合，系统提示词里不再有它。
# 编号不重排（旧说明里的 2b-5 仍指这一格）；装过它的 profile 由 4c-10 的迁移摘除。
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

  # 4c. adg-notify 插件（notify_user）也装进这个 profile，并写进同一个 dsh.profile.bundles。
  # **半硬依赖**：`notify_user` 刻意在 `delegate` 的内置 deny 名单之外（允许给子代理用），而委派时
  # 点名的名字必须在那次会话里已注册 —— 哪个 profile 装了 bundle 却没装本插件，调度者一旦把
  # notify_user 写进某次委派的 `tools`，那个名字就会被 `delegate` 剔掉并写进 `tools_note`。
  # 用 `dsh plugin --profile <n> add file:<dir>` 而不是手抄 manifest：这条命令自己会
  #   (1) 跑 pnpm add（包以真目录落进该 profile 的 node_modules）
  #   (2) reconcile 一遍，把声明了 dsh.bundle 的依赖追加进 dsh.profile.bundles
  # （2 是它内部做的，所以下面还要**读回来断言**，不拿它的返回码当证据。）
  if [ "$notify_skipped" -eq 1 ]; then
    echo "  profile -> $name : adg-notify 未部署（$notify_note）—— 委派里写 notify_user 会拿到「未生效」" >&2
  else
    notify_in_profile="$profile_dir/node_modules/adg-notify/package.json"
    if [ -f "$notify_in_profile" ]; then
      echo "  profile -> $name : adg-notify 已经在 node_modules 里"
    elif ! command -v dsh >/dev/null 2>&1; then
      echo "  profile -> $name : 未找到 dsh 命令，跳过 adg-notify 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add file:$notify_dest" >&2
    elif (cd "$profile_dir" && dsh plugin --profile "$name" add "file:$notify_dest"); then
      echo "  profile -> $name : 已装 adg-notify"
    else
      # 宿主正在运行时 pnpm 换目录会被拒绝（os error 32 / EPERM）。这不是本插件的缺陷：
      # 按预设的"已知限制"口径如实报告 + 继续，**不要**为此杀掉 dsh 进程。
      echo "  profile -> $name : adg-notify 没装进 $profile_dir（dsh plugin add 失败）—— 关掉 dsh 后重跑本脚本" >&2
    fi
  fi

  # 4c-1. 写完之后**读回来断言** adg-notify 的三件事，缺一就不算装好：
  #   ① 包真在 node_modules 里（解析得到）；② dependencies 里有它；③ dsh.profile.bundles 里有它。
  # 只满足其中一部分是最坏的情况：bundle 装了、插件没装时委派里的 notify_user 会被剔成
  # "未生效"；反过来只写列表而包装不上，这个 profile 启动就先报错。
  # 断言读的是刚落盘的文件，不信任任何上一步的返回值。
  if [ "$notify_skipped" -eq 0 ]; then
    node -e '
      const fs = require("fs");
      const [manifest, pkgJson, pkgName] = process.argv.slice(1);
      let name = "";
      try { name = JSON.parse(fs.readFileSync(pkgJson, "utf8")).name; } catch { name = ""; }
      const j = JSON.parse(fs.readFileSync(manifest, "utf8"));
      const depLine = Boolean(j.dependencies && j.dependencies[pkgName]);
      const listed = Boolean(j.dsh && j.dsh.profile && (j.dsh.profile.bundles || []).includes(pkgName));
      if (name === pkgName && depLine && listed) {
        console.log("三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）");
      } else if (name === pkgName) {
        console.log("包在位，但 manifest 缺一格（dependencies=" + depLine + " / dsh.profile.bundles=" + listed + "）—— 手工补上再重启");
      } else {
        console.log("包不在 node_modules 里（或 package.json 读不出名字）");
      }' "$manifest" "$notify_in_profile" adg-notify \
      | while IFS= read -r notify_verdict; do
          echo "  profile -> $name : adg-notify $notify_verdict"
        done
  fi

  # 4c-4. adg-delegate 插件（`delegate`）也装进这个 profile。
  # 与 4c 同形（file: 依赖 + reconcile）。它是**唯一的委派入口**：没装它，调度者手上就没有
  # 任何开子代理的工具（preset 那条委派行的 toolName `agent` 对子代理永远关着，而调度者要用的是
  # `delegate`）。漏装不会让某次委派抛 names unknown global tool，而是"调度者想派活却没有工具"。
  if [ "$delegate_skipped" -eq 1 ]; then
    echo "  profile -> $name : adg-delegate 未部署（$delegate_note）—— 调度者手上没有任何委派工具" >&2
  else
    delegate_in_profile="$profile_dir/node_modules/adg-delegate/package.json"
    if [ -f "$delegate_in_profile" ]; then
      echo "  profile -> $name : adg-delegate 已经在 node_modules 里"
    elif ! command -v dsh >/dev/null 2>&1; then
      echo "  profile -> $name : 未找到 dsh 命令，跳过 adg-delegate 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add file:$delegate_dest" >&2
    elif (cd "$profile_dir" && dsh plugin --profile "$name" add "file:$delegate_dest"); then
      echo "  profile -> $name : 已装 adg-delegate"
    else
      echo "  profile -> $name : adg-delegate 没装进 $profile_dir（dsh plugin add 失败）—— 关掉 dsh 后重跑本脚本" >&2
    fi
  fi

  # 4c-5. 读回来断言 adg-delegate 的三格（同 4c-1 / 4c-3 的口径与理由）。
  if [ "$delegate_skipped" -eq 0 ]; then
    node -e '
      const fs = require("fs");
      const [manifest, pkgJson, pkgName] = process.argv.slice(1);
      let name = "";
      try { name = JSON.parse(fs.readFileSync(pkgJson, "utf8")).name; } catch { name = ""; }
      const j = JSON.parse(fs.readFileSync(manifest, "utf8"));
      const depLine = Boolean(j.dependencies && j.dependencies[pkgName]);
      const listed = Boolean(j.dsh && j.dsh.profile && (j.dsh.profile.bundles || []).includes(pkgName));
      if (name === pkgName && depLine && listed) {
        console.log("三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）");
      } else if (name === pkgName) {
        console.log("包在位，但 manifest 缺一格（dependencies=" + depLine + " / dsh.profile.bundles=" + listed + "）—— 手工补上再重启");
      } else {
        console.log("包不在 node_modules 里（或 package.json 读不出名字）");
      }' "$manifest" "$delegate_in_profile" adg-delegate \
      | while IFS= read -r delegate_verdict; do
          echo "  profile -> $name : adg-delegate $delegate_verdict"
        done
  fi

  # 4c-6. adg-settings 插件（设置页框架）也装进这个 profile。同 4c / 4c-2 / 4c-4 形。
  # 漏装的后果最轻：只是设置里少一页「Adg 设置」—— 通知三项读不到设置文件就回落内置默认。
  if [ "$settings_skipped" -eq 1 ]; then
    echo "  profile -> $name : adg-settings 未部署（$settings_note）—— 设置里不会出现「Adg 设置」那一页" >&2
  else
    settings_in_profile="$profile_dir/node_modules/adg-settings/package.json"
    if [ -f "$settings_in_profile" ]; then
      echo "  profile -> $name : adg-settings 已经在 node_modules 里"
    elif ! command -v dsh >/dev/null 2>&1; then
      echo "  profile -> $name : 未找到 dsh 命令，跳过 adg-settings 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add file:$settings_dest" >&2
    elif (cd "$profile_dir" && dsh plugin --profile "$name" add "file:$settings_dest"); then
      echo "  profile -> $name : 已装 adg-settings"
    else
      echo "  profile -> $name : adg-settings 没装进 $profile_dir（dsh plugin add 失败）—— 关掉 dsh 后重跑本脚本" >&2
    fi
  fi

  # 4c-7. 读回来断言 adg-settings 的三格（同 4c-1 / 4c-3 / 4c-5 的口径与理由）。
  if [ "$settings_skipped" -eq 0 ]; then
    node -e '
      const fs = require("fs");
      const [manifest, pkgJson, pkgName] = process.argv.slice(1);
      let name = "";
      try { name = JSON.parse(fs.readFileSync(pkgJson, "utf8")).name; } catch { name = ""; }
      const j = JSON.parse(fs.readFileSync(manifest, "utf8"));
      const depLine = Boolean(j.dependencies && j.dependencies[pkgName]);
      const listed = Boolean(j.dsh && j.dsh.profile && (j.dsh.profile.bundles || []).includes(pkgName));
      if (name === pkgName && depLine && listed) {
        console.log("三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）");
      } else if (name === pkgName) {
        console.log("包在位，但 manifest 缺一格（dependencies=" + depLine + " / dsh.profile.bundles=" + listed + "）—— 手工补上再重启");
      } else {
        console.log("包不在 node_modules 里（或 package.json 读不出名字）");
      }' "$manifest" "$settings_in_profile" adg-settings \
      | while IFS= read -r settings_verdict; do
          echo "  profile -> $name : adg-settings $settings_verdict"
        done
  fi

  # 4c-8. adg-skill-inject 插件（框架注入）也装进这个 profile。同 4c-6 形。
  # 漏装的后果：调度者系统提示词里没有框架段（静默退回"靠模型自觉"的旧状态），要如实报告。
  if [ "$inject_skipped" -eq 1 ]; then
    echo "  profile -> $name : adg-skill-inject 未部署（$inject_note）—— 调度者系统提示词里不会有框架段" >&2
  else
    inject_in_profile="$profile_dir/node_modules/adg-skill-inject/package.json"
    if [ -f "$inject_in_profile" ]; then
      echo "  profile -> $name : adg-skill-inject 已经在 node_modules 里"
    elif ! command -v dsh >/dev/null 2>&1; then
      echo "  profile -> $name : 未找到 dsh 命令，跳过 adg-skill-inject 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add file:$inject_dest" >&2
    elif (cd "$profile_dir" && dsh plugin --profile "$name" add "file:$inject_dest"); then
      echo "  profile -> $name : 已装 adg-skill-inject"
    else
      echo "  profile -> $name : adg-skill-inject 没装进 $profile_dir（dsh plugin add 失败）—— 关掉 dsh 后重跑本脚本" >&2
    fi
  fi

  # 4c-9. 读回来断言 adg-skill-inject 的三格（同 4c-1 / 4c-3 / 4c-5 / 4c-7 的口径与理由）。
  if [ "$inject_skipped" -eq 0 ]; then
    node -e '
      const fs = require("fs");
      const [manifest, pkgJson, pkgName] = process.argv.slice(1);
      let name = "";
      try { name = JSON.parse(fs.readFileSync(pkgJson, "utf8")).name; } catch { name = ""; }
      const j = JSON.parse(fs.readFileSync(manifest, "utf8"));
      const depLine = Boolean(j.dependencies && j.dependencies[pkgName]);
      const listed = Boolean(j.dsh && j.dsh.profile && (j.dsh.profile.bundles || []).includes(pkgName));
      if (name === pkgName && depLine && listed) {
        console.log("三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）");
      } else if (name === pkgName) {
        console.log("包在位，但 manifest 缺一格（dependencies=" + depLine + " / dsh.profile.bundles=" + listed + "）—— 手工补上再重启");
      } else {
        console.log("包不在 node_modules 里（或 package.json 读不出名字）");
      }' "$manifest" "$inject_in_profile" adg-skill-inject \
      | while IFS= read -r inject_verdict; do
          echo "  profile -> $name : adg-skill-inject $inject_verdict"
        done
  fi

  # 4c-30. adg-health 插件（子插件体检）也装进这个 profile。同 4c-8 形。
  # 漏装的后果：DSH 升级后没人提醒你哪些功能失效了（其余行为照旧）—— 同样要如实报告。
  if [ "$health_skipped" -eq 1 ]; then
    echo "  profile -> $name : adg-health 未部署（$health_note）—— DSH 升级后没人会提醒你哪些功能失效了" >&2
  else
    health_in_profile="$profile_dir/node_modules/adg-health/package.json"
    if [ -f "$health_in_profile" ]; then
      echo "  profile -> $name : adg-health 已经在 node_modules 里"
    elif ! command -v dsh >/dev/null 2>&1; then
      echo "  profile -> $name : 未找到 dsh 命令，跳过 adg-health 安装 —— 请在该 profile 里执行 dsh plugin --profile $name add file:$health_dest" >&2
    elif (cd "$profile_dir" && dsh plugin --profile "$name" add "file:$health_dest"); then
      echo "  profile -> $name : 已装 adg-health"
    else
      echo "  profile -> $name : adg-health 没装进 $profile_dir（dsh plugin add 失败）—— 关掉 dsh 后重跑本脚本" >&2
    fi
  fi

  # 4c-31. 读回来断言 adg-health 的三格（同 4c-7 / 4c-9 的口径与理由）。
  if [ "$health_skipped" -eq 0 ]; then
    node -e '
      const fs = require("fs");
      const [manifest, pkgJson, pkgName] = process.argv.slice(1);
      let name = "";
      try { name = JSON.parse(fs.readFileSync(pkgJson, "utf8")).name; } catch { name = ""; }
      const j = JSON.parse(fs.readFileSync(manifest, "utf8"));
      const depLine = Boolean(j.dependencies && j.dependencies[pkgName]);
      const listed = Boolean(j.dsh && j.dsh.profile && (j.dsh.profile.bundles || []).includes(pkgName));
      if (name === pkgName && depLine && listed) {
        console.log("三格齐（node_modules 真目录 + dependencies + dsh.profile.bundles）");
      } else if (name === pkgName) {
        console.log("包在位，但 manifest 缺一格（dependencies=" + depLine + " / dsh.profile.bundles=" + listed + "）—— 手工补上再重启");
      } else {
        console.log("包不在 node_modules 里（或 package.json 读不出名字）");
      }' "$manifest" "$health_in_profile" adg-health \
      | while IFS= read -r health_verdict; do
          echo "  profile -> $name : adg-health $health_verdict"
        done
  fi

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
      else if (r !== "cli.mjs") expected.push(r);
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
}' "$root" "adg-notify=$notify_dest" "adg-delegate=$delegate_dest" "adg-settings=$settings_dest" "adg-skill-inject=$inject_dest" "adg-health=$health_dest"

echo "  browser -> $browser_note"
echo "  desktop -> $desktop_note"
echo "  notify  -> $notify_note（notify_user 工具；每个 profile 的安装结果见上面 profile 行）"
echo "  delegate -> $delegate_note（delegate 工具 —— 唯一的委派入口；只有调度智能体拿得到，子代理拿不到。同一枚插件还提供 ask_user —— 子代理的提问通道，可给子代理）"
echo "  settings -> $settings_note（设置页「Adg 设置」；通知三项——默认标题 / 响提示音 / 通知常驻——在这里改，改完立即生效）"
echo "  skill-inject -> $inject_note（框架注入：把技能文件正文注入 Adg 调度者的系统提示词，注入哪些技能由设置页的 skillInjectSkills 有序列表决定（从当前可用技能里增删排序，默认 thinking-framework）；自定义正文永远追加在技能之后；子代理是否也注入由设置页的 skillInjectSkillsSubagent / skillInjectTextSubagent 分别决定，默认都关）"
echo "  health -> $health_note（子插件体检 adg-health：启动后在 agent 创建时自查一遍 —— 每个子插件 health.mjs 登记的外部名字还在不在、各 profile 装配对不对、插件在宿主里是 active 还是 pending/failed；有坏项才在会话里点一句「有 N 项功能可能失效」并把证据写进 $root/adg-health.log；不注册工具）"
# 第 7 步：装完顺手体检一次。这不是修法（重装修不了"DSH 升级带来的坏"），只是当场把
# 「这些插件依赖的 DSH 名字还都在不在、各 profile 的装配对不对得上」打出来 —— 装漏了当场看得见。
if [ -f "$here/tools/check-plugins-health.mjs" ] && command -v node >/dev/null 2>&1; then
  echo ""
  echo "子插件体检（每个子插件 health.mjs 登记的外部名字，拿装好的 DSH 与各 profile 对一遍）："
  node "$here/tools/check-plugins-health.mjs" || echo "  （体检没全过：上面点名的那些功能可能已经失效 —— 重装修不好，得按日志里的修法行来。）" >&2
fi
echo ""
echo "下一步：重启 dsh，然后在新建对话里选择「Adg PTC 模式」。"
echo "（preset 走的是一条独立的 patch 层：dsh --profile <name> --dump-config 能确认它被读到，"
echo "  但只有真的新建一个会话才算挂载成功 —— 静态文件与 --dump-config 都证明不了挂载。）"
echo "（browser/ 与 desktop/ 工具链又是另一回事：用户根下的普通文件，重新跑本脚本即生效，不用重启 dsh。"
echo "  desktop 是 Windows 专用，自检：node \"$desktop_dest/cli.mjs\" profile（要真正驱动普通用户窗口，得在完全权限的会话里调它）。）"
echo "（adg-notify 插件：装了之后必须重启 dsh 才注册 —— loader 会按解析路径缓存 ES 模块。）"
echo "（adg-delegate 插件：同样要重启 dsh 才注册；它是**唯一的委派入口** —— 没装它调度者手上就没有开子代理的工具。）"
echo "（adg-settings 插件：同样要重启 dsh 才注册 —— 重启后设置里才会出现「Adg 设置」；没装它只是少一页设置，通知的出厂默认照旧。）"
echo "（adg-skill-inject 插件：同样要重启 dsh 才注册 —— 重启后新建的 Adg 会话系统提示词里才有框架段；运行中的旧会话不补挂。它随第 1 节的技能拷贝一起工作：技能正文更新后重跑本脚本 + 重启即换。）"
if [ "$package_failed" -eq 1 ]; then
  echo ""
  echo "注意：至少有一步 pnpm 没成功，$bundle_name 可能还没装进 profile（上面的 profile 行里写明了）。" >&2
  echo "先关掉正在运行的 dsh（它占着 node_modules 里的文件，pnpm 无法重建目录），再重跑本脚本。" >&2
  exit 2
fi