import { evidence } from "../lib/graph";

export const GET = () => new Response(JSON.stringify(evidence));
