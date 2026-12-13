/**
 * Thinking graph — a Conversation view that draws one Session as a layered
 * operator graph, in the spirit of a TensorFlow/ONNX op graph.
 *
 * Data comes from the Chat snapshot the conversation shell already publishes
 * through the standard `useChat` hook, plus the parent Session's `subagentCatalog`
 * projection; nothing is written to the Session log and no model request is made.
 *
 * Graph grammar: one node per model round. A round holds its thinking, the tool
 * calls it dispatched, and the direction it chose for the next round; subagent
 * children are drawn as fenced collections in a pocket under their row.
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-think-graph',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'think-graph'
    const NODE_W = 377
    const NODE_H = 239
    const COL_GAP = 52
    const ROW_GAP = 30
    const CLUSTER_W = 552
    const CLUSTER_H = 126
    const CLUSTER_GAP = 22
    const LANE_GAP = 54
    const MIN_ZOOM = 0.2
    const MAX_ZOOM = 2.2
    const FIT_ZOOM_MAX = 1.0
    /** Fraction of the board the default fit aims to occupy, margins included. */
    const FIT_FILL = 0.7
    /** Never auto-shrink below this: past it the graph reads as a dense clump. */
    const FIT_MIN_ZOOM = 0.6
    const VIEW_PAD = 18
    const BOARD_MARGIN = 20
    const LONG_LIMIT = 12000
    const NODE_BUDGET = 400

    /** Tool names that spawn a child Session instead of doing inline work. */
    const SUBAGENT_TOOLS = new Set(['subagent', 'subagent_fork', 'spawn_teammate'])

    const en = {
      'view.label': 'Thinking graph',
      'view.graph': 'Graph',
      'view.outline': 'Outline',
      'view.context': 'Context',
      'view.concepts': 'Concepts',
      'concept.intro': 'One chat is a Session. A Session holds several Turns (one per user request), and each Turn runs several Steps — one model request each. ReAct loops between Steps; tools are a Step\'s attributes; a subagent is a child Session.',
      'concept.session.name': 'Session 会话',
      'concept.session.def': 'One chat: one session id, one append-only log, one model context. Persisted as session.v4.jsonl.zstd.',
      'concept.session.ui': 'The data source of this tab; never merged with another chat.',
      'concept.turn.name': 'Turn 回合',
      'concept.turn.def': 'One user-initiated exchange, including mid-turn steering. Ends as completed / aborted / error / max-tokens.',
      'concept.turn.ui': 'Toolbar turn picker: 第 N 轮. Context: messages carry their origin turn.',
      'concept.step.name': 'Step 步',
      'concept.step.def': 'One model request/response — one ReAct iteration. The request carries the whole context; the response carries reasoning, text and tool calls.',
      'concept.step.ui': 'A graph/outline node: 第 N 步. Context: one request block.',
      'concept.tool.name': 'Tool call 工具',
      'concept.tool.def': 'One tool execution inside a step plus its result.',
      'concept.tool.ui': 'The node\'s attr line: read=ok.',
      'concept.subagent.name': 'Subagent 子代理',
      'concept.subagent.def': 'A child Session spawned by a tool call: its own log and context.',
      'concept.subagent.ui': 'A fenced collection under the delegating step; Open subagent switches to it.',
      'concept.compaction.name': 'Compaction 压缩',
      'concept.compaction.def': 'A boundary where older messages are replaced by a summary. The log keeps the originals.',
      'concept.compaction.ui': 'A note node; earlier turns leave the model input after it.',
      'concept.roles.title': 'Message roles',
      'concept.roles.text': 'What the model sees in each request: conversation roles (user / assistant / tool) and harness roles (system / context).',
      'concept.role.user.name': 'user — 用户',
      'concept.role.user.def': 'A human message. Opens a Turn; replayed to the model as the user role.',
      'concept.role.user.ui': 'Context rows with only a turn tag: it enters before step 1.',
      'concept.role.assistant.name': 'assistant — 助手',
      'concept.role.assistant.def': 'The model\'s own output: reasoning + text + tool calls. Replayed into later requests as the assistant role — it is history, not harness.',
      'concept.role.assistant.ui': 'The round node body; in context rows it appears tagged with the turn and step that produced it.',
      'concept.role.tool.name': 'tool — 工具结果',
      'concept.role.tool.def': 'The result of one tool execution (success or failure), replayed as the tool role.',
      'concept.role.tool.ui': 'The node\'s attr; in context rows tagged with the calling step.',
      'concept.role.system.name': 'system — 系统提示词',
      'concept.role.system.def': 'The prompt assembled by the harness (identity, rules, runtime context), sent as the system role on every request.',
      'concept.role.system.ui': 'Inspector → Harness input; also the harness row in Context.',
      'concept.role.context.name': 'context — 注入上下文',
      'concept.role.context.def': 'Harness-injected developer context such as plans, skill catalogs and runtime notices.',
      'concept.role.context.ui': 'Inspector → Harness input, grouped by producer; also a harness row in Context.',
      'concept.rel.title': 'Relations',
      'concept.rel.text': 'Session ⊃ Turn ⊃ Step. Context accumulates across Turns but never across Sessions. A subagent is a separate Session, so it shares nothing unless it is forked.',
      'concept.views.title': 'What each tab shows',
      'concept.views.text': 'Graph — steps as op nodes with their attrs. Outline — one step per row, children indented. Context — every request split into the exact input messages (tagged with their origin turn) plus that step\'s output.',
      'ctx.request': 'Turn {turn} · step {step}',
      'ctx.all': 'All turns',
      'ctx.outputRow': 'output',
      'ctx.conv': 'Conversation',
      'label.content': 'Content',
      'ctx.hint': 'Every block is clickable: pick one to read it on the right.',
      'view.collapse': 'Collapse',
      'view.expand': 'Expand',
      'bar.count': '{nodes} nodes · {turns} turns',
      'bar.agents': '{agents} subagents',
      'bar.zoomIn': 'Zoom in',
      'bar.zoomOut': 'Zoom out',
      'bar.fit': 'Fit',
      'bar.loadOlder': 'Load older history',
      'bar.loadingOlder': 'Loading…',
      'bar.truncated': 'Showing the last {shown} of {total} nodes',
      'bar.showAll': 'Show every node',
      'bar.focusTail': 'Back to the last {limit}',
      'band.turn': 'Turn {turn}',
      'label.turn': 'Turn',
      'bar.turnOption': 'Turn {turn} · {question}',
      'label.goal': 'Goal',
      'label.input': 'Input (rebuilt)',
      'harness.title': 'Harness input',
      'harness.hint': 'System prompt and injected context sent with this request; not part of the visible conversation.',
      'harness.system': 'System prompt',
      'harness.context': 'Injected context',
      'harness.omitted': '{count} earlier items omitted',
      'harness.request': 'Request',
      'input.hint': 'Rebuilt from the loaded conversation; the system prompt and tool schemas are not included.',
      'harness.title': 'Harness input',
      'harness.hint': 'System prompt and injected context sent with this request; not part of the visible conversation.',
      'harness.system': 'System prompt',
      'harness.context': 'Injected context',
      'harness.omitted': '{count} earlier items omitted',
      'harness.request': 'Request',
      'input.omitted': '{count} earlier messages omitted',
      'label.attr': 'attr',
      'label.thought': 'Thinking',
      'label.direction': 'Next',
      'label.question': 'Question',
      'label.conclusion': 'Answer',
      'label.summary': 'Summary',
      'label.reason': 'Reason',
      'label.args': 'Arguments',
      'label.result': 'Result',
      'label.error': 'Error',
      'node.type.input': 'input',
      'node.type.steer': 'steer',
      'node.type.round': 'round',
      'node.type.answer': 'answer',
      'node.type.error': 'error',
      'node.type.note': 'note',
      'node.type.agent': 'subagent',
      'node.input': 'User message',
      'node.steering': 'User interjection',
      'node.round': 'Step {step}',
      'node.answer': 'Final answer',
      'node.error': 'Turn failed',
      'node.maxTokens': 'Output cap reached',
      'node.compaction': 'Context compaction',
      'node.compactionEmpty': '(summary unavailable)',
      'node.errorFallback': 'Unknown error',
      'node.inputEmpty': '(empty message)',
      'node.steeringEmpty': '(empty interjection)',
      'goal.problem.read': 'Settle what {target} actually contains',
      'goal.problem.search': 'Confirm how {query} is used in the code',
      'goal.problem.command': 'See what {command} reports',
      'goal.problem.web': 'Find out what {query} really is',
      'goal.problem.webFetch': 'Understand what {url} says',
      'goal.problem.edit': 'Make {target} do what the step needs',
      'goal.problem.todo': 'Re-align what this turn is working towards',
      'goal.problem.goal': 'Decide what this Session should achieve',
      'goal.problem.skill': 'Get the {name} procedure right',
      'goal.problem.present': 'Hand the result to the person',
      'goal.problem.ask': 'Settle the choice with the person',
      'goal.problem.delegate': 'Reach the part that needs deeper digging',
      'goal.problem.delegateTask': 'Settle “{task}”',
      'goal.problem.delegateNamed': 'Settle what {agent} has to dig out',
      'goal.problem.generic': 'Work out the {tool} side of the problem',
      'goal.problem.join': '; ',
      'goal.input': 'Understand the request and fix the goal of this turn',
      'goal.steering': 'Take in the user’s correction and adjust course',
      'goal.answer': 'Form and deliver the final conclusion',
      'goal.round': 'Advance the judgement one step',
      'goal.error': 'Report why the turn failed',
      'goal.compaction': 'Compact the context to free the window',
      'goal.tool.read': 'Read {target}',
      'goal.tool.write': 'Write {target}',
      'goal.tool.edit': 'Edit {target}',
      'goal.tool.command': 'Run: {command}',
      'goal.tool.search': 'Search {query}',
      'goal.tool.glob': 'Enumerate files: {pattern}',
      'goal.tool.webSearch': 'Search the web for {query}',
      'goal.tool.webFetch': 'Fetch {url}',
      'goal.tool.skill': 'Load the {name} skill',
      'goal.tool.todo': 'Update the task list',
      'goal.tool.goal': 'Set or update the Session goal',
      'goal.tool.ask': 'Ask the user to confirm',
      'goal.tool.present': 'Publish deliverables',
      'goal.tool.delegate': 'Delegate to a subagent',
      'goal.tool.generic': 'Call {tool}',
      'direction.finish': 'Wrap up with the final answer',
      'direction.wait': 'Wait for the running step',
      'direction.error': 'Explain the failure',
      'status.done': 'done',
      'status.failed': 'failed',
      'status.running': 'running',
      'status.thinking': 'reasoning',
      'status.interrupted': 'interrupted',
      'status.unknown': 'unknown',
      'meta.step': 'step {step}',
      'meta.turn': 'turn {turn}',
      'meta.tokens': 'Tokens in {input} · out {output}',
      'detail.close': 'Close',
      'detail.resize': 'Drag to resize',
      'detail.float': 'Float',
      'detail.dock': 'Dock',
      'detail.drag': 'Drag to move · double-click to maximise',
      'empty.title': 'No reasoning chain yet',
      'empty.body': 'Once the model starts reasoning, every round becomes one node: its goal, its thinking, the tools it called, and the direction it picked for the next round. Subagent work is fenced into a collection below the round that spawned it.',
      'edge.followUp': 'follow-up',
      'hint.pan': 'Drag to pan · ⌘/Ctrl + wheel to zoom',
      'attr.more': '+{count}',
      'cluster.subagent': 'Subagent',
      'cluster.task': 'Task',
      'cluster.report': 'Report',
      'cluster.open': 'Open subagent',
      'cluster.pending': 'No result yet',
      'cluster.mode.one-shot': 'one-shot',
      'cluster.mode.continuable': 'continuable',
      'cluster.mode.unknown': 'unknown',
      'cluster.mode.external': 'external',
    }

    const zh = {
      'view.label': '思考图谱',
      'view.graph': '图谱',
      'view.outline': '大纲',
      'view.context': '上下文',
      'view.concepts': '概念',
      'concept.intro': '一个 chat = 一个 Session（会话）；Session 里有多个 Turn（回合，每次用户请求一轮）；每个 Turn 里跑多个 Step（步，一次模型请求/响应）。ReAct 循环发生在 Step 之间；工具是 Step 的属性；子代理是一个子 Session。',
      'concept.session.name': 'Session 会话',
      'concept.session.def': '一个 chat：一个 session id、一份 append-only 日志（session.v4.jsonl.zstd）、一份模型上下文。',
      'concept.session.ui': '本页签的数据源；永远不会和另一个 chat 合并。',
      'concept.turn.name': 'Turn 回合',
      'concept.turn.def': '一次用户发起的沟通，包含中途插话；结束原因为 completed / aborted / error / max-tokens。',
      'concept.turn.ui': '工具栏「轮次」下拉：第 N 轮；上下文里消息带来源轮次。',
      'concept.step.name': 'Step 步',
      'concept.step.def': '一次模型请求/响应 = ReAct 的一步；请求带完整上下文，响应带 reasoning、text 与 tool calls。',
      'concept.step.ui': '图谱/大纲里的一个节点：第 N 步；上下文里的一个请求块。',
      'concept.tool.name': 'Tool call 工具',
      'concept.tool.def': '步内的一次工具执行及其结果。',
      'concept.tool.ui': '节点上的 attr 行：read=ok。',
      'concept.subagent.name': 'Subagent 子代理',
      'concept.subagent.def': '由工具调用派生的子 Session：独立日志、独立上下文。',
      'concept.subagent.ui': '委派步下方带背景的集合；「打开子会话」可切过去。',
      'concept.compaction.name': 'Compaction 压缩',
      'concept.compaction.def': '旧消息被摘要替换的边界；日志仍保留原文。',
      'concept.compaction.ui': 'note 节点；此后的轮次不再出现在模型输入里。',
      'concept.roles.title': '消息角色',
      'concept.roles.text': '模型每次请求里能看到的东西，按角色分两类：对话角色（user / assistant / tool）与 harness 角色（system / context）。',
      'concept.role.user.name': 'user — 用户',
      'concept.role.user.def': '人说的话；开启一个新的 Turn；以 user 角色回灌给模型。',
      'concept.role.user.ui': '上下文里只带轮次徽标的行——它在第 1 步之前进入上下文。',
      'concept.role.assistant.name': 'assistant — 助手',
      'concept.role.assistant.def': '模型自己的输出（reasoning + text + tool calls），在后续请求里以 assistant 角色回灌——属于对话历史，不是 harness。',
      'concept.role.assistant.ui': '轮次节点的正文；上下文里带产生它的轮次与步号。',
      'concept.role.tool.name': 'tool — 工具结果',
      'concept.role.tool.def': '一次工具执行的结果（成功或失败），以 tool 角色回灌。',
      'concept.role.tool.ui': '节点上的 attr；上下文里带调用它的步号。',
      'concept.role.system.name': 'system — 系统提示词',
      'concept.role.system.def': 'harness 组装的提示词（身份、规则、运行时上下文），每次请求都以 system 角色发送。',
      'concept.role.system.ui': '右栏 → Harness 输入；上下文里的 harness 行。',
      'concept.role.context.name': 'context — 注入上下文',
      'concept.role.context.def': 'harness 注入的开发者上下文：计划、技能目录、运行时通知等。',
      'concept.role.context.ui': '右栏 → Harness 输入，按 producer 分组；上下文里的 harness 行。',
      'concept.rel.title': '关系',
      'concept.rel.text': 'Session ⊃ Turn ⊃ Step。上下文跨 Turn 累计，但绝不跨 Session；子代理是另一个 Session，除非 fork 否则不共享任何东西。',
      'concept.views.title': '三个页签各自展示什么',
      'concept.views.text': '图谱——Step 作为算子节点 + 它的 attr；大纲——一行一个 Step，子节点缩进；上下文——每次请求拆成精确的输入消息（标来源轮次）+ 该步输出。',
      'ctx.request': '第 {turn} 轮 · 第 {step} 步',
      'ctx.all': '全部轮次',
      'ctx.outputRow': '输出',
      'ctx.conv': '对话输入',
      'label.content': '内容',
      'ctx.hint': '每一块都可以点开，在右侧看该块的完整内容。',
      'view.collapse': '折叠',
      'view.expand': '展开',
      'bar.count': '{nodes} 个节点 · {turns} 轮',
      'bar.agents': '{agents} 个子代理',
      'bar.zoomIn': '放大',
      'bar.zoomOut': '缩小',
      'bar.fit': '适应',
      'bar.loadOlder': '加载更早记录',
      'bar.loadingOlder': '加载中…',
      'bar.truncated': '仅显示最近 {shown}/{total} 个节点',
      'bar.showAll': '显示全部节点',
      'bar.focusTail': '回到最近 {limit} 个',
      'band.turn': '第 {turn} 轮',
      'label.turn': '轮次',
      'bar.turnOption': '第 {turn} 轮 · {question}',
      'label.goal': '目标',
      'label.input': '模型输入（重建）',
      'harness.title': 'Harness input',
      'harness.hint': 'System prompt and injected context sent with this request; not part of the visible conversation.',
      'harness.system': 'System prompt',
      'harness.context': 'Injected context',
      'harness.omitted': '{count} earlier items omitted',
      'harness.request': 'Request',
      'input.hint': '按已加载的对话重建；不含系统提示词与工具定义。',
      'harness.title': 'Harness 输入',
      'harness.hint': '随请求发送的系统提示词与注入上下文，不属于可见对话。',
      'harness.system': '系统提示词',
      'harness.context': '注入上下文',
      'harness.omitted': '更早的 {count} 项已省略',
      'harness.request': '请求参数',
      'input.omitted': '更早的 {count} 条已省略',
      'label.attr': 'attr',
      'label.thought': '思考',
      'label.direction': '方向',
      'label.question': '问题',
      'label.conclusion': '结论',
      'label.summary': '摘要',
      'label.reason': '原因',
      'label.args': '参数',
      'label.result': '结果',
      'label.error': '错误',
      'node.type.input': '输入',
      'node.type.steer': '插话',
      'node.type.round': '轮次',
      'node.type.answer': '答复',
      'node.type.error': '错误',
      'node.type.note': '记录',
      'node.type.agent': '子代理',
      'node.input': '用户消息',
      'node.steering': '用户插话',
      'node.round': '第 {step} 步',
      'node.answer': '最终答复',
      'node.error': '回合失败',
      'node.maxTokens': '输出达到上限',
      'node.compaction': '上下文压缩',
      'node.compactionEmpty': '（摘要不可用）',
      'node.errorFallback': '未知错误',
      'node.inputEmpty': '（空消息）',
      'node.steeringEmpty': '（空插话）',
      'goal.problem.read': '弄清楚 {target} 里究竟有什么',
      'goal.problem.search': '确认 {query} 在代码中的位置与用法',
      'goal.problem.command': '看看 {command} 跑出来的结果',
      'goal.problem.web': '查清 {query} 到底是什么',
      'goal.problem.webFetch': '搞清楚 {url} 在讲什么',
      'goal.problem.edit': '让 {target} 达到这一步需要的样子',
      'goal.problem.todo': '重新对齐这一轮要解决的问题',
      'goal.problem.goal': '确定这个会话要达成什么',
      'goal.problem.skill': '把 {name} 的做法弄对',
      'goal.problem.present': '把结果交到人手里',
      'goal.problem.ask': '把选择确定下来',
      'goal.problem.delegate': '搞清需要深挖的那一块',
      'goal.problem.delegateTask': '搞清「{task}」这件事',
      'goal.problem.delegateNamed': '搞清 {agent} 要挖出来的东西',
      'goal.problem.generic': '处理 {tool} 这一侧的问题',
      'goal.problem.join': '；',
      'goal.input': '理解请求，确定这一轮要达成的目标',
      'goal.steering': '接收用户补充的信息并修正方向',
      'goal.answer': '形成并交付最终结论',
      'goal.round': '推进一步判断',
      'goal.error': '说明这一轮失败的原因',
      'goal.compaction': '压缩上下文以腾出窗口',
      'goal.tool.read': '读取 {target}',
      'goal.tool.write': '写入 {target}',
      'goal.tool.edit': '修改 {target}',
      'goal.tool.command': '执行命令：{command}',
      'goal.tool.search': '检索 {query}',
      'goal.tool.glob': '枚举文件：{pattern}',
      'goal.tool.webSearch': '联网检索 {query}',
      'goal.tool.webFetch': '抓取 {url}',
      'goal.tool.skill': '加载技能 {name}',
      'goal.tool.todo': '更新任务清单',
      'goal.tool.goal': '设定或更新会话目标',
      'goal.tool.ask': '请用户确认',
      'goal.tool.present': '交付产出文件',
      'goal.tool.delegate': '委派给子代理',
      'goal.tool.generic': '调用 {tool}',
      'direction.finish': '收尾：给出最终答复',
      'direction.wait': '等待正在进行的步骤',
      'direction.error': '说明失败原因',
      'status.done': '完成',
      'status.failed': '失败',
      'status.running': '进行中',
      'status.thinking': '推理中',
      'status.interrupted': '已中断',
      'status.unknown': '未知',
      'meta.step': '第 {step} 步',
      'meta.turn': '第 {turn} 轮',
      'meta.tokens': '输入 {input} · 输出 {output} tokens',
      'detail.close': '关闭',
      'detail.resize': '拖动调整宽度',
      'detail.float': '浮动',
      'detail.dock': '停靠',
      'detail.drag': '拖动移动 · 双击最大化',
      'empty.title': '还没有可展示的思考链',
      'empty.body': '模型开始推理后，每一轮都会成为一个节点：它的目标、思考、发起的工具调用，以及它为下一轮选定的方向；子代理的工作会在发起它的那一轮下方单独圈成一个集合。',
      'edge.followUp': '追问',
      'hint.pan': '拖动平移 · ⌘/Ctrl + 滚轮缩放',
      'attr.more': '+{count}',
      'cluster.subagent': '子代理',
      'cluster.task': '任务',
      'cluster.report': '报告',
      'cluster.open': '打开子会话',
      'cluster.pending': '还没有返回结果',
      'cluster.mode.one-shot': '一次性',
      'cluster.mode.continuable': '可续聊',
      'cluster.mode.unknown': '未知',
      'cluster.mode.external': '外部',
    }

    const DICTS = { en, zh }

    /** Pale, mutually distinct card tints. A node keeps its tint by id hash. */
    const CARD_TINTS = [
      { bg: '#eaf2ff', ink: '#2f6fed' },
      { bg: '#e9f8ee', ink: '#1a7f4b' },
      { bg: '#fff4e3', ink: '#b45309' },
      { bg: '#f3edff', ink: '#6d4bd8' },
      { bg: '#ffecef', ink: '#c2415e' },
      { bg: '#e6f7f7', ink: '#0f766e' },
      { bg: '#f6f1e7', ink: '#8a6a2f' },
      { bg: '#eef1fb', ink: '#4752b8' },
    ]

    /** Stable pale tint for one turn number. */
    function turnTint(turn) {
      if (typeof turn !== 'number' || turn <= 0) return null
      return CARD_TINTS[(turn - 1) % CARD_TINTS.length]
    }

    function tintFor(id) {
      let hash = 0
      const text = String(id)
      for (let index = 0; index < text.length; index += 1) {
        hash = (hash * 31 + text.charCodeAt(index)) >>> 0
      }
      return CARD_TINTS[hash % CARD_TINTS.length]
    }


    /* ------------------------------------------------------------------ */
    /* utilities                                                          */
    /* ------------------------------------------------------------------ */

    function fmt(template, values) {
      if (!values) return template
      return String(template).replace(/\{(\w+)\}/g, (match, key) => {
        const value = values[key]
        return value === undefined || value === null ? '' : String(value)
      })
    }

    function flat(text) {
      return String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim()
    }

    function clampText(text, max) {
      const value = flat(text)
      return value.length > max ? `${value.slice(0, max - 1)}…` : value
    }

    function limitText(text, limit) {
      const value = String(text === undefined || text === null ? '' : text)
      if (value.length <= limit) return value
      return `${value.slice(0, limit)}\n… (${value.length - limit} more characters)`
    }

    function prettyArgs(raw) {
      if (typeof raw !== 'string' || raw.trim() === '') return ''
      const value = parseJson(raw)
      if (!value) return raw
      try {
        return JSON.stringify(value, null, 2)
      } catch {
        return raw
      }
    }

    function parseJson(raw) {
      if (typeof raw !== 'string' || raw.trim() === '') return null
      try {
        const value = JSON.parse(raw)
        return value && typeof value === 'object' ? value : null
      } catch {
        return null
      }
    }

    function baseName(path) {
      const value = String(path || '')
      const parts = value.split('/').filter(Boolean)
      return parts.length ? parts[parts.length - 1] : value
    }

    function textOfBlocks(blocks) {
      if (!Array.isArray(blocks)) return ''
      let out = ''
      for (const block of blocks) {
        if (!block || block.type !== 'text' || typeof block.text !== 'string') continue
        out += (out ? '\n' : '') + block.text
      }
      return out
    }

    function countBlocks(blocks, type) {
      if (!Array.isArray(blocks)) return 0
      let total = 0
      for (const block of blocks) if (block && block.type === type) total += 1
      return total
    }

    function fileNamesOf(blocks) {
      if (!Array.isArray(blocks)) return []
      const names = []
      for (const block of blocks) {
        if (!block || block.type !== 'file') continue
        const name = block.attachment && block.attachment.name
        if (typeof name === 'string' && name) names.push(name)
      }
      return names
    }

    function clockOf(time) {
      if (typeof time !== 'number' || !Number.isFinite(time)) return ''
      const date = new Date(time)
      const pad = value => String(value).padStart(2, '0')
      return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    }


    /** First sentence of a reasoning block, used as the step's stated goal. */
    /** Markers that make a sentence read as a problem or intent rather than an action. */
    const PROBLEM_MARKERS = /需要|要解决|搞清楚|弄清|确认|确保|判断|是否|为了|希望|避免|保证|问题|排查|验证|目标|打算|准备/

    /** Leading filler that says nothing about the step's problem. */
    const DISCOURSE = /^(?:好(?:的|吧)?|那么|接下来|现在|然后|我们|我来|我先|接着|所以|因此|不过|但是)[，,、：:\s]*/

    function tidyClause(text) {
      return text.replace(DISCOURSE, '').replace(/[吧呢啊呀]+$/u, '').trim()
    }

    function sentencesOf(text) {
      const value = String(text || '')
        .replace(/[`*_>#]/g, ' ')
        .replace(/^\s*[-+*\d.、)）]+\s*/gm, '')
        .replace(/\s+/g, ' ')
        .trim()
      if (!value) return []
      return value
        .split(/(?<=[。！？!?；;])/u)
        .map(part => part.trim())
        .filter(part => part.length > 0)
    }

    /**
     * The sentence that frames what the step is trying to settle — a need, a
     * question or an intent. Reading an action ("read a file") tells a reader
     * nothing about why the step exists, so actions are only used as a fallback.
     */
    function problemFromThinking(text) {
      for (const sentence of sentencesOf(text)) {
        if (!PROBLEM_MARKERS.test(sentence)) continue
        return tidyClause(sentence.replace(/[。．.,，;；:：\s]+$/, '')).slice(0, 80)
      }
      return ''
    }

    /** First sentence, used only when nothing frames a problem. */
    function openingFromThinking(text) {
      const first = sentencesOf(text)[0]
      return first ? tidyClause(first.replace(/[。．.,，;；:：\s]+$/, '')).slice(0, 64) : ''
    }

    /** Restate one tool call as the question it answers, not as the action it performs. */
    function problemForCall(name, argsRaw, t) {
      const args = parseJson(argsRaw) || {}
      const pick = key => (typeof args[key] === 'string' ? args[key] : '')
      const path = pick('file_path') || pick('path')
      const target = baseName(path) || path
      switch (name) {
        case 'read':
          return fmt(t('goal.problem.read'), { target: target || '?' })
        case 'grep':
        case 'glob':
          return fmt(t('goal.problem.search'), { query: pick('pattern') || '?' })
        case 'bash':
        case 'pwsh':
          return fmt(t('goal.problem.command'), {
            command: clampText((pick('command') || '').split('\n')[0], 34) || '?',
          })
        case 'web_search':
          return fmt(t('goal.problem.web'), {
            query: clampText(
              Array.isArray(args.queries) ? args.queries.join(' / ') : pick('query'),
              34,
            ) || '?',
          })
        case 'web_fetch':
          return fmt(t('goal.problem.webFetch'), { url: clampText(pick('url'), 40) || '?' })
        case 'write':
        case 'edit':
        case 'apply_patch':
        case 'str_replace_editor':
          return fmt(t('goal.problem.edit'), { target: target || '?' })
        case 'todo_write':
          return t('goal.problem.todo')
        case 'create_goal':
        case 'update_goal':
          return t('goal.problem.goal')
        case 'skill':
          return fmt(t('goal.problem.skill'), { name: pick('name') || '?' })
        case 'present':
          return t('goal.problem.present')
        case 'ask_user_question':
          return t('goal.problem.ask')
        case 'subagent':
        case 'subagent_fork':
        case 'spawn_teammate':
        case 'workflow': {
          const task = typeof args.prompt === 'string'
            ? args.prompt
            : typeof args.task === 'string'
              ? args.task
              : typeof args.description === 'string'
                ? args.description
                : ''
          if (task.trim()) {
            return fmt(t('goal.problem.delegateTask'), { task: clampText(task, 30) })
          }
          const agent = typeof args.name === 'string' ? args.name : typeof args.agent === 'string' ? args.agent : ''
          return agent
            ? fmt(t('goal.problem.delegateNamed'), { agent })
            : t('goal.problem.delegate')
        }
        default:
          return fmt(t('goal.problem.generic'), { tool: name || '?' })
      }
    }

    /** Up to two tool-derived problems, joined so the card stays one line. */
    function problemFromCalls(calls, t) {
      const parts = []
      for (const call of calls) {
        if (parts.length >= 2) break
        const problem = problemForCall(call.name, call.argsRaw, t)
        if (problem) parts.push(problem)
      }
      return parts.join(t('goal.problem.join'))
    }


    function usageText(usage, t) {
      if (!usage || typeof usage !== 'object') return ''
      const input = typeof usage.inputTokens === 'number' ? usage.inputTokens : undefined
      const output = typeof usage.outputTokens === 'number' ? usage.outputTokens : undefined
      if (input === undefined && output === undefined) return ''
      return fmt(t('meta.tokens'), {
        input: input === undefined ? '?' : input,
        output: output === undefined ? '?' : output,
      })
    }

    /** Split an Assistant payload into the three parts the graph reasons about. */
    function assistantParts(blocks) {
      const parts = { reasoning: '', text: '', calls: [] }
      if (!Array.isArray(blocks)) return parts
      for (const block of blocks) {
        if (!block) continue
        if (block.kind === 'reasoning' && typeof block.text === 'string' && block.text.trim()) {
          parts.reasoning += (parts.reasoning ? '\n' : '') + block.text
        } else if (block.kind === 'text' && typeof block.text === 'string' && block.text.trim()) {
          parts.text += (parts.text ? '\n' : '') + block.text
        } else if (block.kind === 'tool-call') {
          parts.calls.push({
            callId: String(block.callId || ''),
            name: String(block.name || ''),
            argsRaw: typeof block.argsRaw === 'string' ? block.argsRaw : '',
          })
        }
      }
      return parts
    }

    /**
     * Turn one tool invocation into a readable goal plus a compact argument line.
     * The goal is intentional, not decorative: it names what the model is trying
     * to obtain from the tool.
     */
    function describeTool(name, argsRaw, t) {
      const args = parseJson(argsRaw) || {}
      const pick = key => (typeof args[key] === 'string' ? args[key] : '')
      const path = pick('file_path') || pick('path')
      const target = baseName(path) || path
      const argParts = []
      const pushArg = (key, value) => {
        if (value === undefined || value === '') return
        const shown = typeof value === 'object' ? JSON.stringify(value) : String(value)
        argParts.push(`${key}=${clampText(shown, 46)}`)
      }
      pushArg('file_path', pick('file_path'))
      if (argParts.length === 0 && path) pushArg('path', path)
      pushArg('command', pick('command'))
      pushArg('pattern', pick('pattern'))
      pushArg('query', pick('query'))
      pushArg('url', pick('url'))
      pushArg('objective', pick('objective'))

      let goal = ''
      switch (name) {
        case 'read':
          goal = fmt(t('goal.tool.read'), { target: target || '?' })
          break
        case 'write':
          goal = fmt(t('goal.tool.write'), { target: target || '?' })
          break
        case 'edit':
        case 'apply_patch':
        case 'str_replace_editor':
          goal = fmt(t('goal.tool.edit'), { target: target || '?' })
          break
        case 'bash':
        case 'pwsh':
        case 'terminal_open':
          goal = fmt(t('goal.tool.command'), {
            command: clampText((pick('command') || '').split('\n')[0], 40) || '?',
          })
          break
        case 'grep':
          goal = fmt(t('goal.tool.search'), { query: pick('pattern') || '?' })
          break
        case 'glob':
          goal = fmt(t('goal.tool.glob'), { pattern: pick('pattern') || '?' })
          break
        case 'web_search': {
          const queries = Array.isArray(args.queries) ? args.queries : []
          const query = queries.length ? queries.join(' / ') : pick('query')
          goal = fmt(t('goal.tool.webSearch'), { query: clampText(query, 40) || '?' })
          break
        }
        case 'web_fetch':
          goal = fmt(t('goal.tool.webFetch'), { url: clampText(pick('url'), 44) || '?' })
          break
        case 'skill':
          goal = fmt(t('goal.tool.skill'), { name: pick('name') || '?' })
          break
        case 'todo_write':
          goal = t('goal.tool.todo')
          break
        case 'create_goal':
        case 'update_goal':
          goal = t('goal.tool.goal')
          break
        case 'ask_user_question':
          goal = t('goal.tool.ask')
          break
        case 'present':
          goal = t('goal.tool.present')
          break
        case 'subagent':
        case 'subagent_fork':
        case 'spawn_teammate':
        case 'workflow':
          goal = t('goal.tool.delegate')
          break
        default:
          goal = fmt(t('goal.tool.generic'), { tool: name || '?' })
      }

      const argLine = argParts.length
        ? argParts.join('  ')
        : clampText(JSON.stringify(args), 160)
      return { goal, argLine }
    }


    /* ------------------------------------------------------------------ */
    /* model: Chat snapshot -> one node per round, plus subagent clusters */
    /* ------------------------------------------------------------------ */

    const EMPTY_SNAPSHOT = {
      order: [],
      nodes: { get: () => undefined, values: () => [] },
    }
    const EMPTY_CATALOG = []

    function readRecords(snapshot) {
      const store = snapshot && snapshot.nodes
      if (!store || typeof store.get !== 'function') return []
      const records = []
      const seenKeys = new Set()
      const seenNodes = new Set()
      const push = node => {
        if (!node || seenNodes.has(node)) return
        seenNodes.add(node)
        records.push(node)
      }
      const order = snapshot && Array.isArray(snapshot.order) ? snapshot.order : []
      for (const key of order) {
        if (seenKeys.has(key)) continue
        seenKeys.add(key)
        push(store.get(key))
      }
      if (typeof store.values === 'function') {
        for (const node of store.values()) push(node)
      }
      records.sort((a, b) => (a.anchorSeq || 0) - (b.anchorSeq || 0))
      return records
    }

    /** Read the first string field among `keys` from a JSON tool argument blob. */
    function toolArg(raw, keys) {
      const args = parseJson(raw)
      if (!args) return ''
      for (const key of keys) {
        const value = args[key]
        if (typeof value === 'string' && value.trim()) return value
      }
      return ''
    }

    /** How many rebuilt input messages one node keeps. */
    const INPUT_LIMIT = 40

    /** How many harness-supplied input parts one node keeps. */
    const HARNESS_LIMIT = 6

    function buildModel(snapshot, t, showAll, catalog) {
      const records = readRecords(snapshot)
      const nodes = []
      const byId = new Map()
      const edges = []
      const clusters = []
      const clusterByCall = new Map()
      const callsById = new Map()
      const edgeKeys = new Set()
      const pool = Array.isArray(catalog)
        ? catalog.filter(entry => entry && typeof entry.id === 'string')
        : []
      const used = new Set()
      const transcript = []
      const noteHistory = (role, text, step) => {
        const value = typeof text === 'string' ? text.trim() : ''
        if (!value) return
        transcript.push({
          role,
          text: value,
          turn: segment > 0 ? fmt(t('band.turn'), { turn: segment }) : '',
          turnNo: segment,
          step: typeof step === 'number' ? step : null,
        })
      }
      const harness = []
      const noteHarness = (label, text, kind) => {
        const value = typeof text === 'string' ? text.trim() : ''
        if (!value) return
        harness.push({ label, text: value, kind: kind || 'context' })
      }
      /** A prompt update replaces the one in force instead of appending a copy. */
      const replaceHarness = (kind, label, text) => {
        const value = typeof text === 'string' ? text.trim() : ''
        if (!value) return
        for (let index = harness.length - 1; index >= 0; index -= 1) {
          if (harness[index].kind !== kind) continue
          harness[index] = { label, text: value, kind }
          return
        }
        harness.push({ label, text: value, kind })
      }
      const takeHarness = () => {
        const omitted = Math.max(0, harness.length - HARNESS_LIMIT)
        return {
          items: harness.slice(omitted).map(entry => ({ label: entry.label, text: entry.text })),
          omitted,
        }
      }
      const takeInput = () => {
        const omitted = Math.max(0, transcript.length - INPUT_LIMIT)
        const messages = transcript.slice(omitted).map(entry => ({
          role: entry.role,
          text: entry.text,
          turn: entry.turn,
          turnNo: entry.turnNo,
          step: entry.step,
        }))
        const chars = transcript.reduce((sum, entry) => sum + entry.text.length, 0)
        return { messages, omitted, chars }
      }
      let frontier = []
      let segment = 0
      let totalNodes = 0

      const takeEntry = name => {
        const needle = typeof name === 'string' ? name.trim().toLowerCase() : ''
        if (needle) {
          const named = pool.find(entry => !used.has(entry.id)
            && typeof entry.name === 'string' && entry.name.toLowerCase() === needle)
          if (named) {
            used.add(named.id)
            return named
          }
        }
        const next = pool.find(entry => !used.has(entry.id))
        if (next) {
          used.add(next.id)
          return next
        }
        return undefined
      }

      const addNode = node => {
        if (node.segment) segmentSet.add(node.segment)
        nodes.push(node)
        byId.set(node.id, node)
        totalNodes += 1
        return node
      }
      const addEdge = (from, to, options) => {
        if (!from || !to || from === to) return
        if (!byId.has(from) || !byId.has(to)) return
        const key = `${from}>${to}`
        if (edgeKeys.has(key)) return
        edgeKeys.add(key)
        edges.push(Object.assign({ from, to }, options || {}))
      }
      const tailOf = list => (list.length ? list[list.length - 1] : undefined)

      const appendCluster = (node, call) => {
        const agentName = toolArg(call.argsRaw, ['name', 'agent', 'agentName'])
        const entry = takeEntry(agentName)
        const cluster = {
          id: `agent:${call.callId}`,
          parentId: node.id,
          callId: call.callId,
          childId: entry ? String(entry.id) : '',
          name: (entry && entry.name) || agentName || t('cluster.subagent'),
          mode: (entry && entry.mode) || '',
          task:
            toolArg(call.argsRaw, ['prompt', 'task', 'message', 'input', 'description']) ||
            (entry && typeof entry.label === 'string' ? entry.label : ''),
          report: '',
          status: 'running',
        }
        clusters.push(cluster)
        clusterByCall.set(call.callId, cluster)
      }

      const segmentSet = new Set()
      for (const record of records) {
        const kind = record.kind
        const data = record.data || {}
        const seq = record.anchorSeq || record.seq || 0
        // The Chat node carries the resolved Turn; prefer it so labels stay
        // absolute even when the loaded window starts mid-Session.
        const located = record.location
          && (record.location.kind === 'turn' || record.location.kind === 'step')
          && record.location.turn
          && typeof record.location.turn.turn === 'number'
          ? record.location.turn.turn
          : null

        if (kind === 'user' || kind === 'steering') {
          const blocks = Array.isArray(data.content) ? data.content : []
          const text = textOfBlocks(blocks)
          if (located !== null) segment = located
          else if (kind === 'user') segment += 1
          const images = countBlocks(blocks, 'image')
          const files = fileNamesOf(blocks)
          const attachments = [
            images ? `${images} × image` : '',
            files.length ? files.join('\n') : '',
          ].filter(Boolean).join('\n')
          const node = addNode({
            id: `${kind === 'user' ? 'user' : 'steer'}:${seq}`,
            kind: kind === 'user' ? 'input' : 'steer',
            segment,
            title: kind === 'user' ? t('node.input') : t('node.steering'),
            goal: kind === 'user' ? t('goal.input') : t('goal.steering'),
            question: text || (kind === 'user' ? t('node.inputEmpty') : t('node.steeringEmpty')),
            attachments,
            time: record.time || data.time,
          })
          noteHistory('user', text)
          const from = tailOf(frontier)
          addEdge(from, node.id, {
            tone: 'muted',
            label: kind === 'user' && from ? t('edge.followUp') : '',
          })
          frontier = [node.id]
          continue
        }

        if (kind === 'assistant-step') {
          if (located !== null) segment = located
          const status = data.status || 'settled'
          const parts = assistantParts(data.blocks)
          if (!parts.reasoning && !parts.text && parts.calls.length === 0) continue
          const answered = parts.calls.length === 0 && parts.text.trim() !== ''
          const thought = parts.reasoning
          const goal = answered
            ? t('goal.answer')
            : problemFromThinking(thought) ||
              openingFromThinking(thought) ||
              (parts.calls.length ? problemFromCalls(parts.calls, t) : '') ||
              t('goal.round')
          const step = data.step === undefined ? '?' : data.step
          const calls = parts.calls.map((call, index) => ({
            callId: call.callId || `call-${seq}-${index}`,
            name: call.name || '?',
            argsRaw: call.argsRaw || '',
            status: 'running',
            isError: false,
            result: '',
          }))
          const input = takeInput()
          const harnessInput = takeHarness()
          const finalNode = data.finalNode
          const requestConfig = finalNode && finalNode.requestConfig ? finalNode.requestConfig : null
          const node = addNode({
            id: `${answered ? 'answer' : 'round'}:${seq}`,
            kind: answered ? 'answer' : 'round',
            segment,
            title: answered ? t('node.answer') : fmt(t('node.round'), { step }),
            goal,
            thought,
            calls,
            answerText: answered ? parts.text : '',
            statusLabel:
              status === 'running'
                ? t('status.thinking')
                : status === 'interrupted'
                  ? t('status.interrupted')
                  : '',
            statusTone: status === 'running' ? 'running' : status === 'interrupted' ? 'error' : '',
            turn: data.turn,
            step: data.step,
            time: data.time,
            usage: data.usage,
            input,
            harness: harnessInput,
            requestConfig,
          })
          noteHistory(
            'assistant',
            [parts.reasoning, parts.text].filter(Boolean).join('\n'),
            typeof data.step === 'number' ? data.step : undefined,
          )
          for (const call of calls) callsById.set(call.callId, call)
          for (const call of calls) if (SUBAGENT_TOOLS.has(call.name)) appendCluster(node, call)
          addEdge(tailOf(frontier), node.id, {})
          frontier = [node.id]
          continue
        }

        if (kind === 'tool-call') {
          if (located !== null) segment = located
          const root = data.root
          if (!root) continue
          const callId = String(root.callId || '')
          if (!callId) continue
          const settled = root.kind === 'tool-result'
          const name =
            (typeof root.name === 'string' && root.name) ||
            (root.call && typeof root.call.name === 'string' && root.call.name) ||
            '?'
          const argsRaw =
            (root.call && typeof root.call.argsRaw === 'string' && root.call.argsRaw) ||
            (typeof root.argsRaw === 'string' ? root.argsRaw : '')
          const result = settled ? textOfBlocks(root.content) : ''
          const failure =
            settled && root.error
              ? [root.error.name, root.error.reason || root.error.code].filter(Boolean).join(': ')
              : ''
          const isError = settled ? !!root.isError : false
          const call = callsById.get(callId)
          if (call) {
            call.status = settled ? (isError ? 'error' : 'ok') : 'running'
            call.isError = isError
            call.result = result || failure
          } else {
            // The assistant message that asked for this call fell outside the
            // loaded window; keep the call visible as its own round.
            const fallback = {
              callId,
              name,
              argsRaw,
              status: settled ? (isError ? 'error' : 'ok') : 'running',
              isError,
              result: result || failure,
            }
            const node = addNode({
              id: `round:${callId}`,
              kind: 'round',
              segment,
              title: name,
              goal: problemForCall(name, argsRaw, t),
              thought: '',
              calls: [fallback],
              statusLabel: settled ? '' : t('status.running'),
              statusTone: settled ? '' : 'running',
              time: root.callTime || root.time,
            })
            callsById.set(callId, fallback)
            for (const item of node.calls) {
              if (SUBAGENT_TOOLS.has(item.name)) appendCluster(node, item)
            }
            addEdge(tailOf(frontier), node.id, {})
            frontier = [node.id]
          }
          if (settled) {
            noteHistory(
              'tool',
              [name, result || failure].filter(Boolean).join('\n'),
              typeof root.step === 'number' ? root.step : undefined,
            )
          }
          const cluster = clusterByCall.get(callId)
          if (cluster) {
            if (settled) {
              cluster.status = isError ? 'error' : 'ok'
              cluster.report = result || failure
            }
            if (!cluster.childId && root.meta && typeof root.meta === 'object'
              && typeof root.meta.childSessionId === 'string') {
              cluster.childId = root.meta.childSessionId
            }
          }
          continue
        }

        if (kind === 'system-prompt') {
          // The Chat node carries the assembled prompt as `{ text }`; an
          // in-history `update` rewrites the prompt that is in force.
          const text = typeof data.text === 'string' ? data.text : ''
          if (data.update === true) {
            replaceHarness('system', t('harness.system'), text)
          } else {
            noteHarness(t('harness.system'), text, 'system')
          }
          continue
        }

        if (kind === 'context') {
          const blocks = Array.isArray(data.content) ? data.content : []
          const text = textOfBlocks(blocks)
          if (text.trim()) {
            const producer = data.producer && typeof data.producer.name === 'string'
              ? data.producer.name
              : ''
            noteHarness(
              producer ? `${t('harness.context')} · ${producer}` : t('harness.context'),
              text,
              'context',
            )
          }
          continue
        }

        if (located !== null) segment = located

        if (kind === 'turn-error') {
          const message = flat(data.message) || String(data.code || '') || t('node.errorFallback')
          const node = addNode({
            id: `error:${seq}`,
            kind: 'error',
            segment,
            title: t('node.error'),
            goal: t('goal.error'),
            errorText: message,
            statusLabel: t('status.failed'),
            statusTone: 'error',
            turn: data.turn,
            step: data.step,
            time: record.time,
          })
          addEdge(tailOf(frontier), node.id, { tone: 'error' })
          frontier = [node.id]
          continue
        }

        if (kind === 'turn-max-tokens') {
          const node = addNode({
            id: `note:${seq}`,
            kind: 'note',
            segment,
            title: t('node.maxTokens'),
            goal: t('goal.error'),
            noteText: t('node.maxTokens'),
            turn: data.turn,
            step: data.step,
            time: record.time,
          })
          addEdge(tailOf(frontier), node.id, { tone: 'muted' })
          frontier = [node.id]
          continue
        }

        if (kind === 'compaction') {
          const summary = flat(data.summary)
          const node = addNode({
            id: `note:${seq}`,
            kind: 'note',
            segment,
            title: t('node.compaction'),
            goal: t('goal.compaction'),
            noteText: summary || t('node.compactionEmpty'),
            time: record.time,
          })
          addEdge(tailOf(frontier), node.id, { tone: 'muted' })
          frontier = [node.id]
          continue
        }
      }

      // Catalog children whose tool call is not in the loaded window (or came
      // from a teammate spawn) still belong in their own collection.
      for (const entry of pool) {
        if (used.has(entry.id)) continue
        const parent = tailOf(frontier)
        if (!parent) break
        used.add(entry.id)
        clusters.push({
          id: `agent:catalog:${entry.id}`,
          parentId: parent,
          callId: '',
          childId: String(entry.id),
          name: entry.name || t('cluster.subagent'),
          mode: entry.mode || '',
          task: typeof entry.label === 'string' ? entry.label : '',
          report: '',
          status: 'unknown',
        })
      }

      let kept = nodes
      if (!showAll && nodes.length > NODE_BUDGET) {
        kept = nodes.slice(nodes.length - NODE_BUDGET)
        const keep = new Set(kept.map(node => node.id))
        for (let index = edges.length - 1; index >= 0; index -= 1) {
          const edge = edges[index]
          if (!keep.has(edge.from) || !keep.has(edge.to)) edges.splice(index, 1)
        }
        const visibleClusters = clusters.filter(cluster => keep.has(cluster.parentId))
        clusters.length = 0
        for (const cluster of visibleClusters) clusters.push(cluster)
      }

      const model = {
        nodes: kept,
        edges,
        clusters,
        segments: segmentSet.size,
        totalNodes,
      }
      finalizeModel(kept, t)
      return model
    }

    function rowsFor(node, t) {
      const goal = { label: t('label.goal'), text: node.goal, clamp: 2 }
      switch (node.kind) {
        case 'input':
        case 'steer':
          return [goal, { label: t('label.question'), text: node.question, clamp: 3 }]
        case 'round':
          // The thinking body gets the most room: it is what the graph is for.
          return [goal, { label: t('label.thought'), text: node.thought, clamp: 3 }]
        case 'answer':
          return [goal, { label: t('label.conclusion'), text: node.answerText, clamp: 3 }]
        case 'error':
          return [goal, { label: t('label.reason'), text: node.errorText, clamp: 3 }]
        default:
          return [goal, { label: t('label.summary'), text: node.noteText, clamp: 3 }]
      }
    }

    /**
     * Tool executions are the round's attributes, mirroring an op's `attr` map:
     * a short name=state pair per call, with the call's intent as its tooltip.
     */
    function attrsFor(node, t) {
      if (!Array.isArray(node.calls) || node.calls.length === 0) return []
      return node.calls.map(call => ({
        callId: call.callId,
        name: call.name,
        state: call.status === 'ok' ? 'ok' : call.status === 'error' ? 'error' : 'running',
        intent: describeTool(call.name, call.argsRaw, t).goal,
      }))
    }

    /** Flatten one JSON argument blob into bounded attribute rows. */
    function argPairs(raw) {
      const args = parseJson(raw)
      if (!args) return []
      const pairs = []
      for (const [key, value] of Object.entries(args)) {
        if (pairs.length >= 8) break
        let shown
        if (typeof value === 'string') shown = value
        else if (value === null || typeof value === 'number' || typeof value === 'boolean') {
          shown = String(value)
        } else {
          try {
            shown = JSON.stringify(value)
          } catch {
            shown = String(value)
          }
        }
        pairs.push([key, clampText(shown, 300)])
      }
      return pairs
    }

    function sectionsFor(node, t) {
      const sections = []
      if (node.kind === 'input' || node.kind === 'steer') {
        sections.push({ key: 'question', label: t('label.question'), text: node.question || '—' })
        if (node.attachments) {
          sections.push({
            key: 'attachments',
            label: t('label.args'),
            text: node.attachments,
            mono: true,
          })
        }
        return sections
      }
      if (node.thought) {
        sections.push({
          key: 'thought',
          label: t('label.thought'),
          text: node.thought,
          markdown: true,
        })
      }
      if (node.kind === 'answer' && node.answerText) {
        sections.push({ key: 'answer', label: t('label.conclusion'), text: node.answerText })
      }
      if (node.kind === 'error') {
        sections.push({ key: 'error', label: t('label.error'), text: node.errorText || '—' })
      }
      if (node.kind === 'note') {
        sections.push({ key: 'note', label: t('label.summary'), text: node.noteText || '—' })
      }
      // The decision comes before the evidence: read the round as
      // goal -> thinking -> direction -> the attributes it executed with.
      if (node.direction) {
        sections.push({ key: 'direction', label: t('label.direction'), text: node.direction })
      }
      for (const call of node.calls || []) {
        const intent = describeTool(call.name, call.argsRaw, t).goal
        const rows = [
          { k: 'intent', v: intent },
          { k: 'tool', v: call.name, mono: true },
        ]
        for (const [key, value] of argPairs(call.argsRaw)) {
          rows.push({ k: key, v: value, mono: true })
        }
        rows.push({ k: 'state', v: call.isError ? 'error' : call.status, mono: true })
        sections.push({
          key: `call:${call.callId}`,
          label: `${t('label.attr')} · ${call.name}`,
          rows,
          text: call.result ? limitText(call.result, LONG_LIMIT) : '',
          textLabel: call.isError ? t('label.error') : t('label.result'),
        })
      }
      return sections
    }

    function metaFor(node, t) {
      const meta = []
      if (node.turn !== undefined) meta.push(fmt(t('meta.turn'), { turn: node.turn }))
      if (node.step !== undefined) meta.push(fmt(t('meta.step'), { step: node.step }))
      const usage = usageText(node.usage, t)
      if (usage) meta.push(usage)
      const clock = clockOf(node.time)
      if (clock) meta.push(clock)
      return meta
    }

    /** Attach derived presentation and the direction this round chose. */
    function finalizeModel(nodes, t) {
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index]
        if (node.kind === 'round') {
          let next
          for (let cursor = index + 1; cursor < nodes.length; cursor += 1) {
            if (nodes[cursor].kind === 'note') continue
            next = nodes[cursor]
            break
          }
          if (!next) node.direction = t('direction.wait')
          else if (next.kind === 'answer') node.direction = t('direction.finish')
          else if (next.kind === 'error') node.direction = t('direction.error')
          else if (next.kind === 'input' || next.kind === 'steer') node.direction = t('direction.finish')
          else node.direction = clampText(next.goal, 46)
        }
        node.rows = rowsFor(node, t)
        node.attrs = attrsFor(node, t)
        node.sections = sectionsFor(node, t)
        node.meta = metaFor(node, t)
      }
    }

    /* ------------------------------------------------------------------ */
    /* layout: serpentine rounds + subagent pockets                      */
    /* ------------------------------------------------------------------ */

    /**
     * Serpentine layout: the round chain wraps into as many rows as the visible
     * board affords, alternating direction like a snake, so a long Session fills
     * the panel instead of running off one endless row. A row grows by a pocket
     * under it when one of its rounds delegated to a subagent.
     */
    function layoutModel(model, columns) {
      const nodes = model.nodes
      const empty = {
        width: 0,
        height: 0,
        positions: new Map(),
        edges: [],
        bands: [],
        clusters: [],
        clusterEdges: [],
      }
      if (nodes.length === 0) return empty

      const perRow = Math.max(2, Math.min(12, Math.round(columns) || 6))
      const rowWidth = perRow * NODE_W + (perRow - 1) * COL_GAP
      const stepX = NODE_W + COL_GAP
      const rowCount = Math.ceil(nodes.length / perRow)

      const indexOf = new Map(nodes.map((node, index) => [node.id, index]))
      const rowNodes = []
      for (let row = 0; row < rowCount; row += 1) {
        rowNodes.push(nodes.slice(row * perRow, (row + 1) * perRow))
      }

      const clustersByRow = new Map()
      for (const cluster of model.clusters) {
        const index = indexOf.get(cluster.parentId)
        if (index === undefined) continue
        const row = Math.floor(index / perRow)
        const list = clustersByRow.get(row) || []
        list.push(cluster)
        clustersByRow.set(row, list)
      }

      const rowTops = []
      let cursor = 0
      for (let row = 0; row < rowCount; row += 1) {
        rowTops.push(cursor)
        const pockets = (clustersByRow.get(row) || []).length
        cursor += NODE_H + ROW_GAP
        if (pockets > 0) {
          cursor += LANE_GAP + pockets * CLUSTER_H + (pockets - 1) * CLUSTER_GAP
        }
      }
      const height = Math.max(0, cursor - ROW_GAP)

      const positions = new Map()
      rowNodes.forEach((list, row) => {
        const y = rowTops[row]
        list.forEach((node, seat) => {
          // Odd rows run right-to-left so the chain continues off the same edge.
          const x = row % 2 === 0 ? seat * stepX : rowWidth - NODE_W - seat * stepX
          positions.set(node.id, { x, y, w: NODE_W, h: NODE_H, row, seat })
        })
      })

      // One background per turn fragment of each row, so turns stay legible
      // even when a single turn wraps across rows.
      const bands = []
      rowNodes.forEach((list, row) => {
        const ordered = row % 2 === 0 ? list : list.slice().reverse()
        let runStart = 0
        for (let index = 1; index <= ordered.length; index += 1) {
          const current = ordered[index]
          const previous = ordered[index - 1]
          if (current && current.segment === previous.segment) continue
          const run = ordered.slice(runStart, index)
          const first = positions.get(run[0].id)
          const last = positions.get(run[run.length - 1].id)
          if (first && last) {
            bands.push({
              key: `${row}-${runStart}`,
              segment: previous.segment,
              x: first.x - 16,
              width: last.x + NODE_W - first.x + 32,
              y: rowTops[row] - 24,
              height: NODE_H + 44,
            })
          }
          runStart = index
        }
      })

      const nodeById = new Map(nodes.map(node => [node.id, node]))
      const drawn = []
      for (const edge of model.edges) {
        const from = positions.get(edge.from)
        const to = positions.get(edge.to)
        if (!from || !to) continue
        const target = nodeById.get(edge.to)
        const live = !!target && target.statusTone === 'running'
        let x1, y1, x2, y2, d, labelX, labelY
        if (from.row === to.row) {
          // Same row: one straight horizontal wire, exactly like a data edge.
          const forward = to.x > from.x
          const y = from.y + from.h / 2
          x1 = forward ? from.x + from.w : from.x
          x2 = forward ? to.x : to.x + to.w
          y1 = y
          y2 = y
          d = `M ${x1} ${y1} L ${x2} ${y2}`
          labelX = (x1 + x2) / 2
          labelY = y1
        } else {
          // Wrap: leave the outer edge, drop down, come back into the next row.
          const right = from.row % 2 === 0
          y1 = from.y + from.h / 2
          y2 = to.y + to.h / 2
          x1 = right ? from.x + from.w : from.x
          x2 = right ? to.x + to.w : to.x
          const bulge = right ? 54 : -54
          d = `M ${x1} ${y1} C ${x1 + bulge} ${y1}, ${x2 + bulge} ${y2}, ${x2} ${y2}`
          labelX = x1 + bulge * 0.72
          labelY = (y1 + y2) / 2
        }
        drawn.push({
          from: edge.from,
          to: edge.to,
          label: edge.label || '',
          tone: edge.tone || '',
          live,
          vertical: from.row !== to.row,
          x1,
          y1,
          x2,
          y2,
          labelX,
          labelY,
          d,
        })
      }

      const clusterLayout = []
      rowNodes.forEach((list, row) => {
        const pockets = clustersByRow.get(row) || []
        if (pockets.length === 0) return
        const top = rowTops[row] + NODE_H + LANE_GAP
        pockets.forEach((cluster, slot) => {
          const parent = positions.get(cluster.parentId)
          const preferred = pockets.length === 1 && parent
            ? parent.x - 6
            : Math.round((rowWidth - CLUSTER_W) / 2)
          const x = Math.max(0, Math.min(preferred, Math.max(0, rowWidth - CLUSTER_W)))
          clusterLayout.push({
            cluster,
            x,
            y: top + slot * (CLUSTER_H + CLUSTER_GAP),
            w: CLUSTER_W,
            h: CLUSTER_H,
          })
        })
      })

      const clusterEdges = []
      for (const entry of clusterLayout) {
        const parent = positions.get(entry.cluster.parentId)
        if (!parent) continue
        const x1 = parent.x + parent.w / 2
        const y1 = parent.y + parent.h
        const x2 = Math.max(entry.x + 32, Math.min(entry.x + entry.w - 32, x1))
        const y2 = entry.y
        clusterEdges.push({
          from: entry.cluster.parentId,
          to: entry.cluster.id,
          x1,
          y1,
          x2,
          y2,
          d: `M ${x1} ${y1} C ${x1} ${y1 + 26}, ${x2} ${y2 - 26}, ${x2} ${y2}`,
        })
      }

      let width = 0
      for (const position of positions.values()) width = Math.max(width, position.x + position.w)
      for (const entry of clusterLayout) width = Math.max(width, entry.x + entry.w)
      if (width === 0) width = rowWidth

      return {
        width,
        height,
        positions,
        edges: drawn,
        bands,
        clusters: clusterLayout,
        clusterEdges,
      }
    }

    /**
     * Column count for the wrap. Filling the board width is the default; only
     * when that would stack a long Session into a strip taller than the board —
     * which the fit would then shrink into a dense clump — does the grid
     * rebalance toward the board's aspect ratio (wider rows, fewer of them).
     */
    function chooseColumns(count, board) {
      const fallback = Math.max(2, Math.min(12, count || 6))
      if (!board || board.w < 160 || board.h < 160) return fallback
      const stepX = NODE_W + COL_GAP
      const rowStep = NODE_H + ROW_GAP
      const availW = board.w - BOARD_MARGIN * 2
      const availH = board.h - BOARD_MARGIN * 2
      // A row may outgrow the board only down to the readable floor, because the
      // view never pans sideways.
      const byFloor = Math.max(
        2,
        Math.min(12, Math.floor((board.w / FIT_MIN_ZOOM - COL_GAP) / stepX)),
      )
      if (!count) {
        return Math.max(2, Math.min(byFloor, Math.floor((availW + COL_GAP) / stepX)))
      }
      // One row wins whenever it fits, or needs at most ~10% shrink to fit.
      const oneRow = Math.max(2, Math.min(byFloor, count))
      const oneRowWidth = oneRow * NODE_W + (oneRow - 1) * COL_GAP
      if (oneRowWidth <= availW / 0.9) return oneRow
      // Otherwise keep the grid that shows the most graph on the board.
      const area = columns => {
        const wide = Math.max(1, Math.min(columns, count))
        const rowWidth = wide * NODE_W + (wide - 1) * COL_GAP
        const rows = Math.ceil(count / columns)
        const k = Math.min(1, availW / rowWidth, availH / (rows * rowStep))
        return rowWidth * k * rows * rowStep * k
      }
      let best = 2
      let bestArea = 0
      for (let columns = 2; columns <= byFloor; columns += 1) {
        const value = area(columns)
        if (value > bestArea + 1) {
          bestArea = value
          best = columns
        }
      }
      return best
    }

    /**
     * Keep the graph inside the board: content smaller than the viewport is
     * centred, larger content can be panned but never scrolled past its edge.
     */
    function clampView(next, layout, viewport) {
      if (!viewport || layout.width <= 0 || layout.height <= 0) return next
      const width = viewport.w
      const height = viewport.h
      const contentW = layout.width * next.k
      const contentH = layout.height * next.k
      // The board only scrolls vertically: the wrapped rows always fit the width,
      // so the block stays centred and horizontal dragging is ignored.
      const x = (width - contentW) / 2
      const y = contentH <= height - VIEW_PAD * 2
        ? (height - contentH) / 2
        : Math.min(VIEW_PAD, Math.max(height - contentH - VIEW_PAD, next.y))
      return { k: next.k, x, y }
    }

    /**
     * Default adaptive zoom: the block fills about 70% of the board, so there is
     * always a margin; a small block is not blown up past roughly 1:1.
     */
    function fitZoom(layout, availW, availH) {
      if (!layout || layout.width <= 0 || layout.height <= 0) return 1
      const fill = Math.min(availW / layout.width, availH / layout.height)
      // Cards are never blown up past 1:1; when the block must shrink it keeps a
      // 30% margin, but never below the readable floor — an overflowing block is
      // pannable, a shrunken one is just an unreadable speck.
      const scaled = fill >= 1 ? 1 : fill * FIT_FILL
      return Math.max(FIT_MIN_ZOOM, Math.min(MAX_ZOOM, scaled))
    }

    /**
     * Conversation turns in order, each with the question that opened it, so a
     * picker can label a turn by its prompt instead of a bare number.
     */
    function turnIndex(nodes) {
      const questions = new Map()
      for (const node of nodes) {
        const current = questions.get(node.segment)
        if (current === undefined) {
          questions.set(node.segment, node.kind === 'input' ? flat(node.question || '') : '')
        } else if (!current && node.kind === 'input') {
          questions.set(node.segment, flat(node.question || ''))
        }
      }
      return [...questions.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([segment, question]) => ({ segment, question }))
    }

    /**
     * Restrict the model to one conversation turn, so the board only carries the
     * rounds of that turn. `null` keeps the whole Session.
     */
    function scopeModel(model, turn) {
      if (turn === null || turn === undefined) return model
      const nodes = model.nodes.filter(node => node.segment === turn)
      if (nodes.length === 0 || nodes.length === model.nodes.length) return model
      const keep = new Set(nodes.map(node => node.id))
      return {
        nodes,
        edges: model.edges.filter(edge => keep.has(edge.from) && keep.has(edge.to)),
        clusters: model.clusters.filter(cluster => keep.has(cluster.parentId)),
        segments: model.segments,
        totalNodes: model.totalNodes,
      }
    }

    /* ------------------------------------------------------------------ */
    /* markdown: a small, safe renderer for the reasoning text            */
    /* ------------------------------------------------------------------ */

    const INLINE_MD = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\([^)\s]+\))/g

    /** Inline Markdown (code, bold, italic, links) as React nodes. */
    function inlineMarkdown(text, keyBase) {
      const out = []
      let last = 0
      let index = 0
      for (const match of text.matchAll(INLINE_MD)) {
        if (match.index > last) out.push(text.slice(last, match.index))
        const token = match[0]
        const key = `${keyBase}-i${index}`
        index += 1
        if (token.startsWith('`')) {
          out.push(h('code', { key, className: 'tg-md__code' }, token.slice(1, -1)))
        } else if (token.startsWith('**')) {
          out.push(h('strong', { key, className: 'tg-md__strong' }, token.slice(2, -2)))
        } else if (token.startsWith('*')) {
          out.push(h('em', { key, className: 'tg-md__em' }, token.slice(1, -1)))
        } else {
          const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)
          out.push(
            h(
              'a',
              {
                key,
                className: 'tg-md__a',
                href: link[2],
                target: '_blank',
                rel: 'noreferrer noopener',
              },
              link[1],
            ),
          )
        }
        last = match.index + token.length
      }
      if (last < text.length) out.push(text.slice(last))
      return out
    }

    /**
     * Render reasoning as Markdown blocks without HTML: headings, lists, quotes,
     * fenced code and inline emphasis. Unknown syntax stays literal text.
     */
    function renderMarkdown(text) {
      const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
      const blocks = []
      let paragraph = []
      let list = null
      let index = 0
      const flushParagraph = () => {
        if (paragraph.length === 0) return
        const key = `p${index}`
        index += 1
        blocks.push(h('p', { key, className: 'tg-md__p' }, inlineMarkdown(paragraph.join(' '), key)))
        paragraph = []
      }
      const flushList = () => {
        if (list === null) return
        const key = `l${index}`
        index += 1
        blocks.push(
          h(
            list.ordered ? 'ol' : 'ul',
            { key, className: 'tg-md__list' },
            list.items.map((item, position) =>
              h('li', { key: position, className: 'tg-md__li' }, inlineMarkdown(item, `${key}-${position}`)),
            ),
          ),
        )
        list = null
      }
      const flushAll = () => {
        flushParagraph()
        flushList()
      }

      for (let cursor = 0; cursor < lines.length; cursor += 1) {
        const line = lines[cursor]
        const trimmed = line.trim()
        if (trimmed === '') {
          flushAll()
          continue
        }
        const fence = /^```(\w*)\s*$/.exec(trimmed)
        if (fence) {
          flushAll()
          const body = []
          cursor += 1
          while (cursor < lines.length && !/^```\s*$/.test(lines[cursor].trim())) {
            body.push(lines[cursor])
            cursor += 1
          }
          const key = `c${index}`
          index += 1
          blocks.push(
            h('pre', { key, className: 'tg-md__pre' }, h('code', null, body.join('\n'))),
          )
          continue
        }
        const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
        if (heading) {
          flushAll()
          const key = `h${index}`
          index += 1
          const level = Math.min(4, heading[1].length)
          blocks.push(
            h(
              `h${level + 2}`,
              { key, className: 'tg-md__h', 'data-level': level },
              inlineMarkdown(heading[2], key),
            ),
          )
          continue
        }
        if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
          flushAll()
          blocks.push(h('hr', { key: `r${index}`, className: 'tg-md__hr' }))
          index += 1
          continue
        }
        if (trimmed.startsWith('>')) {
          flushAll()
          const quoted = []
          while (cursor < lines.length && lines[cursor].trim().startsWith('>')) {
            quoted.push(lines[cursor].trim().replace(/^>\s?/, ''))
            cursor += 1
          }
          cursor -= 1
          const key = `q${index}`
          index += 1
          blocks.push(
            h('blockquote', { key, className: 'tg-md__quote' }, inlineMarkdown(quoted.join(' '), key)),
          )
          continue
        }
        const item = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line)
        if (item) {
          flushParagraph()
          const ordered = item[2] !== undefined
          if (list === null || list.ordered !== ordered) {
            flushList()
            list = { ordered, items: [] }
          }
          list.items.push(item[3])
          continue
        }
        if (list !== null) {
          // A continuation line of the previous list item.
          list.items[list.items.length - 1] += ` ${trimmed}`
          continue
        }
        paragraph.push(trimmed)
      }
      flushAll()
      return blocks
    }

    /* ------------------------------------------------------------------ */
    /* component                                                          */
    /* ------------------------------------------------------------------ */

    let markerSeq = 0

    const useNoLocaleVersion = () => 0

    const useEmptyChat = selector => selector(EMPTY_SNAPSHOT)

    const useEmptyCatalog = selector => selector(EMPTY_CATALOG)

    function readComposerClearance(stage) {
      if (!stage || typeof getComputedStyle !== 'function') return 0
      let raw = ''
      try {
        raw = getComputedStyle(stage).getPropertyValue('--dsh-composer-height')
      } catch {
        return 0
      }
      const value = parseFloat(raw)
      if (!Number.isFinite(value) || value <= 0) return 0
      return Math.min(value + 16, 260)
    }

    /** Live usable viewport of the board (the composer overlays its bottom). */
    function viewportOf(stage) {
      if (!stage) return null
      return {
        w: stage.clientWidth,
        h: Math.max(120, stage.clientHeight - readComposerClearance(stage)),
      }
    }

    function modeLabelOf(mode, t) {
      if (!mode) return ''
      const key = `cluster.mode.${mode}`
      const label = t(key)
      return label === key ? mode : label
    }

    function GraphGlyph() {
      return h(
        'svg',
        {
          className: 'tg-glyph',
          viewBox: '0 0 16 16',
          'aria-hidden': 'true',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: '1.2',
          strokeLinecap: 'round',
        },
        h('path', { d: 'M4.4 10.6 C 5.8 9.2, 6.4 7.8, 7.2 6.2', opacity: '0.65' }),
        h('path', { d: 'M10.6 5.4 C 12 7, 12 8.6, 11.9 10', opacity: '0.65' }),
        h('rect', { x: '6.6', y: '1.8', width: '5', height: '4.2', rx: '1.2' }),
        h('circle', { cx: '3.4', cy: '11.8', r: '1.9' }),
        h('circle', { cx: '12.2', cy: '11.4', r: '1.65' }),
      )
    }

    function GraphView(props) {
      const t = props.t
      const useChat = typeof props.useChat === 'function' ? props.useChat : useEmptyChat
      const useLocaleVersion =
        typeof props.useLocaleVersion === 'function' ? props.useLocaleVersion : useNoLocaleVersion
      const useSession = typeof props.useSession === 'function' ? props.useSession : undefined
      const useSubagentCatalog =
        typeof props.useSubagentCatalog === 'function' ? props.useSubagentCatalog : useEmptyCatalog

      const localeVersion = useLocaleVersion(value => value)
      const live = useChat(value => value)
      const catalog = useSubagentCatalog(value => value)
      const hasMore = useSession ? useSession(value => value.hasMore === true) : false

      // The Chat target republishes on every streamed chunk; layout work is
      // coalesced into a fixed tick so a long graph does not re-derive dozens
      // of times a second while tokens arrive.
      const [snapshot, setSnapshot] = useState(live)
      const liveRef = useRef(live)
      const appliedRef = useRef(live)
      useEffect(() => {
        liveRef.current = live
      }, [live])
      useEffect(() => {
        const timer = setInterval(() => {
          if (liveRef.current === appliedRef.current) return
          appliedRef.current = liveRef.current
          setSnapshot(liveRef.current)
        }, 180)
        return () => clearInterval(timer)
      }, [])

      const [showAll, setShowAll] = useState(false)
      const [turn, setTurn] = useState(null)
      const [viewMode, setViewMode] = useState('outline')
      const [collapsed, setCollapsed] = useState(() => new Set())
      const [panelWidth, setPanelWidth] = useState(340)
      const [floating, setFloating] = useState(false)
      const [floatRect, setFloatRect] = useState({ x: 120, y: 100, w: 420, h: 520 })
      const resizeRef = useRef(null)
      const floatDragRef = useRef(null)
      const [board, setBoard] = useState({ w: 0, h: 0 })
      const [loadingOlder, setLoadingOlder] = useState(false)
      const [selectedId, setSelectedId] = useState(null)
      const [selectedBlock, setSelectedBlock] = useState(null)
      const [view, setView] = useState({ x: 24, y: 24, k: 1 })
      const [dragging, setDragging] = useState(false)

      const stageRef = useRef(null)
      const panelBodyRef = useRef(null)
      const dragRef = useRef(null)
      const followRef = useRef(true)
      const tRef = useRef(t)
      tRef.current = t
      const catalogRef = useRef(catalog)
      catalogRef.current = catalog
      const markerId = useRef(`tg-arrow-${(markerSeq += 1)}`)

      const catalogKey = (Array.isArray(catalog) ? catalog : [])
        .map(entry => `${entry.id}|${entry.name || ''}|${entry.label || ''}|${entry.mode || ''}`)
        .join(',')

      // `t` identity is not a meaningful dependency; localeVersion is.
      const model = useMemo(
        () => buildModel(snapshot, tRef.current, showAll, catalogRef.current),
        [snapshot, showAll, localeVersion, catalogKey],
      )
      const turns = useMemo(() => turnIndex(model.nodes), [model])
      // Default to the first turn: one round at a time keeps the board readable.
      const allTurns = viewMode === 'context' && turn === 'all'
      const activeTurn = allTurns
        ? null
        : turn !== null && turns.some(entry => entry.segment === turn)
          ? turn
          : turns.length
            ? turns[0].segment
            : null
      const scoped = useMemo(() => scopeModel(model, activeTurn), [model, activeTurn])
      const perRow = useMemo(
        () => chooseColumns(scoped.nodes.length, board),
        [scoped.nodes.length, board],
      )
      const layout = useMemo(() => layoutModel(scoped, perRow), [scoped, perRow])
      const selected = selectedId ? scoped.nodes.find(node => node.id === selectedId) : undefined
      const selectedClusters = selected
        ? scoped.clusters.filter(cluster => cluster.parentId === selected.id)
        : []

      useEffect(() => {
        if (panelBodyRef.current) panelBodyRef.current.scrollTop = 0
      }, [selectedId])

      const clampPanel = useCallback(width => {
        const stage = stageRef.current
        const max = stage ? Math.max(300, stage.clientWidth - 120) : 720
        return Math.max(280, Math.min(max, width))
      }, [])

      const startPanelDrag = event => {
        if (event.button !== 0) return
        if (event.target && event.target.closest && event.target.closest('button')) return
        event.preventDefault()
        event.stopPropagation()
        floatDragRef.current = {
          mode: 'move',
          px: event.clientX,
          py: event.clientY,
          rect: { ...floatRect },
        }
        if (event.currentTarget.setPointerCapture) {
          try {
            event.currentTarget.setPointerCapture(event.pointerId)
          } catch {
            /* capture is best effort */
          }
        }
      }

      const startGripDrag = event => {
        if (event.button !== 0) return
        event.preventDefault()
        event.stopPropagation()
        floatDragRef.current = {
          mode: 'size',
          px: event.clientX,
          py: event.clientY,
          rect: { ...floatRect },
        }
        if (event.currentTarget.setPointerCapture) {
          try {
            event.currentTarget.setPointerCapture(event.pointerId)
          } catch {
            /* capture is best effort */
          }
        }
      }

      const dragPanel = event => {
        const drag = floatDragRef.current
        if (!drag) return
        const dx = event.clientX - drag.px
        const dy = event.clientY - drag.py
        if (drag.mode === 'move') {
          setFloatRect({
            ...drag.rect,
            x: Math.max(80 - drag.rect.w, Math.min(window.innerWidth - 80, drag.rect.x + dx)),
            y: Math.max(0, Math.min(window.innerHeight - 40, drag.rect.y + dy)),
          })
        } else {
          setFloatRect({
            ...drag.rect,
            w: Math.max(320, Math.min(window.innerWidth - 8, drag.rect.w + dx)),
            h: Math.max(220, Math.min(window.innerHeight - 8, drag.rect.h + dy)),
          })
        }
      }

      const endPanelDrag = event => {
        floatDragRef.current = null
        if (event && event.currentTarget && event.currentTarget.releasePointerCapture) {
          try {
            event.currentTarget.releasePointerCapture(event.pointerId)
          } catch {
            /* capture may already be gone */
          }
        }
      }

      const toggleFloat = () => {
        if (!floating) {
          const width = Math.max(360, Math.min(560, Math.round(window.innerWidth * 0.34)))
          const height = Math.max(360, Math.min(720, Math.round(window.innerHeight * 0.72)))
          setFloatRect({
            x: Math.max(16, window.innerWidth - width - 48),
            y: 84,
            w: width,
            h: height,
          })
        }
        setFloating(value => !value)
      }

      const toggleMaximize = () => {
        const width = Math.max(360, window.innerWidth - 24)
        const height = Math.max(280, window.innerHeight - 88)
        setFloatRect(previous =>
          previous.w >= width - 8
            ? {
                x: Math.max(16, window.innerWidth - 520),
                y: 96,
                w: Math.min(520, width),
                h: Math.min(640, height),
              }
            : { x: 12, y: 72, w: width, h: height },
        )
      }

      const fit = useCallback(() => {
        const stage = stageRef.current
        if (!stage || layout.width <= 0 || layout.height <= 0) return
        const rect = stage.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) return
        const clearance = readComposerClearance(stage)
        const availW = Math.max(120, rect.width - BOARD_MARGIN * 2)
        const availH = Math.max(120, rect.height - clearance - BOARD_MARGIN * 2)
        const k = fitZoom(layout, availW, availH)
        setView(
          clampView(
            {
              k,
              x: (rect.width - layout.width * k) / 2,
              y: (rect.height - clearance - layout.height * k) / 2,
            },
            layout,
            { w: rect.width, h: Math.max(120, rect.height - clearance) },
          ),
        )
      }, [layout])

      useEffect(() => {
        if (followRef.current) fit()
      }, [fit])

      useEffect(() => {
        const stage = stageRef.current
        if (!stage || typeof ResizeObserver === 'undefined') return undefined
        const publish = () => {
          const element = stageRef.current
          if (!element) return
          const next = {
            w: element.clientWidth,
            h: Math.max(0, element.clientHeight - readComposerClearance(element)),
          }
          setBoard(previous => (previous.w === next.w && previous.h === next.h ? previous : next))
        }
        const observer = new ResizeObserver(() => {
          publish()
          if (followRef.current && viewMode === 'graph') fit()
        })
        observer.observe(stage)
        publish()
        return () => observer.disconnect()
      }, [fit, viewMode])


      useEffect(() => {
        if (viewMode !== 'graph') return undefined
        const stage = stageRef.current
        if (!stage) return undefined
        const onWheel = event => {
          const zooming = event.ctrlKey || event.metaKey
          event.preventDefault()
          if (zooming) {
            const rect = stage.getBoundingClientRect()
            const px = event.clientX - rect.left
            const py = event.clientY - rect.top
            followRef.current = false
            setView(previous => {
              const factor = Math.exp(-event.deltaY * 0.0022)
              const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, previous.k * factor))
              const ratio = k / previous.k
              return clampView(
                {
                  k,
                  x: px - (px - previous.x) * ratio,
                  y: py - (py - previous.y) * ratio,
                },
                layout,
                viewportOf(stage),
              )
            })
            return
          }
          followRef.current = false
          setView(previous =>
            clampView(
              { ...previous, y: previous.y - event.deltaY },
              layout,
              viewportOf(stage),
            ),
          )
        }
        stage.addEventListener('wheel', onWheel, { passive: false })
        return () => stage.removeEventListener('wheel', onWheel)
      }, [layout, viewMode])

      const zoomBy = useCallback(factor => {
        const stage = stageRef.current
        followRef.current = false
        setView(previous => {
          const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, previous.k * factor))
          const ratio = k / previous.k
          const cx = stage ? stage.clientWidth / 2 : 0
          const cy = stage ? stage.clientHeight / 2 : 0
          return clampView(
            { k, x: cx - (cx - previous.x) * ratio, y: cy - (cy - previous.y) * ratio },
            layout,
            viewportOf(stage),
          )
        })
      }, [layout])

      const onPointerDown = event => {
        if (event.button !== 0) return
        if (event.target && event.target.closest && event.target.closest('.tg-node')) return
        const stage = event.currentTarget
        dragRef.current = { px: event.clientX, py: event.clientY, x: view.x, y: view.y }
        followRef.current = false
        setDragging(true)
        if (stage && stage.setPointerCapture) {
          try {
            stage.setPointerCapture(event.pointerId)
          } catch {
            /* capture is best effort */
          }
        }
      }

      const onPointerMove = event => {
        const drag = dragRef.current
        if (!drag) return
        const dx = event.clientX - drag.px
        const dy = event.clientY - drag.py
        setView(previous =>
          clampView(
            { ...previous, x: drag.x + dx, y: drag.y + dy },
            layout,
            viewportOf(stageRef.current),
          ),
        )
      }

      const endDrag = event => {
        const drag = dragRef.current
        if (!drag) return
        dragRef.current = null
        setDragging(false)
        if (event && Math.abs(event.clientX - drag.px) < 4 && Math.abs(event.clientY - drag.py) < 4) {
          setSelectedId(null)
        }
        const stage = event && event.currentTarget
        if (stage && stage.releasePointerCapture && event.pointerId !== undefined) {
          try {
            stage.releasePointerCapture(event.pointerId)
          } catch {
            /* capture may already be gone */
          }
        }
      }

      const onKeyDown = event => {
        if (event.key === 'Escape') {
          if (selectedId) setSelectedId(null)
          return
        }
        const step = 64
        if (event.key === 'ArrowLeft') { event.preventDefault(); setView(v => ({ ...v, x: v.x + step })) }
        else if (event.key === 'ArrowRight') { event.preventDefault(); setView(v => ({ ...v, x: v.x - step })) }
        else if (event.key === 'ArrowUp') { event.preventDefault(); setView(v => ({ ...v, y: v.y + step })) }
        else if (event.key === 'ArrowDown') { event.preventDefault(); setView(v => ({ ...v, y: v.y - step })) }
        else if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomBy(1.2) }
        else if (event.key === '-' || event.key === '_') { event.preventDefault(); zoomBy(1 / 1.2) }
        else if (event.key === '0') { event.preventDefault(); fit() }
        else return
        followRef.current = false
      }

      const loadOlder = async () => {
        if (loadingOlder || typeof props.loadOlder !== 'function') return
        setLoadingOlder(true)
        try {
          followRef.current = true
          await props.loadOlder()
        } catch {
          /* the Host reports its own failure; keep the current window */
        } finally {
          setLoadingOlder(false)
        }
      }

      const openSubagent = cluster => {
        if (typeof props.openSubagent !== 'function' || !cluster.childId) return
        try {
          props.openSubagent(cluster.childId)
        } catch {
          /* navigation is best effort */
        }
      }

      const agentCount = model.clusters.length

      const toolbar = h(
        'div',
        { className: 'tg-bar' },
        h('span', { className: 'tg-bar__title' }, h(GraphGlyph), t('view.label')),
        h(
          'span',
          { className: 'tg-bar__count' },
          fmt(t('bar.count'), { nodes: scoped.nodes.length, turns: model.segments }),
        ),
        agentCount > 0
          ? h('span', { className: 'tg-bar__count' }, fmt(t('bar.agents'), { agents: agentCount }))
          : null,
        viewMode !== 'concepts' && (turns.length > 1 || viewMode === 'context')
          ? h(
              'label',
              { className: 'tg-turn' },
              h('span', { className: 'tg-turn__label' }, t('label.turn')),
              h(
                'select',
                {
                  className: 'tg-turn__select',
                  value: allTurns ? 'all' : activeTurn === null ? '' : String(activeTurn),
                  'aria-label': t('label.turn'),
                  onChange: event => {
                    if (event.target.value === 'all') {
                      setTurn('all')
                    } else {
                      const next = Number(event.target.value)
                      setTurn(Number.isFinite(next) ? next : null)
                    }
                    setSelectedId(null)
                    setSelectedBlock(null)
                    followRef.current = true
                  },
                },
                viewMode === 'context'
                  ? h('option', { value: 'all' }, t('ctx.all'))
                  : null,
                turns.map(entry =>
                  h(
                    'option',
                    { key: entry.segment, value: String(entry.segment) },
                    entry.question
                      ? fmt(t('bar.turnOption'), {
                          turn: entry.segment,
                          question: clampText(entry.question, 10),
                        })
                      : fmt(t('band.turn'), { turn: entry.segment }),
                  ),
                ),
              ),
            )
          : null,
        h(
          'span',
          { className: 'tg-modes', role: 'group', 'aria-label': t('view.label') },
          [
            { mode: 'graph', label: t('view.graph') },
            { mode: 'outline', label: t('view.outline') },
            { mode: 'context', label: t('view.context') },
            { mode: 'concepts', label: t('view.concepts') },
          ].map(entry =>
            h(
              'button',
              {
                key: entry.mode,
                type: 'button',
                className: `tg-mode${viewMode === entry.mode ? ' tg-mode--active' : ''}`,
                'aria-pressed': viewMode === entry.mode,
                onClick: () => setViewMode(entry.mode),
              },
              entry.label,
            ),
          ),
        ),
        h('span', { className: 'tg-spacer' }),
        model.totalNodes > NODE_BUDGET
          ? h(
              'button',
              {
                type: 'button',
                className: `tg-btn${showAll ? ' tg-btn--active' : ''}`,
                'aria-pressed': showAll,
                title: showAll ? fmt(t('bar.focusTail'), { limit: NODE_BUDGET }) : t('bar.showAll'),
                onClick: () => setShowAll(value => !value),
              },
              showAll
                ? fmt(t('bar.focusTail'), { limit: NODE_BUDGET })
                : fmt(t('bar.truncated'), { shown: model.nodes.length, total: model.totalNodes }),
            )
          : null,
        hasMore && typeof props.loadOlder === 'function'
          ? h(
              'button',
              { type: 'button', className: 'tg-btn', disabled: loadingOlder, onClick: loadOlder },
              loadingOlder ? t('bar.loadingOlder') : t('bar.loadOlder'),
            )
          : null,
        viewMode !== 'graph'
          ? null
          : h(
          'button',
          {
            type: 'button',
            className: 'tg-icon-btn',
            title: t('bar.zoomOut'),
            'aria-label': t('bar.zoomOut'),
            onClick: () => zoomBy(1 / 1.2),
          },
          '−',
        ),
        viewMode !== 'graph'
          ? null
          : h('span', { className: 'tg-zoom', title: t('hint.pan') }, `${Math.round(view.k * 100)}%`),
        viewMode !== 'graph'
          ? null
          : h(
          'button',
          {
            type: 'button',
            className: 'tg-icon-btn',
            title: t('bar.zoomIn'),
            'aria-label': t('bar.zoomIn'),
            onClick: () => zoomBy(1.2),
          },
          '+',
        ),
        viewMode !== 'graph'
          ? null
          : h(
              'button',
              {
                type: 'button',
                className: 'tg-btn',
                onClick: () => {
                  followRef.current = true
                  fit()
                },
              },
              t('bar.fit'),
            ),
      )

      const arrow = tone => `url(#${markerId.current}-${tone || 'default'})`
      const svg = h(
        'svg',
        {
          className: 'tg-svg',
          width: Math.max(layout.width, 1),
          height: Math.max(layout.height, 1),
          'aria-hidden': 'true',
        },
        h(
          'defs',
          null,
          ['default', 'error', 'muted', 'live'].map(tone =>
            h(
              'marker',
              {
                key: tone,
                id: `${markerId.current}-${tone}`,
                viewBox: '0 0 8 8',
                refX: '7',
                refY: '4',
                markerWidth: '7',
                markerHeight: '7',
                orient: 'auto-start-reverse',
              },
              h('path', {
                className: `tg-arrow${tone === 'default' ? '' : ` tg-arrow--${tone}`}`,
                d: 'M 0 1 L 7 4 L 0 7 z',
              }),
            ),
          ),
        ),
        layout.edges.map(edge => {
          const active = selectedId !== null && (edge.from === selectedId || edge.to === selectedId)
          const dim = selectedId !== null && !active
          const classes = ['tg-edge']
          if (edge.tone) classes.push(`tg-edge--${edge.tone}`)
          if (edge.live) classes.push('tg-edge--live')
          if (active) classes.push('tg-edge--active')
          if (dim) classes.push('tg-edge--dim')
          return h('path', {
            key: `${edge.from}>${edge.to}`,
            className: classes.join(' '),
            d: edge.d,
            markerEnd: arrow(edge.live && !edge.tone ? 'live' : edge.tone),
          })
        }),
        layout.clusterEdges.map(edge => {
          const active = selectedId !== null && edge.from === selectedId
          return h('path', {
            key: `cluster-${edge.from}>${edge.to}`,
            className: `tg-edge tg-edge--muted tg-edge--lane${active ? ' tg-edge--active' : ''}`,
            d: edge.d,
            markerEnd: arrow('muted'),
          })
        }),
      )

      const renderCard = node => {
        const position = layout.positions.get(node.id)
        if (!position) return null
        const tint = tintFor(node.id)
        const accent = tint.ink
        const classes = ['tg-node', `tg-node--${node.kind}`]
        if (selectedId === node.id) classes.push('tg-node--selected')
        const attrs = node.attrs || []
        const shownAttrs = attrs.slice(0, 4)
        return h(
          'div',
          {
            key: node.id,
            className: classes.join(' '),
            style: {
              left: position.x,
              top: position.y,
              width: position.w,
              height: position.h,
              '--tg-accent': accent,
              '--tg-tint': tint.bg,
            },
            role: 'button',
            tabIndex: 0,
            'aria-label': `${t(`node.type.${node.kind}`)}: ${node.goal}`,
            onClick: event => {
              event.stopPropagation()
              setSelectedId(node.id)
            },
            onKeyDown: event => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              event.stopPropagation()
              setSelectedId(node.id)
            },
          },
          h(
            'div',
            { className: 'tg-node__head' },
            h('span', { className: 'tg-chip' }, t(`node.type.${node.kind}`)),
            h('span', { className: 'tg-node__title' }, node.title),
            node.statusLabel
              ? h(
                  'span',
                  { className: 'tg-node__status' },
                  node.statusTone
                    ? h('span', { className: `tg-status-dot tg-status-dot--${node.statusTone}` })
                    : null,
                  node.statusLabel,
                )
              : null,
          ),
          (node.rows || []).map((row, index) =>
            h(
              'div',
              {
                key: `row-${index}`,
                className: index === 0 ? 'tg-row' : 'tg-row tg-row--body',
              },
              h('span', { className: 'tg-row__label' }, row.label),
              h(
                'span',
                { className: `tg-row__text tg-clamp-${row.clamp || 2}` },
                row.text || '—',
              ),
            ),
          ),
          node.direction
            ? h(
                'div',
                { className: 'tg-direction' },
                h('span', { className: 'tg-direction__arrow' }, '→'),
                h('span', { className: 'tg-direction__text' }, node.direction),
              )
            : null,
          attrs.length
            ? h(
                'div',
                { className: 'tg-attr-line' },
                h('span', { className: 'tg-attr-line__label' }, t('label.attr')),
                shownAttrs.map(attr =>
                  h(
                    'span',
                    { key: attr.callId, className: 'tg-attr-item', title: attr.intent },
                    h('span', { className: 'tg-attr-item__name' }, attr.name),
                    h('span', { className: 'tg-attr-item__eq' }, '='),
                    h(
                      'span',
                      { className: `tg-attr-item__state tg-attr-item__state--${attr.state}` },
                      attr.state,
                    ),
                  ),
                ),
                attrs.length > shownAttrs.length
                  ? h(
                      'span',
                      { className: 'tg-attr-item tg-attr-item--more' },
                      fmt(t('attr.more'), { count: attrs.length - shownAttrs.length }),
                    )
                  : null,
              )
            : null,
        )
      }

      const renderCluster = entry => {
        const cluster = entry.cluster
        const accent = 'var(--dsw-alias-state-warn-primary)'
        const mode = modeLabelOf(cluster.mode, t)
        const statusLabel =
          cluster.status === 'ok'
            ? t('status.done')
            : cluster.status === 'error'
              ? t('status.failed')
              : cluster.status === 'unknown'
                ? t('status.unknown')
                : t('status.running')
        const tone =
          cluster.status === 'ok'
            ? 'ok'
            : cluster.status === 'error'
              ? 'error'
              : cluster.status === 'unknown'
                ? ''
                : 'running'
        return h(
          'div',
          {
            key: cluster.id,
            className: 'tg-cluster',
            style: {
              left: entry.x,
              top: entry.y,
              width: entry.w,
              height: entry.h,
              '--tg-accent': accent,
            },
            role: 'group',
            'aria-label': `${t('node.type.agent')}: ${cluster.name}`,
          },
          h(
            'div',
            { className: 'tg-cluster__head' },
            h('span', { className: 'tg-chip' }, t('node.type.agent')),
            h('span', { className: 'tg-cluster__title' }, cluster.name),
            mode ? h('span', { className: 'tg-cluster__mode' }, mode) : null,
            h(
          'span',
          { className: 'tg-modes', role: 'group', 'aria-label': t('view.label') },
          [
            { mode: 'graph', label: t('view.graph') },
            { mode: 'outline', label: t('view.outline') },
            { mode: 'context', label: t('view.context') },
            { mode: 'concepts', label: t('view.concepts') },
          ].map(entry =>
            h(
              'button',
              {
                key: entry.mode,
                type: 'button',
                className: `tg-mode${viewMode === entry.mode ? ' tg-mode--active' : ''}`,
                'aria-pressed': viewMode === entry.mode,
                onClick: () => setViewMode(entry.mode),
              },
              entry.label,
            ),
          ),
        ),
        h('span', { className: 'tg-spacer' }),
            cluster.childId
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tg-btn tg-btn--tiny',
                    onClick: event => {
                      event.stopPropagation()
                      openSubagent(cluster)
                    },
                  },
                  t('cluster.open'),
                )
              : null,
            h(
              'span',
              { className: 'tg-node__status' },
              tone ? h('span', { className: `tg-status-dot tg-status-dot--${tone}` }) : null,
              statusLabel,
            ),
          ),
          h(
            'div',
            { className: 'tg-cluster__body' },
            h(
              'div',
              { className: 'tg-mini' },
              h('div', { className: 'tg-section__label' }, t('cluster.task')),
              h('div', { className: 'tg-mini__text tg-clamp-3' }, cluster.task || '—'),
            ),
            h(
              'div',
              { className: 'tg-mini' },
              h('div', { className: 'tg-section__label' }, t('cluster.report')),
              h(
                'div',
                {
                  className: `tg-mini__text tg-clamp-3${cluster.report ? '' : ' tg-mini__text--empty'}`,
                },
                cluster.report || t('cluster.pending'),
              ),
            ),
          ),
        )
      }

      const hasContent = scoped.nodes.length > 0
      const emptyState = h(
            'div',
            { className: 'tg-empty' },
            h('div', { className: 'tg-empty__icon' }, h(GraphGlyph)),
            h('div', { className: 'tg-empty__title' }, t('empty.title')),
            h('div', { className: 'tg-empty__body' }, t('empty.body')),
            hasMore && typeof props.loadOlder === 'function'
              ? h(
                  'button',
                  { type: 'button', className: 'tg-btn', disabled: loadingOlder, onClick: loadOlder },
                  loadingOlder ? t('bar.loadingOlder') : t('bar.loadOlder'),
                )
              : null,
          )

      const world = hasContent
        ? h(
            'div',
            {
              className: 'tg-world',
              style: {
                width: Math.max(layout.width, 1),
                height: Math.max(layout.height, 1),
                transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.k})`,
              },
            },
            svg,
            layout.edges.map(edge =>
              edge.label
                ? h(
                    'span',
                    {
                      key: `label-${edge.from}>${edge.to}`,
                      className: 'tg-edge-label',
                      style: { left: (edge.x1 + edge.x2) / 2, top: (edge.y1 + edge.y2) / 2 },
                    },
                    edge.label,
                  )
                : null,
            ),
            scoped.nodes.map(renderCard),
            layout.clusters.map(renderCluster),
          )
        : emptyState

      const toggleCollapse = id => {
        setCollapsed(previous => {
          const next = new Set(previous)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }

      const renderOutlineItem = node => {
        const tint = tintFor(node.id)
        const kids = []
        for (const attr of node.attrs || []) {
          kids.push(
            h(
              'div',
              { key: `attr-${attr.callId}`, className: 'tg-leaf' },
              h('span', { className: 'tg-leaf__badge' }, t('label.attr')),
              h('span', { className: 'tg-leaf__name' }, attr.name),
              h('span', { className: `tg-leaf__state tg-leaf__state--${attr.state}` }, attr.state),
              h('span', { className: 'tg-leaf__text', title: attr.intent }, attr.intent),
            ),
          )
        }
        for (const cluster of scoped.clusters.filter(entry => entry.parentId === node.id)) {
          const mode = modeLabelOf(cluster.mode, t)
          kids.push(
            h(
              'div',
              { key: `agent-${cluster.id}`, className: 'tg-leaf tg-leaf--agent' },
              h('span', { className: 'tg-leaf__badge' }, t('node.type.agent')),
              h('span', { className: 'tg-leaf__name' }, cluster.name),
              mode ? h('span', { className: 'tg-leaf__mode' }, mode) : null,
              h('span', { className: 'tg-spacer' }),
              cluster.childId
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'tg-btn tg-btn--tiny',
                      onClick: event => {
                        event.stopPropagation()
                        openSubagent(cluster)
                      },
                    },
                    t('cluster.open'),
                  )
                : null,
            ),
          )
          if (cluster.task) {
            kids.push(
              h(
                'div',
                { key: `agent-task-${cluster.id}`, className: 'tg-leaf tg-leaf--sub' },
                h('span', { className: 'tg-leaf__badge' }, t('cluster.task')),
                h('span', { className: 'tg-leaf__text tg-leaf__text--wrap' }, cluster.task),
              ),
            )
          }
          if (cluster.report) {
            kids.push(
              h(
                'div',
                { key: `agent-report-${cluster.id}`, className: 'tg-leaf tg-leaf--sub' },
                h('span', { className: 'tg-leaf__badge' }, t('cluster.report')),
                h('span', { className: 'tg-leaf__text tg-leaf__text--wrap' }, cluster.report),
              ),
            )
          }
        }
        const expandable = kids.length > 0
        const open = !collapsed.has(node.id)
        const body = (node.rows || [])[1]
        return h(
          'section',
          { key: node.id, className: 'tg-item' },
          h(
            'div',
            {
              className: `tg-roww${selectedId === node.id ? ' tg-roww--selected' : ''}`,
              style: { '--tg-accent': tint.ink, '--tg-tint': tint.bg },
              role: 'button',
              tabIndex: 0,
              'aria-label': `${t(`node.type.${node.kind}`)}: ${node.goal}`,
              onClick: () => {
                setSelectedBlock(null)
                setSelectedId(node.id)
              },
              onKeyDown: event => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                setSelectedId(node.id)
              },
            },
            h(
              'div',
              { className: 'tg-roww__head' },
              expandable
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: `tg-caret${open ? ' tg-caret--open' : ''}`,
                      title: open ? t('view.collapse') : t('view.expand'),
                      'aria-label': open ? t('view.collapse') : t('view.expand'),
                      'aria-expanded': open,
                      onClick: event => {
                        event.stopPropagation()
                        toggleCollapse(node.id)
                      },
                    },
                    open ? '▾' : '▸',
                  )
                : h('span', { className: 'tg-caret tg-caret--empty' }),
              h('span', { className: 'tg-chip' }, t(`node.type.${node.kind}`)),
              h('span', { className: 'tg-roww__title' }, node.title),
              h('span', { className: 'tg-roww__goal' }, node.goal),
              node.statusLabel
                ? h(
                    'span',
                    { className: 'tg-roww__status' },
                    node.statusTone
                      ? h('span', { className: `tg-status-dot tg-status-dot--${node.statusTone}` })
                      : null,
                    node.statusLabel,
                  )
                : null,
            ),
            body
              ? h(
                  'div',
                  { className: 'tg-roww__body' },
                  h('span', { className: 'tg-roww__label' }, body.label),
                  h('span', { className: 'tg-roww__text' }, body.text || '—'),
                )
              : null,
            node.direction
              ? h(
                  'div',
                  { className: 'tg-roww__dir' },
                  h('span', { className: 'tg-roww__arrow' }, '→'),
                  h('span', { className: 'tg-roww__dirtext' }, node.direction),
                )
              : null,
          ),
          expandable && open ? h('div', { className: 'tg-kids' }, kids) : null,
        )
      }

      const outline = h('div', { className: 'tg-outline' }, scoped.nodes.map(renderOutlineItem))

      const contextItems = []
      for (const node of scoped.nodes) {
        if (!node.input || node.input.messages.length === 0) continue
        const index = contextItems.length + 1
        const turnNo = node.segment
        const stepNo = node.step === undefined ? '?' : node.step
        const requestLabel = fmt(t('ctx.request'), { turn: turnNo, step: stepNo })
        const harnessRows = []
        for (const part of (node.harness ? node.harness.items : [])) {
          harnessRows.push({
            key: `${node.id}:h${harnessRows.length}`,
            role: 'harness',
            label: part.label,
            text: part.text,
            chars: part.text.length,
            request: index,
            requestLabel,
          })
        }
        if (node.requestConfig) {
          const text = Object.entries(node.requestConfig)
            .filter(([, value]) => value !== undefined && value !== null && value !== '')
            .map(([key, value]) => `${key}=${Array.isArray(value) ? value.join(',') : value}`)
            .join('  ')
          if (text) {
            harnessRows.push({
              key: `${node.id}:hp`,
              role: 'harness',
              label: t('harness.request'),
              text,
              chars: text.length,
              request: index,
              requestLabel,
            })
          }
        }
        contextItems.push({
          id: node.id,
          index,
          turn: turnNo,
          step: stepNo,
          requestLabel,
          harness: harnessRows,
          title: requestLabel,
          chars: node.input.chars,
          omitted: node.input.omitted,
          messages: node.input.messages.map((message, position) => ({
            key: `${node.id}:m${position}`,
            role: message.role,
            text: message.text,
            turn: message.turn,
            turnNo: message.turnNo,
            step: message.step,
            chars: message.text.length,
            request: index,
            requestLabel,
          })),
          output: {
            key: `${node.id}:out`,
            role: 'assistant',
            turn: node.segment > 0 ? fmt(t('band.turn'), { turn: node.segment }) : '',
            turnNo: node.segment,
            step: typeof node.step === 'number' ? node.step : null,
            text: node.kind === 'answer' ? node.answerText : node.thought,
            chars: (node.kind === 'answer' ? node.answerText : node.thought || '').length,
            request: index,
            output: true,
          },
        })
      }

      const findBlock = target => {
        if (!target) return null
        const item = contextItems.find(entry => entry.id === target.nodeId)
        if (!item) return null
        if (target.harness !== undefined) return item.harness[target.harness] || null
        return target.output ? item.output : item.messages[target.index] || null
      }

      const renderContextItem = item => {
        const harnessRows = item.harness.map((part, position) =>
          h(
            'button',
            {
              key: part.key,
              type: 'button',
              className: `tg-block tg-block--harness${
                selectedBlock && selectedBlock.nodeId === item.id && selectedBlock.harness === position
                  ? ' tg-block--active'
                  : ''
              }`,
              onClick: () => {
                setSelectedId(null)
                setSelectedBlock({ nodeId: item.id, harness: position })
              },
            },
            h('span', { className: 'tg-block__turn tg-block__turn--harness' }, 'harness'),
            h('span', { className: 'tg-block__role' }, part.label),
            h('span', { className: 'tg-block__text' }, part.text),
          ),
        )
        const messageRows = item.messages.map((message, position) =>
          h(
            'button',
            {
              key: message.key,
              type: 'button',
              className: `tg-block${
                selectedBlock && selectedBlock.nodeId === item.id && selectedBlock.index === position
                  ? ' tg-block--active'
                  : ''
              }`,
              onClick: () => {
                setSelectedId(null)
                setSelectedBlock({ nodeId: item.id, index: position })
              },
            },
            h(
              'span',
              {
                className: 'tg-block__turn',
                style: turnTint(message.turnNo)
                  ? { background: turnTint(message.turnNo).bg, color: turnTint(message.turnNo).ink }
                  : undefined,
              },
              message.turn || String(message.request),
            ),
            message.step === null
              ? null
              : h('span', { className: 'tg-block__step' }, fmt(t('meta.step'), { step: message.step })),
            h('span', { className: 'tg-block__role' }, message.role),
            h('span', { className: 'tg-block__text' }, message.text),
          ),
        )
        const outputRow =
          item.output && item.output.text
            ? h(
                'button',
                {
                  key: item.output.key,
                  type: 'button',
                  className: `tg-block tg-block--out${
                    selectedBlock && selectedBlock.nodeId === item.id && selectedBlock.output
                      ? ' tg-block--active'
                      : ''
                  }`,
                  onClick: () => {
                    setSelectedId(null)
                    setSelectedBlock({ nodeId: item.id, index: null, output: true })
                  },
                },
                h(
                  'span',
                  {
                    className: 'tg-block__turn',
                    style: turnTint(item.output.turnNo)
                      ? { background: turnTint(item.output.turnNo).bg, color: turnTint(item.output.turnNo).ink }
                      : undefined,
                  },
                  item.output.turn || String(item.output.request),
                ),
                item.output.step === null
                  ? null
                  : h(
                      'span',
                      { className: 'tg-block__step' },
                      fmt(t('meta.step'), { step: item.output.step }),
                    ),
                h('span', { className: 'tg-block__role' }, t('ctx.outputRow')),
                h('span', { className: 'tg-block__text' }, item.output.text),
              )
            : null

        const groups = []
        if (harnessRows.length > 0) {
          groups.push(
            h(
              'div',
              { key: 'harness', className: 'tg-ctx__group' },
              h(
                'div',
                { className: 'tg-ctx__grouplabel' },
                `${t('harness.title')} · ${harnessRows.length}`,
              ),
              h('div', { className: 'tg-ctx__rows' }, harnessRows),
            ),
          )
        }
        if (messageRows.length > 0) {
          groups.push(
            h(
              'div',
              { key: 'conversation', className: 'tg-ctx__group' },
              h(
                'div',
                { className: 'tg-ctx__grouplabel' },
                `${t('ctx.conv')} · ${messageRows.length}`,
              ),
              h('div', { className: 'tg-ctx__rows' }, messageRows),
            ),
          )
        }
        if (outputRow !== null) {
          groups.push(
            h(
              'div',
              { key: 'output', className: 'tg-ctx__group' },
              h('div', { className: 'tg-ctx__grouplabel' }, t('ctx.outputRow')),
              h('div', { className: 'tg-ctx__rows' }, outputRow),
            ),
          )
        }

        return h(
          'section',
          { key: item.id, className: 'tg-item' },
          h(
            'div',
            { className: 'tg-ctx__req' },
            h('span', { className: 'tg-ctx__reqtitle' }, item.title),
            h('span', { className: 'tg-ctx__reqmeta' }, `${item.messages.length} · ${item.chars}`),
            item.omitted > 0
              ? h(
                  'span',
                  { className: 'tg-ctx__reqmeta' },
                  fmt(t('input.omitted'), { count: item.omitted }),
                )
              : null,
          ),
          h('div', { className: 'tg-ctx__groups' }, groups),
        )
      }

      const CONCEPTS = ['session', 'turn', 'step', 'tool', 'subagent', 'compaction']
      const ROLES = ['user', 'assistant', 'tool', 'system', 'context']
      const conceptRow = (prefix, key) =>
        h(
          'div',
          { key: `${prefix}-${key}`, className: 'tg-concept' },
          h(
            'div',
            { className: 'tg-concept__name' },
            t(prefix === 'role' ? `concept.role.${key}.name` : `concept.${key}.name`),
          ),
          h(
            'div',
            { className: 'tg-concept__def' },
            t(prefix === 'role' ? `concept.role.${key}.def` : `concept.${key}.def`),
          ),
          h(
            'div',
            { className: 'tg-concept__ui' },
            t(prefix === 'role' ? `concept.role.${key}.ui` : `concept.${key}.ui`),
          ),
        )
      const conceptList = h(
        'div',
        { className: 'tg-concepts' },
        h('p', { className: 'tg-concepts__intro' }, t('concept.intro')),
        h(
          'div',
          { className: 'tg-concepts__rows' },
          CONCEPTS.map(key => conceptRow('', key)),
        ),
        h('h3', { className: 'tg-concepts__h' }, t('concept.roles.title')),
        h('p', { className: 'tg-concepts__p' }, t('concept.roles.text')),
        h(
          'div',
          { className: 'tg-concepts__rows' },
          ROLES.map(key => conceptRow('role', key)),
        ),
        h('h3', { className: 'tg-concepts__h' }, t('concept.rel.title')),
        h('p', { className: 'tg-concepts__p' }, t('concept.rel.text')),
        h('h3', { className: 'tg-concepts__h' }, t('concept.views.title')),
        h('p', { className: 'tg-concepts__p' }, t('concept.views.text')),
      )

      const contextList = h(
        'div',
        { className: 'tg-outline tg-outline--context' },
        h('div', { className: 'tg-ctx__hint' }, t('ctx.hint')),
        contextItems.map(renderContextItem),
      )

      const graphStage = h(
        'div',
        {
          ref: stageRef,
          className: `tg-stage${dragging ? ' tg-stage--dragging' : ''}`,
          role: 'region',
          tabIndex: 0,
          'aria-label': t('view.label'),
          onPointerDown,
          onPointerMove,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
          onDoubleClick: event => {
            if (event.target && event.target.closest && event.target.closest('.tg-node')) return
            followRef.current = true
            fit()
          },
          onKeyDown,
        },
        world,
      )

      const outlineStage = h(
        'div',
        {
          ref: stageRef,
          className: 'tg-stage tg-stage--outline',
          role: 'region',
          'aria-label': t('view.label'),
        },
        hasContent ? outline : emptyState,
      )

      const contextStage = h(
        'div',
        {
          ref: stageRef,
          className: 'tg-stage tg-stage--context',
          role: 'region',
          'aria-label': t('view.label'),
        },
        contextItems.length > 0 ? contextList : emptyState,
      )

      const conceptsStage = h(
        'div',
        { ref: stageRef, className: 'tg-stage tg-stage--concepts', role: 'region', 'aria-label': t('view.label') },
        conceptList,
      )

      const stage =
        viewMode === 'graph'
          ? graphStage
          : viewMode === 'context'
            ? contextStage
            : viewMode === 'concepts'
              ? conceptsStage
              : outlineStage

      const dockHandle = h('div', {
        className: 'tg-detail__resize',
        role: 'separator',
        'aria-orientation': 'vertical',
        'aria-label': t('detail.resize'),
        title: t('detail.resize'),
        tabIndex: 0,
        onPointerDown: event => {
          event.preventDefault()
          event.stopPropagation()
          resizeRef.current = { px: event.clientX, width: panelWidth }
          if (event.currentTarget.setPointerCapture) {
            try {
              event.currentTarget.setPointerCapture(event.pointerId)
            } catch {
              /* capture is best effort */
            }
          }
        },
        onPointerMove: event => {
          const drag = resizeRef.current
          if (!drag) return
          setPanelWidth(clampPanel(drag.width - (event.clientX - drag.px)))
        },
        onPointerUp: event => {
          resizeRef.current = null
          if (event.currentTarget.releasePointerCapture) {
            try {
              event.currentTarget.releasePointerCapture(event.pointerId)
            } catch {
              /* capture may already be gone */
            }
          }
        },
        onDoubleClick: () => setPanelWidth(340),
        onKeyDown: event => {
          if (event.key === 'ArrowLeft') {
            event.preventDefault()
            setPanelWidth(width => clampPanel(width + 32))
          } else if (event.key === 'ArrowRight') {
            event.preventDefault()
            setPanelWidth(width => clampPanel(width - 32))
          }
        },
      })

      const renderPanelHead = node => h(
              'div',
              {
                className: 'tg-detail__head',
                onPointerDown: floating ? startPanelDrag : undefined,
                onPointerMove: floating ? dragPanel : undefined,
                onPointerUp: floating ? endPanelDrag : undefined,
                onDoubleClick: floating ? toggleMaximize : undefined,
                title: floating ? t('detail.drag') : undefined,
              },
              h(
                'span',
                {
                  className: 'tg-chip',
                  style: { '--tg-accent': tintFor(node.id).ink },
                },
                t(`node.type.${node.kind}`),
              ),
              h('span', { className: 'tg-detail__title' }, node.title),
              h(
          'span',
          { className: 'tg-modes', role: 'group', 'aria-label': t('view.label') },
          [
            { mode: 'graph', label: t('view.graph') },
            { mode: 'outline', label: t('view.outline') },
            { mode: 'context', label: t('view.context') },
            { mode: 'concepts', label: t('view.concepts') },
          ].map(entry =>
            h(
              'button',
              {
                key: entry.mode,
                type: 'button',
                className: `tg-mode${viewMode === entry.mode ? ' tg-mode--active' : ''}`,
                'aria-pressed': viewMode === entry.mode,
                onClick: () => setViewMode(entry.mode),
              },
              entry.label,
            ),
          ),
        ),
        h('span', { className: 'tg-spacer' }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tg-btn tg-btn--tiny',
                  title: floating ? t('detail.dock') : t('detail.float'),
                  onClick: toggleFloat,
                },
                floating ? t('detail.dock') : t('detail.float'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tg-icon-btn',
                  title: t('detail.close'),
                  'aria-label': t('detail.close'),
                  onClick: () => setSelectedId(null),
                },
                '×',
              ),
            )

      const renderPanelBody = (node, clusters) => h(
        'div',
        { className: 'tg-detail__body', ref: panelBodyRef },
              h(
                'section',
                { className: 'tg-section' },
                h('div', { className: 'tg-section__label' }, t('label.goal')),
                h('div', { className: 'tg-text' }, node.goal || '—'),
              ),
              (node.sections || []).map(section =>
                h(
                  'section',
                  { key: section.key, className: 'tg-section' },
                  h('div', { className: 'tg-section__label' }, section.label),
                  section.rows
                    ? h(
                        'div',
                        { className: 'tg-attrs' },
                        section.rows.map((row, index) =>
                          h(
                            'div',
                            { key: `${row.k}-${index}`, className: 'tg-attrs__row' },
                            h('span', { className: 'tg-attrs__key' }, row.k),
                            h(
                              'span',
                              {
                                className: row.mono === false
                                  ? 'tg-attrs__value'
                                  : 'tg-attrs__value tg-attrs__value--mono',
                              },
                              row.v,
                            ),
                          ),
                        ),
                      )
                    : null,
                  section.text
                    ? h(
                        'div',
                        { className: 'tg-section' },
                        section.textLabel
                          ? h('div', { className: 'tg-section__label' }, section.textLabel)
                          : null,
                        section.markdown
                          ? h('div', { className: 'tg-md' }, renderMarkdown(section.text))
                          : section.mono
                            ? h('pre', { className: 'tg-pre' }, section.text)
                            : h('div', { className: 'tg-text' }, section.text),
                      )
                    : null,
                ),
              ),
              node.input && node.input.messages.length
                ? h(
                    'details',
                    { key: `input-${node.id}`, className: 'tg-details' },
                    h(
                      'summary',
                      { className: 'tg-details__summary' },
                      `${t('label.input')} · ${node.input.messages.length}`,
                      node.input.omitted > 0
                        ? h(
                            'span',
                            { className: 'tg-details__note' },
                            fmt(t('input.omitted'), { count: node.input.omitted }),
                          )
                        : null,
                    ),
                    h(
                      'div',
                      { className: 'tg-details__body' },
                      h('div', { className: 'tg-details__hint' }, t('input.hint')),
                      node.input.messages.map((message, index) =>
                        h(
                          'div',
                          { key: index, className: 'tg-msg' },
                          h('span', { className: 'tg-msg__role' }, message.role),
                          h('span', { className: 'tg-msg__text' }, message.text),
                        ),
                      ),
                    ),
                  )
                : null,
              (node.meta || []).length
                ? h(
                    'div',
                    { className: 'tg-meta' },
                    (node.meta || []).map((item, index) =>
                      h('span', { key: `${item}-${index}` }, item),
                    ),
                  )
                : null,
              clusters.map(cluster =>
                h(
                  'button',
                  {
                    key: cluster.id,
                    type: 'button',
                    className: 'tg-btn tg-btn--wide',
                    disabled: !cluster.childId,
                    onClick: () => openSubagent(cluster),
                  },
                  `${t('cluster.open')} · ${cluster.name}`,
                ),
              ),
              (node.harness && node.harness.items.length) || node.requestConfig
                ? h(
                    'details',
                    {
                      key: `harness-${node.id}`,
                      className: 'tg-details tg-details--harness',
                    },
                    h(
                      'summary',
                      { className: 'tg-details__summary' },
                      `${t('harness.title')} · ${(node.harness ? node.harness.items.length : 0) + (node.requestConfig ? 1 : 0)}`,
                      node.harness && node.harness.omitted > 0
                        ? h(
                            'span',
                            { className: 'tg-details__note' },
                            fmt(t('harness.omitted'), { count: node.harness.omitted }),
                          )
                        : null,
                    ),
                    h(
                      'div',
                      { className: 'tg-details__body' },
                      h('div', { className: 'tg-details__hint' }, t('harness.hint')),
                      node.requestConfig
                        ? h(
                            'section',
                            { className: 'tg-section' },
                            h('div', { className: 'tg-section__label' }, t('harness.request')),
                            h(
                              'div',
                              { className: 'tg-attrs' },
                              Object.entries(node.requestConfig)
                                .filter(([, value]) => value !== undefined && value !== null && value !== '')
                                .map(([key, value], index) =>
                                  h(
                                    'div',
                                    { key: `${key}-${index}`, className: 'tg-attrs__row' },
                                    h('span', { className: 'tg-attrs__key' }, key),
                                    h(
                                      'span',
                                      { className: 'tg-attrs__value tg-attrs__value--mono' },
                                      Array.isArray(value) ? value.join(', ') : String(value),
                                    ),
                                  ),
                                ),
                            ),
                          )
                        : null,
                      (node.harness ? node.harness.items : []).map((item, index) =>
                        h(
                          'section',
                          { key: index, className: 'tg-section' },
                          h('div', { className: 'tg-section__label' }, item.label),
                          h(
                            'div',
                            { className: 'tg-msg__text tg-msg__text--block' },
                            limitText(item.text, 20000),
                          ),
                        ),
                      ),
                    ),
                  )
                : null,
            )

      const block = findBlock(selectedBlock)
      const blockPanel =
        block === null
          ? null
          : h(
              'aside',
              {
                className: 'tg-detail',
                style: { width: panelWidth },
                'aria-label': block.role,
              },
              dockHandle,
              h(
                'div',
                { className: 'tg-detail__head' },
                h(
                  'span',
                  { className: 'tg-chip', style: { '--tg-accent': '#2f6fed' } },
                  block.output ? t('ctx.outputRow') : block.role === 'harness' ? block.label : block.role,
                ),
                h('span', { className: 'tg-detail__title' }, block.requestLabel),
                block.turn ? h('span', { className: 'tg-chip' }, block.turn) : null,
                h('span', { className: 'tg-spacer' }),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tg-icon-btn',
                    title: t('detail.close'),
                    'aria-label': t('detail.close'),
                    onClick: () => setSelectedBlock(null),
                  },
                  '×',
                ),
              ),
              h(
                'div',
                { className: 'tg-detail__body' },
                h(
                  'section',
                  { className: 'tg-section' },
                  h('div', { className: 'tg-section__label' }, t('label.content')),
                  h('div', { className: 'tg-md' }, renderMarkdown(block.text || '—')),
                ),
                h(
                  'div',
                  { className: 'tg-meta' },
                  h('span', null, `${block.chars} chars`),
                ),
              ),
            )

      const detail = blockPanel !== null
        ? blockPanel
        : selected
        ? floating
          ? h(
              'aside',
              {
                className: 'tg-detail tg-detail--float',
                style: {
                  left: floatRect.x,
                  top: floatRect.y,
                  width: floatRect.w,
                  height: floatRect.h,
                },
                'aria-label': selected.goal || selected.title,
              },
              renderPanelHead(selected),
              renderPanelBody(selected, selectedClusters),
              h('div', {
                className: 'tg-detail__grip',
                title: t('detail.resize'),
                onPointerDown: startGripDrag,
                onPointerMove: dragPanel,
                onPointerUp: endPanelDrag,
              }),
            )
          : h(
              'aside',
              {
                className: 'tg-detail',
                style: { width: panelWidth },
                'aria-label': selected.goal || selected.title,
              },
              dockHandle,
              renderPanelHead(selected),
              renderPanelBody(selected, selectedClusters),
            )
        : null

      return h('div', { className: 'tg-root' }, toolbar, h('div', { className: 'tg-main' }, stage), detail)
    }


    /* ------------------------------------------------------------------ */
    /* styles                                                             */
    /* ------------------------------------------------------------------ */

    const CSS = `.tg-root{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;width:100%;overflow:hidden;box-sizing:border-box;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:13px;isolation:isolate;}
.tg-bar{flex:none;display:flex;align-items:center;gap:8px;min-height:34px;padding:4px 10px;border-bottom:0.5px solid var(--dsw-alias-border-l2);flex-wrap:wrap;background:var(--dsw-alias-bg-layer-1);}
.tg-bar__title{display:inline-flex;align-items:center;gap:6px;font-weight:600;font-size:12.5px;white-space:nowrap;}
.tg-glyph{width:14px;height:14px;flex:none;display:block;}
.tg-bar__count{font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap;}
.tg-spacer{flex:1 1 auto;}
.tg-turn{display:inline-flex;align-items:center;gap:5px;flex:none;font-size:11.5px;color:var(--dsw-alias-label-secondary);}
.tg-turn__select{height:22px;max-width:280px;padding:0 6px;border-radius:6px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;cursor:pointer;}
.tg-turn__select:focus-visible{outline:1px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.tg-btn{display:inline-flex;align-items:center;justify-content:center;height:22px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap;}
.tg-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.tg-btn:focus-visible{outline:1px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.tg-btn--active{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.tg-btn:disabled{opacity:.55;cursor:default;}
.tg-btn:disabled:hover{background:transparent;color:var(--dsw-alias-label-secondary);}
.tg-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:1;cursor:pointer;}
.tg-icon-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.tg-icon-btn:focus-visible{outline:1px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.tg-zoom{min-width:42px;text-align:center;font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;}
.tg-main{position:relative;flex:1;min-height:0;display:flex;min-width:0;}
.tg-stage{position:relative;flex:1 1 auto;min-width:0;min-height:0;overflow:hidden;cursor:grab;touch-action:none;outline:none;background:var(--dsw-alias-bg-base);background-image:radial-gradient(circle at 1px 1px,color-mix(in srgb,var(--dsw-alias-border-l2) 55%,transparent) 1px,transparent 0);background-size:24px 24px;}
.tg-stage:focus-visible{box-shadow:inset 0 0 0 1px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));}
.tg-stage--dragging{cursor:grabbing;}
.tg-world{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform;}
.tg-svg{position:absolute;left:0;top:0;overflow:visible;pointer-events:none;}
.tg-edge{fill:none;stroke:var(--dsw-alias-label-secondary);stroke-width:1.6;stroke-linejoin:round;stroke-linecap:round;opacity:.75;}
.tg-edge--active{stroke:var(--dsw-alias-brand-primary);stroke-width:2.4;opacity:1;}
.tg-edge--dim{opacity:.28;}
.tg-edge--live{stroke:var(--dsw-alias-state-business-primary);stroke-dasharray:7 5;opacity:1;animation:tg-flow 1s linear infinite;}
@keyframes tg-flow{to{stroke-dashoffset:-12;}}
.tg-edge--muted{stroke-dasharray:5 4;stroke:color-mix(in srgb,var(--dsw-alias-label-primary) 42%,transparent);opacity:.9;}
.tg-edge--error{stroke:var(--dsw-alias-state-error-primary);}
.tg-arrow{fill:var(--dsw-alias-label-secondary);}
.tg-arrow--error{fill:var(--dsw-alias-state-error-primary);}
.tg-arrow--muted{fill:var(--dsw-alias-border-l1);}
.tg-arrow--live{fill:var(--dsw-alias-state-business-primary);}
.tg-edge-label{position:absolute;transform:translate(-50%,-50%);max-width:132px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10.5px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);border:0.5px solid var(--dsw-alias-border-l1);border-radius:6px;padding:0 5px;pointer-events:none;}
.tg-node{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;gap:5px;padding:13px 16px 13px 20px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);box-shadow:0 1px 2px rgb(0 0 0/6%),0 6px 16px rgb(0 0 0/4%);cursor:pointer;overflow:hidden;user-select:none;}
.tg-node::before{content:'';position:absolute;left:0;top:12px;bottom:12px;width:3px;border-radius:0 3px 3px 0;background:var(--tg-accent,var(--dsw-alias-border-l2));}
.tg-node:hover{border-color:var(--tg-accent,var(--dsw-alias-brand-primary));box-shadow:0 2px 4px rgb(0 0 0/8%),0 10px 22px rgb(0 0 0/8%);}
.tg-node:focus-visible{outline:1px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.tg-node--selected{border-color:var(--tg-accent,var(--dsw-alias-brand-primary));box-shadow:inset 0 0 0 1px var(--tg-accent,var(--dsw-alias-brand-primary)),0 10px 24px rgb(0 0 0/10%);}
.tg-node__head{display:flex;align-items:center;gap:6px;min-width:0;}
.tg-chip{flex:none;font-size:14px;line-height:19px;padding:0 8px;border-radius:4px;color:var(--tg-accent,var(--dsw-alias-label-secondary));background:color-mix(in srgb,var(--tg-accent,var(--dsw-alias-label-secondary)) 15%,transparent);font-weight:600;}
.tg-node__title{font-size:17px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;}
.tg-node__status{margin-left:auto;flex:none;font-size:15px;color:var(--dsw-alias-label-secondary);display:inline-flex;align-items:center;gap:4px;}
.tg-status-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-idle-primary);display:inline-block;}
.tg-status-dot--ok{background:var(--dsw-alias-state-success-primary);}
.tg-status-dot--error{background:var(--dsw-alias-state-error-primary);}
.tg-status-dot--running{background:var(--dsw-alias-state-business-primary);animation:tg-pulse 1.4s ease-in-out infinite;}
@keyframes tg-pulse{0%,100%{opacity:.35}50%{opacity:1}}
.tg-row{display:flex;gap:6px;min-width:0;}
.tg-row__label{flex:none;width:34px;font-size:14px;line-height:22px;color:var(--dsw-alias-label-secondary);}
.tg-row__text{font-size:16px;line-height:22px;min-width:0;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;}
.tg-row--body .tg-row__text{color:var(--dsw-alias-label-secondary);}
.tg-clamp-2{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;}
.tg-detail{position:absolute;right:0;top:0;bottom:0;z-index:6;max-width:86%;min-height:0;display:flex;flex-direction:column;border-left:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-overlay);box-sizing:border-box;}
.tg-detail--float{position:fixed;right:auto;bottom:auto;max-width:none;z-index:70;border:1px solid #0f1115;border-radius:12px;overflow:hidden;box-shadow:0 24px 60px rgb(0 0 0/30%);}
.tg-detail--float .tg-detail__head{cursor:move;user-select:none;}
.tg-detail__grip{position:absolute;right:0;bottom:0;width:18px;height:18px;cursor:nwse-resize;touch-action:none;z-index:2;}
.tg-detail__grip::after{content:'';position:absolute;right:4px;bottom:4px;width:9px;height:9px;border-right:2px solid var(--dsw-alias-border-l2);border-bottom:2px solid var(--dsw-alias-border-l2);border-bottom-right-radius:3px;}
.tg-detail__resize{position:absolute;left:-4px;top:0;bottom:0;width:9px;cursor:col-resize;touch-action:none;border-radius:4px;}
.tg-detail__resize:hover,.tg-detail__resize:focus-visible{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 30%,transparent);outline:none;}
.tg-detail__head{flex:none;display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:0.5px solid var(--dsw-alias-border-l1);}
.tg-detail__title{font-size:12px;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.tg-detail__body{flex:1;min-height:0;overflow:auto;padding:10px 12px 16px;display:flex;flex-direction:column;gap:14px;align-items:stretch;}
.tg-detail__body > .tg-btn{align-self:flex-start;}
.tg-section{display:flex;flex-direction:column;gap:4px;}
.tg-section__label{font-size:11px;font-weight:700;color:var(--dsw-alias-label-primary);letter-spacing:.02em;}
.tg-text{font-size:12.5px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border:0.5px solid #0f1115;border-radius:8px;padding:8px 10px;}
.tg-pre{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border:0.5px solid #0f1115;border-radius:8px;padding:7px 9px;max-height:240px;overflow:auto;user-select:text;}
.tg-md{display:flex;flex-direction:column;gap:6px;font-size:12.5px;line-height:1.65;overflow-wrap:anywhere;user-select:text;background:var(--dsw-alias-bg-layer-2);border:0.5px solid #0f1115;border-radius:8px;padding:8px 10px;}
.tg-md__p{margin:0;}
.tg-md__h{margin:2px 0 0;font-weight:700;line-height:1.4;}
h3.tg-md__h{font-size:14px;}
h4.tg-md__h{font-size:13.5px;}
h5.tg-md__h,h6.tg-md__h{font-size:12.5px;}
.tg-md__list{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:2px;}
.tg-md__li{margin:0;}
.tg-md__code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;background:var(--dsw-alias-bg-layer-1);border:0.5px solid var(--dsw-alias-border-l1);border-radius:4px;padding:0 3px;}
.tg-md__pre{margin:0;max-height:240px;overflow:auto;background:var(--dsw-alias-bg-layer-1);border:0.5px solid #0f1115;border-radius:8px;padding:7px 9px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:1.55;white-space:pre-wrap;}
.tg-md__quote{margin:0;padding-left:10px;border-left:2px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);}
.tg-md__hr{border:0;border-top:0.5px solid var(--dsw-alias-border-l2);margin:2px 0;}
.tg-md__a{color:var(--dsw-alias-brand-primary);text-decoration:none;}
.tg-md__a:hover{text-decoration:underline;}
.tg-meta{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:11px;color:var(--dsw-alias-label-secondary);border-top:0.5px solid var(--dsw-alias-border-l1);padding-top:8px;}
.tg-empty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;text-align:center;color:var(--dsw-alias-label-secondary);}
.tg-empty__icon{color:var(--dsw-alias-label-secondary);opacity:.7;}
.tg-empty__icon .tg-glyph{width:30px;height:30px;}
.tg-empty__title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);}
.tg-empty__body{font-size:12px;max-width:380px;line-height:1.6;}
@media (max-width:860px){
}
.tg-attr-line{margin-top:auto;display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:15px;line-height:22px;flex:none;white-space:nowrap;}
.tg-attr-line__label{flex:none;color:var(--dsw-alias-label-secondary);letter-spacing:.02em;}
.tg-attr-item{display:inline-flex;align-items:center;gap:1px;min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-label-secondary);flex:none;}
.tg-attr-item__name{color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;}
.tg-attr-item__eq{opacity:.55;}
.tg-attr-item__state{color:var(--dsw-alias-state-idle-primary);}
.tg-attr-item__state--ok{color:var(--dsw-alias-state-success-primary);}
.tg-attr-item__state--error{color:var(--dsw-alias-state-error-primary);}
.tg-attr-item__state--running{color:var(--dsw-alias-state-business-primary);}
.tg-attr-item--more{font-family:inherit;color:var(--dsw-alias-label-secondary);}
.tg-attrs{display:flex;flex-direction:column;gap:2px;border:0.5px solid #0f1115;border-radius:8px;padding:6px 8px;background:var(--dsw-alias-bg-layer-2);}
.tg-attrs__row{display:flex;gap:8px;align-items:flex-start;min-width:0;font-size:11px;line-height:16px;}
.tg-attrs__key{flex:none;width:68px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.tg-attrs__value{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;user-select:text;}
.tg-attrs__value--mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-primary);}
.tg-direction{display:flex;align-items:center;gap:6px;min-width:0;font-size:16px;color:var(--tg-accent,var(--dsw-alias-brand-primary));}
.tg-direction__arrow{flex:none;opacity:.75;}
.tg-direction__text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500;}
.tg-node .tg-row__text{min-height:22px;}
.tg-node .tg-clamp-2{min-height:44px;}
.tg-node .tg-clamp-3{min-height:66px;}
.tg-edge--lane{stroke-dasharray:3 4;}
.tg-cluster{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;border-radius:14px;border:0.5px dashed var(--dsw-alias-border-l2);background:color-mix(in srgb,var(--tg-accent,var(--dsw-alias-label-secondary)) 7%,var(--dsw-alias-bg-layer-2));padding:8px 10px;gap:6px;}
.tg-cluster__head{display:flex;align-items:center;gap:6px;min-width:0;flex:none;}
.tg-cluster__title{font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:220px;}
.tg-cluster__mode{font-size:10px;line-height:15px;padding:0 5px;border-radius:3px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);border:0.5px solid var(--dsw-alias-border-l1);flex:none;}
.tg-cluster__body{flex:1;min-height:0;display:flex;gap:8px;min-width:0;}
.tg-mini{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:3px;background:var(--dsw-alias-bg-layer-1);border:0.5px solid var(--dsw-alias-border-l1);border-radius:8px;padding:6px 8px;overflow:hidden;}
.tg-mini__text{font-size:11px;line-height:15px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;user-select:text;}
.tg-mini__text--empty{color:var(--dsw-alias-label-secondary);font-style:italic;}
.tg-clamp-3{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;}
.tg-btn--tiny{height:18px;padding:0 6px;font-size:10.5px;flex:none;}
.tg-btn--wide{align-self:stretch;justify-content:flex-start;}

