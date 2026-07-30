// Client-safe config for the Trails vault-deposit widget. There is no server-side
// Trails call in this app — the widget talks to Trails directly from the browser
// and connects the visitor's own wallet, so this key is meant to be public
// (see .env.example). This module exists so components import from one place
// rather than reading `process.env.NEXT_PUBLIC_TRAILS_API_KEY` inline.

export function getTrailsApiKey(): string | undefined {
  return process.env.NEXT_PUBLIC_TRAILS_API_KEY;
}

export const TRAILS_SUPPORTED_CHAINS = ["polygon"] as const;
