/** Who can do the AI review. The free ones come first, and need no key. */
export const AI_SOURCES = {
  copilot: {
    name: "GitHub Copilot",
    cost: "No key and no extra bill",
    detail: "Uses the Copilot you are signed in to in VS Code. Each review sends the open file to GitHub and uses some of your plan's monthly AI credits.",
  },
  ollama: {
    name: "Ollama",
    cost: "Free, no account",
    detail: "Runs a model on this computer, so your code stays here. You install Ollama and download a model first. It is slower and makes more mistakes.",
  },
  claude: {
    name: "Claude",
    cost: "Paid, with your own API key",
    detail: "Each review sends the open file to Anthropic and is billed to your key.",
  },
} as const;

export type AiSource = keyof typeof AI_SOURCES;
