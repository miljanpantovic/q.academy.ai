import { readFile, readdir, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { tok } from "./format.js";

const SKIP =
	/(^|\/)(\.git|node_modules|vendor|dist|build|out|target|\.next|\.turbo|\.cache|coverage|\.venv|venv|__pycache__|\.idea|\.vscode|\.claude)(\/|$)/;
const SECRET = /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|pfx))$/;
const BINARY =
	/\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|tar|gz|tgz|7z|rar|mp3|mp4|mov|avi|webm|wav|woff2?|ttf|otf|eot|exe|dll|so|dylib|bin|wasm|pyc|class|jar|db|sqlite3?|lock|map)$|\.min\.(js|css)$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|go\.sum)$/i;

const MAX_FILE_BYTES = 200_000;

const collect = async (dir: string, root: string, found: string[]) => {
	let entries;
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return found;
	}
	for (const entry of entries) {
		const path = join(dir, entry.name);
		const rel = relative(root, path).split("\\").join("/");
		if (entry.isSymbolicLink() || SKIP.test(rel) || SECRET.test(rel)) continue;
		if (entry.isDirectory()) await collect(path, root, found);
		else if (entry.isFile() && !BINARY.test(rel)) found.push(rel);
	}
	return found;
};

export const packRepo = async (target: string, budget: number) => {
	const root = resolve(target);
	const info = await stat(root);
	if (!info.isDirectory()) throw new Error(`Not a directory: ${root}`);

	const paths = (await collect(root, root, [])).sort();
	const sized: Array<{ path: string; size: number }> = [];
	for (const path of paths) {
		const file = await stat(join(root, path));
		if (file.size <= MAX_FILE_BYTES) sized.push({ path, size: file.size });
	}
	sized.sort((a, b) => a.size - b.size);

	const tree = paths.join("\n");
	const chunks: string[] = [];
	let used = tok(tree) + 2_000;

	for (const { path } of sized) {
		let body: string;
		try {
			body = await readFile(join(root, path), "utf8");
		} catch {
			continue;
		}
		if (body.includes("\0")) continue;
		const chunk = `===== ${path} =====\n${body}\n`;
		if (used + tok(chunk) > budget) break;
		used += tok(chunk);
		chunks.push(chunk);
	}

	const system = [
		"You answer questions about the repository below, using only the material provided.",
		"Cite file paths and line numbers like src/foo.ts:42.",
		"FILE TREE lists every text file. FILE CONTENTS holds only the subset that fit the context budget.",
		"If a file is in the tree but not in the contents, say it was not loaded instead of guessing.",
		"If the answer is not in the material, say so.",
		"",
		`Repository: ${root}`,
		"",
		`===== FILE TREE (${paths.length} files) =====`,
		tree,
		"",
		`===== FILE CONTENTS (${chunks.length} of ${paths.length} files) =====`,
		chunks.join("\n"),
	].join("\n");

	return { root, system, total: paths.length, loaded: chunks.length, used };
};
