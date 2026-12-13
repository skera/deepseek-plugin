# Thinking graph

A Conversation view for the DeepSeek Harness Web GUI that draws one Session as a
layered **operator graph**, in the spirit of a TensorFlow / ONNX graph view.

Open the **Thinking graph** tab next to *Chat* and *Trajectory* in the conversation
header. The view reads the Session's already-loaded Chat snapshot plus its
`subagentCatalog` projection in the page, so there is no Host half, no extra model
request, and nothing leaves the browser.

## One node per round

```
question → round → round ↘
                        round ← round ← round
                        answer
```

The chain **wraps like a snake** to whatever the visible board can carry: row one
runs left to right, the next row runs right to left under it, and so on. The number
of cards per row is recomputed from the panel width (2–12), so a long Session fills
the panel as a block of rows instead of one endless strip; a wrap connector drops
down the outer edge to join the rows, and each row keeps its turn backgrounds.

Every model round is exactly one node. A round node carries what that round was
doing and where it sent the next round, read top to bottom as
goal → thinking → decision → evidence:

- **goal** – the problem this round is settling, not the action it performs: the
  reasoning's first need/question sentence, else the question its tool calls answer
  ("settle what package.json contains"), else its opening sentence;
- **thinking** – the reasoning text, three lines on the card and complete in the
  inspector, so the judgement is what you see first;
- **direction** (`→`) – the decision this round made for the next one: the next
  round's goal, or "wrap up with the final answer" / "wait for the running step";
- **attr** – the tool calls are the round's *attributes*, exactly like an op's
  `attr` map: `read=ok  grep=ok  bash=error`, with the call's intent as the
  tooltip. The inspector expands each one into an attr table
  (`intent`, `tool`, the call's arguments, `state`) plus the raw result.

Nothing else is a node: a round is the unit of thinking, and its tools are data
about that round rather than steps of their own.

The **question** node opens a turn, the **answer** node closes one, and failed
turns or compactions appear as **error** / **note** leaves. A whole exchange is
framed in its own band, so a multi-turn Session reads left to right.

## Subagents live in a fenced lane

A round that delegates (a `subagent`, `subagent_fork` or `spawn_teammate` call)
gets a **collection** under the round lane: a tinted, dashed box with the agent's
name and mode, its **task** (the prompt it was given) and its **report** (the
result it returned). Collections are separated from the rounds on purpose — they
are the child Session's work, not another round of the parent. **Open subagent**
switches to that child Session, where the same tab visualizes its own rounds.

## Vocabulary

| Term | Meaning |
|---|---|
| **Session** | One chat: one session id, one append-only log, one model context. |
| **Turn** | One user-initiated exchange (`turn/start` → `turn/end`). The turn picker lists these as *第 N 轮*. |
| **Step** | One model request/response (`step/start` → `step/end`) — one ReAct iteration. A graph/outline node is one step (*第 N 步*). |
| **Tool call** | A tool execution inside a step; shown as the step node's `attr`. |
| **Subagent** | A child Session spawned by a tool call. |
| **Compaction** | A boundary where older messages are replaced by a summary. |

ReAct loops between steps; turns group steps under one user request.

## Two views

The toolbar switches between two presentations of the same data:

- **Outline** (default) — one node per row, flush left; a round's tool calls and
  subagent collections hang beneath it as indented children (a consistent 14px per
  level), collapsible with the caret. This is the honest shape of a Session: serial.
- **Graph** — the layered operator graph with ribbon wires, panning and zoom.

Both share the turn picker, the inspector, the budget and history loading.

## Interactions

- The toolbar's **Thinking graph / Turn** picker shows one conversation turn at a
  time and defaults to the first one, so a long Session never floods the board.
- The canvas is light and airy: translucent frosted cards floating over a soft
  grid, per-kind accent edges on every card, and gradient ribbon wires — straight
  between cards of one row, sweeping outward when the chain wraps to the next row;
  the wires carrying the selected chain thicken and glow, and the wire feeding a
  running round flows.
- Click a node for the full goal, thinking, the chosen direction, and every tool
  call as an attr table, plus two collapsible blocks at the bottom: the rebuilt
  conversation input for that round, and — separately — the harness-supplied part
  (system prompt and injected context) that is sent with the request but is not
  part of the visible conversation. The inspector overlays the board, so opening it never
  re-wraps the rows or moves a node; close it with × or Escape. Its section titles
  are bold and its content boxes are dark panels with light monospace text.
- **Fit** (the default after every change) sizes the block to about **70% of the
  board** — a 15% margin on every side — upscaling a short block to roughly 1:1 and
  downscaling a long one; the panel resizing re-wraps and re-fits.
- Drag or scroll to pan, ⌘/Ctrl + wheel to zoom. Panning is bounded: a block that
  fits stays centred and cannot be dragged away, and a block larger than the board
  stops at its own edge instead of scrolling into empty space.
- A Session with loaded older history offers **Load older history**.
- Above 400 nodes the view keeps the most recent 400 for speed and offers
  *Show every node*.

## Limits

- The view draws the window the Session has loaded; older turns load only when you
  press *Load older history*.
- Goals and directions are derived from the recorded reasoning text; when a round
  has no reasoning the goal falls back to the tools it called.
- Subagent collections show what the parent Session recorded (task and report);
  the child's own rounds are in its Session, reachable through *Open subagent*.
- No Session data is sent anywhere; the plugin registers one `conversation.view`
  entry and one stylesheet, both removed when the plugin is disabled.
