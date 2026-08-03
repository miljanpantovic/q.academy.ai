import { appendFile, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fmt, usd } from "./format.js";

const LOG = "cost-log.jsonl";

export type CostRecord = {
	ts: string;
	repo: string;
	model: string;
	question: string;
	inputTokens: number;
	outputTokens: number;
	totalTokens: number;
	costUsd: number | null;
	usage: "reported" | "estimated";
	durationMs: number;
};

export const showCost = async () => {
	let raw = "";
	try {
		raw = await readFile(LOG, "utf8");
	} catch {
		console.log("\n  No queries logged yet.\n");
		return;
	}

	const rows: CostRecord[] = [];
	for (const line of raw.split("\n")) {
		if (line.trim() === "") continue;
		try {
			rows.push(JSON.parse(line));
		} catch {
			continue;
		}
	}

	if (rows.length === 0) {
		console.log("\n  No queries logged yet.\n");
		return;
	}

	const spend = rows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0);
	const total = rows.reduce((sum, row) => sum + row.totalTokens, 0);
	console.log(
		`\n  ${fmt(rows.length)} queries | ${fmt(total)} tokens | ${usd(spend)} total | ${usd(spend / rows.length)} per query\n`,
	);
};

export const logQuery = async (record: CostRecord) => {
	try {
		await appendFile(LOG, `${JSON.stringify(record)}\n`, "utf8");
	} catch {
		console.log(`  Warning: could not write ${resolve(LOG)}\n`);
	}
};
