import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PRICES: Record<string, [number, number]> = {
	"claude-fable-5": [10, 50],
	"claude-opus-5": [5, 25],
	"claude-opus-4-8": [5, 25],
	"claude-sonnet-5": [3, 15],
	"claude-sonnet-4-6": [3, 15],
	"claude-haiku-4-5": [1, 5],
};

export const env = (key: string, fallback = "") => process.env[key]?.trim() || fallback;

export const loadEnv = () => {
	const here = dirname(fileURLToPath(import.meta.url));
	for (const path of [join(process.cwd(), ".env"), join(here, "..", "..", ".env")]) {
		try {
			process.loadEnvFile(path);
			return;
		} catch {}
	}
};

export const priceFor = (model: string): [number, number] | null => {
	const input = Number(env("PRICE_INPUT_PER_MTOK"));
	const output = Number(env("PRICE_OUTPUT_PER_MTOK"));
	if (input > 0 && output > 0) return [input, output];
	const id = model
		.toLowerCase()
		.split("/")
		.pop()!
		.replace(/^anthropic\./, "");
	return PRICES[id] ?? null;
};
