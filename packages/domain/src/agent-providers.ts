/**
 * The external model providers a user can connect (FEAT-0029, SC-0159): what each one can do and
 * who receives a request. The service decides and enforces; this only explains it in the panel.
 */
import { AgentAction, AgentOutput, effectiveOutput } from "./agent-prompts";

export type ProviderId = "openai" | "anthropic" | "openrouter";
/** Who a provider may pass a request on to: companies that neither train on it nor store it routinely, or any the account allows. */
export type DataPolicy = "private" | "account";

/** A provider as the API describes it: the token itself never leaves the service. */
export interface AgentProvider {
  provider: ProviderId;
  name: string;
  company: string;
  /** Why it offers no bitmap results; empty when it does. */
  noBitmap: string;
  configured: boolean;
  updatedAt: string | null;
  hint?: string | null;
  /** Only for a provider that passes requests on to other companies. */
  dataPolicy?: DataPolicy;
}
export interface ProviderList { active: ProviderId | null; providers: AgentProvider[] }

/** What the token form says of each provider: how its tokens start and where they are created. */
export const PROVIDER_TOKENS: Record<ProviderId, { prefix: string; site: string; about: string }> = {
  openai: { prefix: "sk-…", site: "platform.openai.com", about: "Bitmap and vector results." },
  anthropic: { prefix: "sk-ant-…", site: "platform.claude.com", about: "Vector results only." },
  openrouter: { prefix: "sk-or-…", site: "openrouter.ai", about: "Bitmap and vector results, with models of several companies." },
};

/** The data options in the order the form offers them; the private one is marked until the user says otherwise. */
export const DATA_POLICIES: readonly { policy: DataPolicy; title: string; text: string }[] = [
  { policy: "private", title: "Private", text: "Only companies that do not train on your data or store it routinely. Some may keep it just to detect abuse. Fewer models." },
  { policy: "account", title: "Any company your account allows", text: "More models. Some of those companies may store your data or train on it." },
];

/** Who receives the prompt and the drawing, as the panel says it before sending them. */
export function receiverText(provider: Pick<AgentProvider, "dataPolicy">): string {
  if (!provider.dataPolicy) return "Your prompt and the context below are sent to {provider}.";
  return provider.dataPolicy === "private"
    ? "Your prompt and the context below are sent to {provider}, which passes them on only to companies that do not train on them or store them routinely."
    : "Your prompt and the context below are sent to {provider}, which passes them on to any company your account allows; some may store them or train on them.";
}

/** "Claude (Anthropic)", or just the name when the company is called the same. */
export function providerTitle(provider: Pick<AgentProvider, "name" | "company">): string {
  return provider.name === provider.company ? provider.name : `${provider.name} (${provider.company})`;
}

/** The result a request will ask for: a provider without bitmaps only draws vectors. */
export function providerOutput(provider: AgentProvider | undefined, action: AgentAction, output: AgentOutput): AgentOutput {
  // Splitting only asks for the list of objects, which every provider can give.
  return provider?.noBitmap && action !== "split" ? "vector" : effectiveOutput(action, output);
}
