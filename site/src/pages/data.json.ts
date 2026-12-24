import { data } from "../lib/data";

/** The approved data, for the chat and the evidence slip. */
export const GET = () => new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