/* ---------------------------------------------------------------- */
/* glass canvas: light, translucent cards over a soft grid            */
/* ---------------------------------------------------------------- */
.tg-stage{
  --tg-glass:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 74%,transparent);
  --tg-glass-strong:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 90%,transparent);
  --tg-hair:color-mix(in srgb,var(--dsw-alias-border-l2) 65%,transparent);
  background:var(--dsw-alias-bg-base);
  background-image:
    radial-gradient(820px 380px at 16% 0%,color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent),transparent 70%),
    radial-gradient(720px 340px at 86% 100%,color-mix(in srgb,var(--dsw-alias-state-business-primary) 7%,transparent),transparent 72%),
    linear-gradient(color-mix(in srgb,var(--dsw-alias-border-l2) 24%,transparent) 1px,transparent 1px),
    linear-gradient(90deg,color-mix(in srgb,var(--dsw-alias-border-l2) 24%,transparent) 1px,transparent 1px);
  background-size:auto,auto,24px 24px,24px 24px;
}
.tg-edge{stroke-width:1.9;opacity:1;stroke:color-mix(in srgb,var(--dsw-alias-label-primary) 66%,transparent);filter:drop-shadow(0 1px 2px rgb(20 30 50/14%));}
.tg-edge--active{stroke-width:2.8;opacity:1;filter:drop-shadow(0 0 5px color-mix(in srgb,var(--dsw-alias-brand-primary) 50%,transparent));}
.tg-edge--dim{opacity:.32;}
.tg-edge--live{opacity:1;}
.tg-arrow{fill:color-mix(in srgb,var(--dsw-alias-label-primary) 70%,transparent);}
.tg-edge-label{background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 88%,transparent);border:0.5px solid var(--tg-hair);color:var(--dsw-alias-label-secondary);}
.tg-node{
  background:color-mix(in srgb,var(--tg-tint,#ffffff) 72%,transparent);
  border:1px solid var(--tg-hair);
  box-shadow:none;
}
.tg-node::before{box-shadow:none;}
.tg-node:hover{border-color:color-mix(in srgb,var(--tg-accent,#247bbf) 55%,var(--dsw-alias-border-l2));box-shadow:none;}
.tg-node--selected{border-color:var(--tg-accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--tg-accent) 45%,transparent);}
.tg-chip{background:color-mix(in srgb,var(--tg-accent) 13%,transparent);color:color-mix(in srgb,var(--tg-accent) 72%,var(--dsw-alias-label-primary) 28%);border:0.5px solid color-mix(in srgb,var(--tg-accent) 26%,transparent);}
.tg-direction{color:var(--tg-accent);}
.tg-direction__text{font-weight:600;}
.tg-cluster{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 6%,transparent);border:0.5px dashed color-mix(in srgb,var(--dsw-alias-state-warn-primary) 32%,transparent);box-shadow:none;}
.tg-mini{background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 82%,transparent);border:0.5px solid var(--tg-hair);}

/* ---------------------------------------------------------------- */
/* outline view: one node per row, children indented, flush left      */
/* ---------------------------------------------------------------- */
.tg-modes{display:inline-flex;gap:2px;padding:2px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;flex:none;}
.tg-mode{height:20px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;cursor:pointer;}
.tg-mode--active{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}
.tg-mode:focus-visible{outline:1px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.tg-main{overflow:hidden;}
.tg-stage{position:absolute;inset:0;}
.tg-stage--outline{display:block;overflow-y:auto;overflow-x:hidden;padding:10px 12px 120px;cursor:auto;background-image:none;}
.tg-outline{display:flex;flex-direction:column;gap:10px;min-width:0;}
.tg-item{display:flex;flex-direction:column;gap:5px;min-width:0;}
.tg-roww{display:flex;flex-direction:column;gap:4px;min-width:0;background:color-mix(in srgb,var(--tg-tint,#ffffff) 72%,transparent);border:1px solid var(--tg-hair);border-radius:10px;padding:7px 11px;cursor:pointer;}
.tg-roww--selected{border-color:var(--tg-accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--tg-accent) 35%,transparent);}
.tg-roww__head{display:flex;align-items:center;gap:8px;min-width:0;}
.tg-caret{flex:none;width:18px;height:18px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1;cursor:pointer;}
.tg-caret:hover{background:var(--dsw-alias-interactive-bg-hover);}
.tg-caret--empty{visibility:hidden;display:inline-block;}
.tg-roww__title{font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:none;}
.tg-roww__goal{font-size:12.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1 1 auto;}
.tg-roww__status{margin-left:auto;flex:none;font-size:11px;color:var(--dsw-alias-label-secondary);display:inline-flex;align-items:center;gap:4px;}
.tg-roww__body{display:flex;gap:8px;min-width:0;padding-left:26px;font-size:13px;line-height:1.55;}
.tg-roww__label{flex:none;width:26px;color:var(--dsw-alias-label-secondary);font-size:10.5px;padding-top:2px;}
.tg-roww__text{min-width:0;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;color:var(--dsw-alias-label-primary);}
.tg-roww__dir{display:flex;gap:6px;min-width:0;padding-left:26px;font-size:12px;color:var(--tg-accent);}
.tg-roww__dirtext{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;}
.tg-kids{display:flex;flex-direction:column;gap:4px;margin-left:16px;padding-left:12px;border-left:1px solid var(--tg-hair);}
.tg-leaf{display:flex;align-items:baseline;gap:8px;min-width:0;padding:3px 8px;border-radius:7px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 62%,transparent);border:0.5px solid var(--tg-hair);font-size:12px;}
.tg-leaf--agent{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 6%,transparent);border-style:dashed;}
.tg-leaf--sub{margin-left:20px;font-size:11.5px;}
.tg-leaf__badge{flex:none;font-size:10px;letter-spacing:.02em;color:var(--dsw-alias-label-secondary);text-transform:uppercase;}
.tg-leaf__name{flex:none;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;color:var(--dsw-alias-label-primary);}
.tg-leaf__mode{flex:none;font-size:10px;color:var(--dsw-alias-label-secondary);}
.tg-leaf__state{flex:none;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-secondary);}
.tg-leaf__state--ok{color:var(--dsw-alias-state-success-primary);}
.tg-leaf__state--error{color:var(--dsw-alias-state-error-primary);}
.tg-leaf__state--running{color:var(--dsw-alias-state-business-primary);}
.tg-leaf__text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);}
.tg-leaf__text--wrap{white-space:normal;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;}
.tg-details{border:0.5px solid var(--tg-hair);border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 55%,transparent);padding:2px 9px;min-width:0;}
.tg-details__summary{display:flex;align-items:center;gap:8px;padding:2px 0;font-size:11.5px;color:var(--dsw-alias-label-secondary);cursor:pointer;list-style:none;}
.tg-details__summary::-webkit-details-marker{display:none;}
.tg-details__summary::before{content:'▸';font-size:10px;color:var(--dsw-alias-label-secondary);}
.tg-details[open]>.tg-details__summary::before{content:'▾';}
.tg-details__note{font-size:10.5px;opacity:.75;}
.tg-details__hint{font-size:10.5px;color:var(--dsw-alias-label-secondary);opacity:.85;padding-bottom:2px;}
.tg-details__body{display:flex;flex-direction:column;gap:6px;padding:4px 0 6px;}
.tg-msg{display:flex;gap:8px;min-width:0;font-size:11.5px;line-height:1.5;}
.tg-msg__role{flex:none;width:64px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10.5px;color:var(--dsw-alias-label-secondary);text-transform:uppercase;}
.tg-msg__text--block{max-height:180px;flex:1 1 auto;}
.tg-msg__text{min-width:0;max-height:140px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);}
/* ---------------------------------------------------------------- */
/* context view: each request split into its clickable input parts     */
/* ---------------------------------------------------------------- */
.tg-stage--context{display:block;overflow:auto;padding:10px 12px 120px;cursor:auto;background-image:none;}
.tg-outline--context{gap:12px;}
.tg-ctx__hint{font-size:11px;color:var(--dsw-alias-label-secondary);padding-bottom:2px;}
.tg-ctx__req{display:flex;align-items:center;gap:8px;min-width:0;padding:2px 2px 0;}
.tg-ctx__reqtitle{flex:none;font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary);}
.tg-ctx__reqmeta{flex:none;font-size:10.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;}
.tg-ctx__rows{display:flex;flex-direction:column;gap:3px;margin-left:14px;padding-left:12px;border-left:1px solid var(--tg-hair);}
.tg-block{display:flex;align-items:baseline;gap:8px;min-width:0;width:100%;box-sizing:border-box;text-align:left;padding:3px 8px;border-radius:7px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 58%,transparent);border:0.5px solid var(--tg-hair);font:inherit;font-size:11.5px;line-height:1.5;cursor:pointer;color:var(--dsw-alias-label-primary);}
.tg-block:hover{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,var(--tg-hair));}
.tg-block:focus-visible{outline:1px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px;}
.tg-block--active{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 1px color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,transparent);}
.tg-block__turn{flex:none;padding:0 5px;border-radius:3px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);color:var(--dsw-alias-label-secondary);font-size:10px;font-variant-numeric:tabular-nums;}
.tg-block__turn--harness{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent);color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 85%,var(--dsw-alias-label-primary) 15%);}
.tg-block__step{flex:none;padding:0 5px;border-radius:3px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:color-mix(in srgb,var(--dsw-alias-brand-primary) 80%,var(--dsw-alias-label-primary) 20%);font-size:10px;font-variant-numeric:tabular-nums;}
.tg-block__role{flex:none;width:66px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10.5px;color:var(--dsw-alias-label-secondary);text-transform:uppercase;}
.tg-block__text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);}
.tg-block--harness{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 7%,transparent);}
.tg-block--harness .tg-block__role{color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 80%,var(--dsw-alias-label-primary) 20%);}
.tg-block--out{background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 64%,transparent);}
.tg-block--out .tg-block__turn{flex:none;padding:0 5px;border-radius:3px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);color:var(--dsw-alias-label-secondary);font-size:10px;font-variant-numeric:tabular-nums;}
.tg-block__turn--harness{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent);color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 85%,var(--dsw-alias-label-primary) 15%);}
.tg-block__step{flex:none;padding:0 5px;border-radius:3px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:color-mix(in srgb,var(--dsw-alias-brand-primary) 80%,var(--dsw-alias-label-primary) 20%);font-size:10px;font-variant-numeric:tabular-nums;}
.tg-block__role{color:var(--dsw-alias-state-business-primary);}
/* ---------------------------------------------------------------- */
/* concepts view: the vocabulary this plugin speaks in                 */
/* ---------------------------------------------------------------- */
.tg-stage--concepts{display:block;overflow-y:auto;padding:14px 16px 120px;cursor:auto;background-image:none;}
.tg-concepts{max-width:860px;display:flex;flex-direction:column;gap:10px;}
.tg-concepts__intro{margin:0;font-size:13px;line-height:1.65;color:var(--dsw-alias-label-primary);}
.tg-concepts__rows{display:flex;flex-direction:column;gap:6px;}
.tg-concept{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border-radius:9px;border:0.5px solid var(--tg-hair);background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 62%,transparent);}
.tg-concept__name{font-size:12.5px;font-weight:700;color:var(--dsw-alias-label-primary);}
.tg-concept__def{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);}
.tg-concept__ui{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);opacity:.85;}
.tg-concepts__h{margin:6px 0 0;font-size:13px;font-weight:700;color:var(--dsw-alias-label-primary);}
.tg-concepts__p{margin:0;font-size:12.5px;line-height:1.65;color:var(--dsw-alias-label-secondary);}
.tg-ctx__groups{display:flex;flex-direction:column;gap:8px;}
.tg-ctx__group{display:flex;flex-direction:column;gap:3px;min-width:0;}
.tg-ctx__grouplabel{font-size:10.5px;letter-spacing:.02em;color:var(--dsw-alias-label-secondary);padding-left:2px;}

