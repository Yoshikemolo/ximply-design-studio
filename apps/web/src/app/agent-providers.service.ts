import { Injectable, computed, signal } from "@angular/core";
import { SessionService } from "./session.service";
import { AgentProvider, DataPolicy, ProviderId, ProviderList } from "../../../../packages/domain/src/agent-providers";

export type TokenWork = "" | "saving" | "testing" | "removing" | "choosing" | "protecting";
/** A text of the catalog; {provider} stands for the name of the provider it speaks of. */
export interface ProviderMessage { text: string; provider: string; outcome: "pending" | "ok" | "error" }

const PENDING: Record<Exclude<TokenWork, "">, string> = {
  saving: "Saving the token…",
  testing: "Contacting {provider} with your token…",
  removing: "Removing the token…",
  choosing: "Changing the provider…",
  protecting: "Saving the data option…",
};

/**
 * The user's AI providers (FEAT-0029, SC-0159): which have a token, which one is in use, and the
 * token form. A token is held only while it is typed and goes straight to the API.
 */
@Injectable({ providedIn: "root" })
export class AgentProvidersService {
  readonly providers = signal<AgentProvider[]>([]);
  readonly active = signal<ProviderId | null>(null);
  readonly ready = signal(false);
  readonly busy = signal<TokenWork>("");
  readonly message = signal<ProviderMessage | null>(null);
  /** The provider whose token the form edits. */
  readonly editing = signal<ProviderId>("openai");
  readonly draft = signal("");
  /** The data option for a token not saved yet. It starts as private, and the form shows it marked. */
  readonly newPolicy = signal<DataPolicy>("private");

  readonly configured = computed(() => this.providers().filter((provider) => provider.configured));
  readonly current = computed(() => this.providers().find((provider) => provider.provider === this.active()));
  readonly edited = computed(() => this.providers().find((provider) => provider.provider === this.editing()));
  /** The option marked in the form, or undefined for a provider without one. */
  readonly policy = computed(() => { const edited = this.edited(); return edited?.dataPolicy && (edited.configured ? edited.dataPolicy : this.newPolicy()); });
  readonly canSave = computed(() => !this.busy() && this.draft().trim().length >= 20);

  constructor(private readonly session: SessionService) {}

  async load(): Promise<void> {
    try {
      this.take(await this.session.providers());
      if (this.message()?.outcome === "error") this.message.set(null);
    } catch (error) {
      this.fail(error, "");
    }
  }

  /** Forgets everything of the user who leaves. */
  reset(): void {
    this.providers.set([]);
    this.active.set(null);
    this.ready.set(false);
    this.message.set(null);
    this.draft.set("");
    this.newPolicy.set("private");
    this.editing.set("openai");
  }

  edit(provider: ProviderId): void {
    if (this.busy()) return;
    this.editing.set(provider);
    this.draft.set("");
    this.message.set(null);
  }

  /** Saves the typed token; with use, that provider receives the requests from now on. */
  save(use: boolean): Promise<void> {
    const token = this.draft().trim(), policy = this.policy();
    this.draft.set("");
    return this.run("saving", async (provider) => {
      await this.session.saveToken(token, provider, policy);
      if (use) this.take(await this.session.chooseProvider(provider));
      else this.take(await this.session.providers());
      return { ok: true, text: "The token was saved." };
    });
  }
  test(): Promise<void> {
    return this.run("testing", async (provider) => {
      const { ok, detail } = await this.session.testToken(provider);
      return { ok, text: detail };
    });
  }
  remove(): Promise<void> {
    return this.run("removing", async (provider) => {
      await this.session.removeToken(provider);
      this.take(await this.session.providers());
      return { ok: true, text: "The token was removed." };
    });
  }
  use(provider: ProviderId): Promise<void> {
    return this.run("choosing", async () => {
      this.take(await this.session.chooseProvider(provider));
      return { ok: true, text: "{provider} receives the requests from now on." };
    }, provider);
  }

  /** Marks the data option: kept for the token being typed, or changed at once for a saved one. */
  protect(policy: DataPolicy): Promise<void> {
    if (!this.edited()?.configured) { this.newPolicy.set(policy); return Promise.resolve(); }
    return this.run("protecting", async (provider) => {
      this.take(await this.session.setDataPolicy(provider, policy));
      return { ok: true, text: "The data option was saved." };
    });
  }

  private take(list: ProviderList): void {
    this.providers.set(list.providers);
    this.active.set(list.active);
    this.ready.set(true);
  }

  private async run(work: Exclude<TokenWork, "">, action: (provider: ProviderId) => Promise<{ ok: boolean; text: string }>, provider = this.editing()): Promise<void> {
    if (this.busy()) return;
    const name = this.providers().find((item) => item.provider === provider)?.name ?? "";
    this.busy.set(work);
    this.message.set({ text: PENDING[work], provider: name, outcome: "pending" });
    try {
      const { ok, text } = await action(provider);
      this.message.set({ text, provider: name, outcome: ok ? "ok" : "error" });
    } catch (error) {
      this.fail(error, name);
    } finally {
      this.busy.set("");
    }
  }

  private fail(error: unknown, provider: string): void {
    this.message.set({ text: error instanceof Error ? error.message : String(error), provider, outcome: "error" });
  }
}
