#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import OpenAI from "openai";
import { env, loadEnv, priceFor } from "./utils/config.js";
import { logQuery, showCost } from "./utils/cost.js";
import { explain } from "./utils/errors.js";
import { fmt, tok, usd } from "./utils/format.js";
import { packRepo } from "./utils/repo.js";

type Turn = { role: "system" | "user" | "assistant"; content: string };

const COMMANDS = ["/cost", "/exit", "/quit"];

const complete = (line: string): [string[], string] =>
	line.startsWith("/") ? [COMMANDS.filter((command) => command.startsWith(line)), line] : [[], line];

const run = async () => {
	loadEnv();

	const target = process.argv[2] ?? ".";
	const baseURL = env("OPENAI_BASE_URL");
	const apiKey = env("OPENAI_API_KEY");
	if (!baseURL || !apiKey) throw new Error("Set OPENAI_BASE_URL and OPENAI_API_KEY in .env (copy .env.example).");

	const client = new OpenAI({ baseURL, apiKey });

	if (target === "cost") {
		await showCost();
		return;
	}

	if (target === "models") {
		const page = await client.models.list();
		const ids = page.data.map((entry) => entry.id).sort();
		console.log(ids.length === 0 ? "(endpoint returned no models)" : ids.join("\n"));
		return;
	}

	const model = env("MODEL");
	if (!model) throw new Error("Set MODEL in .env. Run `qa-cli models` to list what is available.");

	const budget = Number(env("MAX_CONTEXT_TOKENS", "120000"));
	const price = priceFor(model);
	const repo = await packRepo(target, budget);

	console.log(`\nrepo    ${repo.root}`);
	console.log(`model   ${model} @ ${baseURL}`);
	console.log(`context ${repo.loaded} of ${repo.total} files, ~${fmt(repo.used)} of ${fmt(budget)} tokens`);
	console.log(
		`pricing ${price ? `$${price[0]}/$${price[1]} per MTok` : "unknown — set PRICE_INPUT_PER_MTOK and PRICE_OUTPUT_PER_MTOK"}`,
	);
	console.log("\nAsk a question. Type / for commands, or / then Tab to complete.\n");

	const rl = createInterface({ input: process.stdin, output: process.stdout, completer: complete });
	const stop = new AbortController();
	rl.once("close", () => stop.abort());
	const turns: Turn[] = [];

	while (true) {
		let question: string;
		try {
			question = (await rl.question("You: ", { signal: stop.signal })).trim();
		} catch {
			break;
		}

		if (question === "") continue;
		if (question === "/exit" || question === "/quit") break;
		if (question === "/cost") {
			await showCost();
			continue;
		}
		if (question.startsWith("/")) {
			console.log(`\n  ${COMMANDS.join("   ")}\n`);
			continue;
		}

		turns.push({ role: "user", content: question });
		const messages: Turn[] = [{ role: "system", content: repo.system }, ...turns];
		const started = Date.now();
		console.log("");

		let answer = "";
		let usage: { prompt_tokens: number; completion_tokens: number } | undefined;

		try {
			const stream = await client.chat.completions.create({
				model,
				messages,
				stream: true,
				stream_options: { include_usage: true },
			});
			for await (const chunk of stream) {
				const delta = chunk.choices[0]?.delta?.content;
				if (delta) {
					process.stdout.write(delta);
					answer += delta;
				}
				if (chunk.usage) usage = chunk.usage;
			}
		} catch (error) {
			turns.pop();
			console.log(`  ${explain(error, baseURL, model)}\n`);
			continue;
		}

		const inTok = usage?.prompt_tokens ?? tok(messages.map((turn) => turn.content).join("\n"));
		const outTok = usage?.completion_tokens ?? tok(answer);
		const cost = price ? (inTok / 1e6) * price[0] + (outTok / 1e6) * price[1] : null;
		const ms = Date.now() - started;

		console.log(
			`\n\n  in ${fmt(inTok)} | out ${fmt(outTok)} | total ${fmt(inTok + outTok)} | ${usd(cost)} | ${(ms / 1000).toFixed(1)}s${usage ? "" : " | estimated"}\n`,
		);

		if (answer.trim() === "") turns.pop();
		else turns.push({ role: "assistant", content: answer });

		await logQuery({
			ts: new Date().toISOString(),
			repo: repo.root,
			model,
			question,
			inputTokens: inTok,
			outputTokens: outTok,
			totalTokens: inTok + outTok,
			costUsd: cost,
			usage: usage ? "reported" : "estimated",
			durationMs: ms,
		});
	}

	rl.close();
};

try {
	await run();
} catch (error) {
	console.error(`\n${explain(error, env("OPENAI_BASE_URL", "(unset)"), env("MODEL", "(unset)"))}`);
	process.exit(1);
}