`

    /* ------------------------------------------------------------------ */
    /* plugin                                                             */
    /* ------------------------------------------------------------------ */

    /** Read the parent Session's direct-child catalog; absent until it is ready. */
    function readCatalog(ctx, sessionId) {
      try {
        const sessions = ctx.sessions
        if (!sessions || !sessions.list) return EMPTY_CATALOG
        const state = sessions.list.getSnapshot()
        const row = state && state.projectionsBySession
          ? state.projectionsBySession[sessionId]
          : undefined
        if (!row || row.state !== 'ready') return EMPTY_CATALOG
        const entries = row.values && row.values.subagentCatalog
        return Array.isArray(entries) ? entries : EMPTY_CATALOG
      } catch {
        return EMPTY_CATALOG
      }
    }

    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, DICTS), 'think-graph: dictionaries')

      ctx.effect(() => {
        if (typeof document === 'undefined') return () => {}
        const element = document.createElement('style')
        element.setAttribute('data-dsh-think-graph', '')
        element.textContent = CSS
        document.head.append(element)
        return () => {
          element.remove()
        }
      }, 'think-graph: styles')

      // One counter lets mounted views re-derive their copy after a language
      // switch without re-registering the slot.
      let version = 0
      const listeners = new Set()
      const localeVersion = {
        getSnapshot: () => version,
        subscribe: listener => {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
      }
      ctx.effect(
        () =>
          ctx.locale.subscribe(() => {
            version += 1
            for (const listener of listeners) listener()
          }),
        'think-graph: locale version',
      )

      ctx.slots.inject('conversation.view', () =>
        ctx.slots.register(
          {
            name: 'conversation.view',
            id: 'think-graph',
            // Bumped alongside a bundle revision so a live page can be checked
            // for freshness through Slot inspection (order 64 = this build).
            order: 64,
            locale: NS,
            label: () => t('view.label'),
            inject: sessionId => {
              try {
                if (ctx.sessions && typeof ctx.sessions.refreshProjections === 'function') {
                  Promise.resolve(ctx.sessions.refreshProjections(sessionId)).catch(() => {})
                }
              } catch {
                /* the catalog is optional */
              }
              return {
                hooks: {
                  localeVersion,
                  subagentCatalog: {
                    getSnapshot: () => readCatalog(ctx, sessionId),
                    subscribe: listener => {
                      try {
                        return ctx.sessions.list.subscribe(listener)
                      } catch {
                        return () => {}
                      }
                    },
                  },
                },
                loadOlder: async () => {
                  let binding
                  try {
                    binding = ctx.sessions.binding(sessionId)
                  } catch {
                    binding = undefined
                  }
                  const session = binding && binding.session
                  if (!session || typeof session.loadOlder !== 'function') return false
                  await session.loadOlder()
                  return true
                },
                openSubagent: childId => {
                  try {
                    const address = typeof ctx.sessions.subagentAddress === 'function'
                      ? ctx.sessions.subagentAddress(childId)
                      : undefined
                    if (address !== undefined && ctx.uiWorkspace) {
                      ctx.uiWorkspace.openSession(address)
                    }
                  } catch {
                    /* navigation is best effort */
                  }
                },
              }
            },
          },
          GraphView,
        ),
      )
    }

    return { inject: ['slots', 'locale', 'sessions', 'uiWorkspace'], apply }
  },
})
