import OpenAI from "openai";

export const explain = (error: unknown, baseURL: string, model: string) => {
	if (error instanceof OpenAI.APIError && error.status !== undefined) {
		const { status, message } = error;
		if (status === 401 || status === 403) return `Key rejected (${status}). Check OPENAI_API_KEY in .env`;
		if (status === 404) return `This endpoint does not serve "${model}" (404). Run: qa-cli models`;
		if (status === 413) return "Prompt too large (413). Lower MAX_CONTEXT_TOKENS in .env";
		if (status === 429) return "Rate limited (429). Retry shortly.";
		if (status >= 500) return `Upstream error (${status}). Retry shortly.`;
		return `API error ${status}: ${message}`;
	}
	if (error instanceof OpenAI.APIConnectionError) {
		return `Cannot reach ${baseURL} — is the Pritunl VPN connected and NordVPN disconnected?`;
	}
	return error instanceof Error ? error.message : String(error);
};
