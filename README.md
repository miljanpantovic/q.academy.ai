# qa-cli

A CLI that answers natural-language questions about a codebase. Streams the answer as it is generated, keeps conversation context across turns, and logs the exact token count and cost of every query.

Week 1 deliverable: LLM Fundamentals & API Fluency.

## Requirements met

| Requirement | Where |
|---|---|
| Multi-turn conversation | `turns` array is resent with every request; the API is stateless |
| Streaming output | `stream: true`, deltas written to stdout as they arrive |
| Error handling | every API call is wrapped; failures print a message and return to the prompt |
| Token counting and cost logging | printed after each answer, appended to `cost-log.jsonl` |

## Layout

```
src/index.ts          CLI entry: arg handling, the REPL, the streaming request
src/utils/config.ts   .env loading, env reads, model price table
src/utils/repo.ts     directory walk and the token-budgeted context pack
src/utils/cost.ts     cost log write and the /cost summary
src/utils/format.ts   token estimate, number and currency formatting
src/utils/errors.ts   API error to human-readable message
```

Everything outside `openai` is Node's standard library — `node:fs/promises`, `node:path`, `node:readline/promises`, `node:url`. Nothing else to install.

## Setup

```bash
npm install
cp .env.example .env
```

Fill in `.env`:

```
OPENAI_BASE_URL=http://your-endpoint-host:port
OPENAI_API_KEY=sk-...
MODEL=
MAX_CONTEXT_TOKENS=120000
```

`.env` is gitignored. `.env.example` is committed as the template.

Env vars load via Node's built-in `process.loadEnvFile()` — no `dotenv`, no `cross-env`. (`cross-env` solves a different problem: setting variables for npm scripts across platforms. It does not read `.env` files.)

The endpoint is on the company network, so connect the VPN first. If NordVPN is running, disconnect it — it holds the default route and shadows `192.168.20.x`.

Discover which models the endpoint serves, then put one in `MODEL`:

```bash
npm run dev -- models
```

## Usage

```bash
npm run dev -- ../some-repo     # start a session over a repository
npm run dev -- .                # the current directory
npm run dev -- models           # list available model ids
npm run dev -- cost             # totals from the cost log
```

In-session commands: `/cost`, `/exit`.

Type `/` and press Enter to list them. Type `/` then Tab to complete — `/c` + Tab fills in `/cost`. Anything starting with `/` that isn't a command prints the list instead of being sent to the model.

### Global command

To run it from anywhere as `qa-cli` instead of `npm run dev --`:

```bash
npm run build
npm link
```

Then from any directory:

```bash
qa-cli .
qa-cli ../some-repo
qa-cli models
qa-cli cost
```

`.env` is looked up in the current directory first, then in the project root, so the global command still finds your config when run from elsewhere. Remove the link with `npm unlink -g qa-cli`.

```
repo    C:\code\some-repo
model   claude-sonnet-5 @ http://192.168.20.70:7688
context 214 of 1,183 files, ~118,402 of 120,000 tokens
pricing $3/$15 per MTok

Ask a question. /cost for totals, /exit to quit.

you > where is authentication handled?

Authentication lives in src/auth/session.ts:42 ...

  in 118,655 | out 288 | total 118,943 | $0.0399 | 3.4s
```

Build to plain JS if you want it without `tsx`:

```bash
npm run build && npm start -- ../some-repo
```

## How the repository gets into context

The model cannot see your files, so on startup the repo is packed into the system message:

1. Walk the directory, skipping `.git`, `node_modules`, build output, caches, binaries, lockfiles, and anything matching `.env` / `*.pem` / `*.key` so secrets are never sent.
2. Skip files over 200 KB.
3. Sort smallest-first and add files until `MAX_CONTEXT_TOKENS` is reached.
4. Always include the **full file tree** — every path, even for files whose contents did not fit.

Step 4 is what stops the model inventing answers about files it never saw. It is told explicitly that the tree is complete but the contents are partial, so it will say "that file was not loaded" instead of guessing.

## Show-and-tell answers

**How context window limits affect the tool.** The packed repo is the dominant cost in every request. It sits in the system message and is resent on every turn, because the Messages API is stateless. A 118k-token pack means every question costs ~118k input tokens regardless of how short the question is. Lower `MAX_CONTEXT_TOKENS` and each query gets cheaper but the model sees less code.

**What happens when the codebase is too large for context.** Files are dropped whole, never truncated mid-file — a half-file is worse than no file, because the model cannot tell it is reading a fragment. Drops are visible in the header (`214 of 1,183 files`). Because the file tree is always complete, a dropped file is still *known* to exist. Scaling past this needs a different retrieval strategy: embeddings-based search, or giving the model `read_file` / `grep` tools so it fetches only what a given question needs instead of pre-loading everything.

**Cost per query.** Token counts come from the API's own `usage` payload, requested via `stream_options: { include_usage: true }` — not estimated. Cost is `input/1e6 * inputPrice + output/1e6 * outputPrice`, with prices from a built-in per-MTok table keyed by model id. Two caveats:

- If the endpoint does not return `usage`, the line is marked `estimated` and falls back to a `chars / 4` approximation. That heuristic is also what the packer uses for its budget, since it must estimate before any request exists.
- If the endpoint exposes a model alias not in the price table, pricing shows `unknown`. Set `PRICE_INPUT_PER_MTOK` and `PRICE_OUTPUT_PER_MTOK` to override rather than have the tool invent a number.

Later turns cost more than earlier ones: conversation history grows and is resent each time, on top of the fixed repo pack.

## Cost log

One JSON object per query, appended to `cost-log.jsonl` in whatever directory you ran the command from. No configuration.

```json
{"ts":"2026-08-03T12:41:07.881Z","repo":"C:\\code\\some-repo","model":"claude-sonnet-5","question":"where is authentication handled?","inputTokens":118655,"outputTokens":288,"totalTokens":118943,"costUsd":0.039916,"usage":"reported","durationMs":3411}
```

The file is committed as the sample cost log. It records the questions asked — check it before pushing if you pointed the tool at anything sensitive.

## Provider note

The endpoint is OpenAI-compatible (`POST /chat/completions`), so this uses the official `openai` SDK. The brief says "the Anthropic API", which strictly means Anthropic's own `POST /v1/messages` shape. If the proxy also exposes `/v1/messages` — LiteLLM commonly does — switching is contained: swap `openai` for `@anthropic-ai/sdk`, `chat.completions.create` for `messages.create`, and read `usage.input_tokens` / `usage.output_tokens` instead of `prompt_tokens` / `completion_tokens`. The token and cost accounting is unchanged either way.

## Errors handled

| Condition | Behaviour |
|---|---|
| Endpoint unreachable | names the VPN as the likely cause |
| 401 / 403 | key rejected |
| 404 | model not served, suggests `models` |
| 413 | prompt too large, suggests lowering `MAX_CONTEXT_TOKENS` |
| 429 | rate limited |
| 5xx | upstream error |

All of these return to the prompt; the session stays alive.
