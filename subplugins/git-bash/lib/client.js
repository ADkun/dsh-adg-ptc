window.__ModuleLoader__.load({
	id: "dsh-git-bash",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		const React = require("react");
		const h = React.createElement;

		//#region locales
		const en = {
			title: "Git Bash",
			summary: "Configure the Git Bash path and how the bash tool runs commands.",
			description: "Points the bash tool at the local Git Bash executable and controls the default working directory, timeout, and output cap.",
			gitBashPath: "Git Bash path",
			gitBashPathHint: "Full path to bash.exe (e.g. D:\\soft\\Git\\bin\\bash.exe). Can also be a Git install directory; bin/ or usr/bin/ is detected automatically. Leave blank to auto-detect.",
			defaultWorkdir: "Default working directory",
			defaultWorkdirHint: "Used when a call does not pass its own workdir. Leave blank to use the session workspace.",
			defaultTimeoutMs: "Default timeout (ms)",
			defaultTimeoutMsHint: "How long one command may run before the whole process tree is terminated.",
			maxOutputBytes: "Output cap per call (bytes)",
			maxOutputBytesHint: "Output beyond this spills over and is flagged as truncated.",
			loginShell: "Login shell",
			loginShellHint: "Start each command with --login so the Git Bash profile/PATH is loaded.",
			save: "Save",
			saving: "Saving…",
			discard: "Discard",
			loading: "Loading configuration…",
			unavailable: "This plugin is not loaded right now, so it cannot be configured.",
			readOnly: "These settings are read-only in this deployment.",
			saveFailed: "The deployment did not accept these values; they were left for you to correct.",
			saved: "Saved",
			invalidNumber: "Enter a positive whole number.",
			overridden: "Overridden"
		};
		const zh = {
			title: "Git Bash",
			summary: "配置 Git Bash 路径，以及 bash 工具执行命令的方式。",
			description: "指定本机 Git Bash 可执行文件位置，并控制默认工作目录、超时与输出上限。",
			gitBashPath: "Git Bash 路径",
			gitBashPathHint: "bash.exe 的完整路径（如 D:\\soft\\Git\\bin\\bash.exe），也可填 Git 安装目录（会自动探测 bin/ 或 usr/bin/）。留空则自动探测。",
			defaultWorkdir: "默认工作目录",
			defaultWorkdirHint: "当某次调用没有自带 workdir 时使用。留空则用会话工作区。",
			defaultTimeoutMs: "默认超时（毫秒）",
			defaultTimeoutMsHint: "单条命令允许运行多久，超时后整棵进程树会被终止。",
			maxOutputBytes: "单次输出上限（字节）",
			maxOutputBytesHint: "超出部分会溢出，并被标记为已截断。",
			loginShell: "登录 Shell",
			loginShellHint: "以 --login 启动每条命令，加载 Git Bash 的 profile / PATH。",
			save: "保存",
			saving: "保存中…",
			discard: "放弃修改",
			loading: "正在加载配置…",
			unavailable: "该插件当前未加载，暂时无法配置。",
			readOnly: "本部署的设置为只读。",
			saveFailed: "本部署没有接受这些值，已保留供你修改。",
			saved: "已保存",
			invalidNumber: "请填一个正整数。",
			overridden: "已覆盖"
		};
		//#endregion

		//#region fields
		const FIELDS = [
			{ key: "gitBashPath", kind: "text" },
			{ key: "defaultWorkdir", kind: "text" },
			{ key: "defaultTimeoutMs", kind: "number" },
			{ key: "maxOutputBytes", kind: "number" },
			{ key: "loginShell", kind: "bool" }
		];
		function norm(v, kind) {
			if (kind === "bool") return v === true || v === "true";
			if (kind === "number") {
				if (v === undefined || v === null || v === "") return "";
				return String(v);
			}
			return v === undefined || v === null ? "" : String(v);
		}
		function same(a, b, kind) {
			return norm(a, kind) === norm(b, kind);
		}
		//#endregion

		const NS = "dsh-git-bash";
		const inject = ["slots", "locale", "configForms"];

		const styles = {
			root: { display: "flex", flexDirection: "column", gap: "10px" },
			head: { display: "flex", flexDirection: "column", gap: "4px" },
			title: { fontSize: "13px", fontWeight: 600, color: "var(--dsw-alias-label-primary)" },
			desc: { fontSize: "12px", lineHeight: "1.5", color: "var(--dsw-alias-label-tertiary)" },
			grid: { display: "flex", flexDirection: "column", gap: "12px" },
			field: { display: "flex", flexDirection: "column", gap: "4px" },
			labelRow: { display: "flex", alignItems: "center", gap: "6px" },
			label: { fontSize: "12px", fontWeight: 500, color: "var(--dsw-alias-label-secondary)" },
			badge: {
				fontSize: "10px",
				padding: "1px 6px",
				borderRadius: "999px",
				color: "var(--dsw-alias-state-business-primary)",
				border: "1px solid var(--dsw-alias-state-business-primary)"
			},
			hint: { fontSize: "11px", lineHeight: "1.5", color: "var(--dsw-alias-label-dimmed)" },
			input: {
				boxSizing: "border-box",
				width: "100%",
				padding: "6px 9px",
				fontSize: "12px",
				fontFamily: "var(--dsw-font-family)",
				color: "var(--dsw-alias-label-primary)",
				background: "var(--dsw-alias-bg-layer-2)",
				border: "1px solid var(--dsw-alias-border-l4)",
				borderRadius: "var(--dsw-radius-md)",
				outline: "none"
			},
			checkRow: { display: "flex", alignItems: "center", gap: "8px" },
			footer: { display: "flex", alignItems: "center", gap: "10px" },
			btn: {
				fontSize: "12px",
				padding: "5px 14px",
				borderRadius: "var(--dsw-radius-md)",
				border: "1px solid transparent",
				cursor: "pointer"
			},
			primary: {
				color: "var(--dsw-alias-label-primary-foreground)",
				background: "var(--dsw-alias-state-business-primary)"
			},
			ghost: {
				color: "var(--dsw-alias-label-secondary)",
				background: "transparent",
				border: "1px solid var(--dsw-alias-border-l4)"
			},
			note: { fontSize: "11px", color: "var(--dsw-alias-label-dimmed)" },
			err: { fontSize: "11px", color: "var(--dsw-alias-state-error-primary)" },
			ok: { fontSize: "11px", color: "var(--dsw-alias-state-success-primary)" }
		};

		function ConfigCard(props) {
			const t = props.t || ((k) => k);
			const cfg = props.cfg;
			if (props.view === "summary") return t("summary");

			const [snap, setSnap] = React.useState(() => cfg.getSnapshot());
			React.useEffect(() => {
				return cfg.subscribe(() => setSnap(cfg.getSnapshot()));
			}, [cfg]);
			const [edits, setEdits] = React.useState({});
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState(null);
			const [saved, setSaved] = React.useState(false);

			if (snap.status === "loading") return h("div", { style: styles.note }, t("loading"));
			if (snap.status !== "ready") return h("div", { style: styles.note }, t("unavailable"));

			const value = snap.value || {};
			const disabled = !snap.writable || busy;
			const getv = (f) => (Object.prototype.hasOwnProperty.call(edits, f.key) ? edits[f.key] : norm(value[f.key], f.kind));

			function setField(key, v) {
				setSaved(false);
				setError(null);
				setEdits((prev) => {
					const next = Object.assign({}, prev);
					next[key] = v;
					return next;
				});
			}

			const dirty = FIELDS.some((f) => {
				if (!Object.prototype.hasOwnProperty.call(edits, f.key)) return false;
				return !same(edits[f.key], value[f.key], f.kind);
			});

			async function save() {
				const ops = [];
				for (const f of FIELDS) {
					if (!Object.prototype.hasOwnProperty.call(edits, f.key)) continue;
					const raw = edits[f.key];
					if (same(raw, value[f.key], f.kind)) continue;
					let out = raw;
					if (f.kind === "number") {
						const n = Number(String(raw).trim());
						if (!Number.isFinite(n) || n <= 0) {
							setError(t("invalidNumber"));
							return;
						}
						out = Math.floor(n);
					}
					if (f.kind === "text" && String(raw).trim() === "") {
						ops.push({ op: "unset", path: [f.key] });
					} else {
						ops.push({ op: "set", path: [f.key], value: out });
					}
				}
				if (ops.length === 0) {
					setEdits({});
					return;
				}
				setBusy(true);
				setError(null);
				try {
					const ok = await cfg.mutate(ops, snap.revision);
					if (ok) {
						setEdits({});
						setSaved(true);
					} else {
						setError(t("saveFailed"));
					}
				} catch (err) {
					setError((err && err.message) || t("saveFailed"));
				} finally {
					setBusy(false);
				}
			}

			const isOverridden = (f) => {
				const user = snap.user;
				return !!(user && Object.prototype.hasOwnProperty.call(user, f.key) && user[f.key] !== undefined);
			};

			const fields = FIELDS.map((f) => {
				const label = t(f.key);
				const hint = t(f.key + "Hint");
				if (f.kind === "bool") {
					return h(
						"div",
						{ key: f.key, style: styles.field },
						h(
							"div",
							{ style: styles.checkRow },
							h("input", {
								id: NS + "-" + f.key,
								type: "checkbox",
								checked: !!getv(f),
								disabled,
								onChange: (e) => setField(f.key, e.target.checked)
							}),
							h("label", { htmlFor: NS + "-" + f.key, style: styles.label }, label),
							isOverridden(f) ? h("span", { style: styles.badge }, t("overridden")) : null
						),
						h("div", { style: styles.hint }, hint)
					);
				}
				return h(
					"div",
					{ key: f.key, style: styles.field },
					h(
						"div",
						{ style: styles.labelRow },
						h("label", { htmlFor: NS + "-" + f.key, style: styles.label }, label),
						isOverridden(f) ? h("span", { style: styles.badge }, t("overridden")) : null
					),
					h("input", {
						id: NS + "-" + f.key,
						type: f.kind === "number" ? "number" : "text",
						value: getv(f),
						disabled,
						spellCheck: false,
						autoComplete: "off",
						placeholder: f.kind === "text" ? t(f.key + "Hint") : "",
						onChange: (e) => setField(f.key, e.target.value),
						style: styles.input
					}),
					h("div", { style: styles.hint }, hint)
				);
			});

			return h(
				"div",
				{ style: styles.root },
				h(
					"div",
					{ style: styles.head },
					h("div", { style: styles.title }, t("title")),
					h("div", { style: styles.desc }, t("description"))
				),
				h("div", { style: styles.grid }, fields),
				h(
					"div",
					{ style: styles.footer },
					h(
						"button",
						{
							type: "button",
							disabled: disabled || !dirty,
							onClick: save,
							style: Object.assign({}, styles.btn, styles.primary, disabled || !dirty ? { opacity: 0.5, cursor: "default" } : {})
						},
						busy ? t("saving") : t("save")
					),
					h(
						"button",
						{
							type: "button",
							disabled: disabled || !dirty,
							onClick: () => {
								setEdits({});
								setError(null);
								setSaved(false);
							},
							style: Object.assign({}, styles.btn, styles.ghost, disabled || !dirty ? { opacity: 0.5, cursor: "default" } : {})
						},
						t("discard")
					),
					!snap.writable ? h("span", { style: styles.note }, t("readOnly")) : null,
					error ? h("span", { style: styles.err }, error) : null,
					!error && saved ? h("span", { style: styles.ok }, t("saved")) : null
				)
			);
		}

		function apply(ctx) {
			const t = ctx.locale.bind(NS);
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-git-bash: client dictionaries");
			const cfg = ctx.configForms.get(NS);
			// 1) The bundle's component row: turns the row title into a button that
			// opens a dedicated configuration page (view: "page").
			ctx.effect(
				() =>
					ctx.slots.inject("plugins.row.config", () =>
						ctx.slots.register(
							{
								name: "plugins.row.config",
								key: NS + "#" + NS,
								locale: NS,
								inject: () => ({ cfg })
							},
							ConfigCard
						)
					),
				"dsh-git-bash: row config page"
			);
			// 2) An inline configuration section on the bundle's own page, shown once
			// the Host serves this plugin's settings namespace.
			ctx.effect(() => {
				const mirror = ctx.configForms.describe();
				let off;
				const sync = () => {
					const namespaces = (mirror.getSnapshot().view?.namespaces || []).map((v) => v.ns);
					const served = namespaces.includes(NS);
					if (served && off === undefined) {
						off = ctx.slots.inject("plugins.bundle.config", () =>
							ctx.slots.register(
								{
									name: "plugins.bundle.config",
									key: NS,
									locale: NS,
									inject: () => ({ cfg })
								},
								ConfigCard
							)
						);
					} else if (!served && off !== undefined) {
						off();
						off = undefined;
					}
				};
				const unsubscribe = mirror.subscribe(sync);
				mirror.ensure();
				sync();
				return () => {
					unsubscribe();
					if (off !== undefined) off();
					off = undefined;
				};
			}, "dsh-git-bash: bundle config section");
			void t;
		}

		exports.NS = NS;
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
