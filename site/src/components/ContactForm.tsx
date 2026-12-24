import { useState, type SubmitEvent } from "react";

export default function ContactForm({ endpoint }: { endpoint: string }) {
  const [state, setState] = useState<"ready" | "sending" | "sent" | "failed">("ready");

  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setState("sending");
    try {
      const reply = await fetch(endpoint, { method: "POST", body: new FormData(form), headers: { Accept: "application/json" } });
      setState(reply.ok ? "sent" : "failed");
      if (reply.ok) form.reset();
    } catch {
      setState("failed");
    }
  }

  return (
    <form className="contact-form" action={endpoint} method="POST" onSubmit={send}>
      <label className="field">Your name<input name="name" autoComplete="name" required /></label>
      <label className="field">Your email<input name="email" type="email" autoComplete="email" required /></label>
      <label className="field">Message<textarea name="message" rows={4} required /></label>
      <label className="trap" aria-hidden="true">Leave this empty<input name="_gotcha" tabIndex={-1} autoComplete="off" /></label>
      <button className="button" disabled={state === "sending"}>{state === "sending" ? "Sending" : "Send message"}</button>
      <p role="status">
        {state === "sent" && "Message sent."}
        {state === "failed" && "That didn't send. Try again, or use LinkedIn."}
      </p>
    </form>
  );
}
