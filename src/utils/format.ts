export const tok = (text: string) => Math.ceil(text.length / 4);

export const fmt = (n: number) => n.toLocaleString("en-US");

export const usd = (n: number | null) => (n === null ? "cost unknown" : `$${n.toFixed(4)}`);
