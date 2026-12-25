"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Copy, Plus, Trash2 } from "lucide-react";

import { CurrencySelector } from "@/components/currency-selector";
import { useData } from "@/components/data-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import {
  FundingSource,
  InvestmentProject,
  InvestmentProjectSchema,
  newId,
  ProjectItem,
  Scenario,
  ScenarioSchema,
  SUPPORTED_CURRENCIES,
  SUPPORTED_JURISDICTIONS,
} from "@/lib/models";
import { convert } from "@/lib/fx";
import { evaluateProject } from "@/lib/projects-engine";
import { formatMoney } from "@/lib/utils";

/** Scroll an inline edit form into view on mount. */
function useScrollIntoViewOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      ref.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 60);
    return () => clearTimeout(t);
  }, []);
  return ref;
}

function blank(primary: string, defaultJurisdiction: string): InvestmentProject {
  return InvestmentProjectSchema.parse({
    id: newId(),
    name: "",
    description: "",
    target_date: null,
    currency: primary,
    jurisdiction: defaultJurisdiction,
    items: [],
    funding: [],
    scenario_id: null,
  });
}

function fallbackScenario(): Scenario {
  return ScenarioSchema.parse({
    id: "fallback",
    name: "Default base case",
    horizon_years: 5,
    default_stock_growth_pct: 8,
    default_property_growth_pct: 4,
  });
}

export default function ProjectsPage() {
  const { data, setProjects } = useData();
  const [editing, setEditing] = useState<InvestmentProject | null>(null);
  const scenarios = data.scenarios.length ? data.scenarios : [fallbackScenario()];

  const save = async (p: InvestmentProject) => {
    const i = data.projects.findIndex((x) => x.id === p.id);
    const next = [...data.projects];
    if (i >= 0) next[i] = p;
    else next.push(p);
    await setProjects(next);
    setEditing(null);
  };

  const remove = async (id: string) => setProjects(data.projects.filter((p) => p.id !== id));

  /** Fresh ids on the parent + every nested item/funding row so the
   *  clone is fully independent of the source. Dropped straight into
   *  the editor as an unsaved draft — matches the Scenarios clone flow. */
  const cloneProject = (src: InvestmentProject) => {
    const cloned: InvestmentProject = {
      ...src,
      id: newId(),
      name: `${src.name || "Project"} (copy)`,
      items: src.items.map((item) => ({ ...item })),
      funding: src.funding.map((fs) => ({ ...fs })),
    };
    setEditing(cloned);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Projects</h1>
        <div className="flex items-center gap-3">
          <CurrencySelector />
          <Button onClick={() => setEditing(blank(data.settings.primary_currency, data.settings.default_jurisdiction))}>
            <Plus className="h-4 w-4" /> Add project
          </Button>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">
        Model a project (e.g. buy a house + furniture + car). List the assets you&apos;d be willing to use as
        funding — the calculator works out how much of each is required after tax, and tells you whether
        you&apos;re short or have a surplus.
      </p>

      <div className="grid gap-3">
        {data.projects.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              No projects yet.
            </CardContent>
          </Card>
        ) : (
          data.projects.map((p) => (
            <Fragment key={p.id}>
              <ProjectCard
                project={p}
                scenarios={scenarios}
                isEditing={editing?.id === p.id}
                onEdit={() => setEditing(editing?.id === p.id ? null : { ...p })}
                onClone={() => cloneProject(p)}
                onDelete={() => remove(p.id)}
              />
              {editing?.id === p.id ? (
                <ProjectForm
                  key={editing.id}
                  draft={editing}
                  scenarios={scenarios}
                  onCancel={() => setEditing(null)}
                  onSave={save}
                />
              ) : null}
            </Fragment>
          ))
        )}
      </div>

      {editing && !data.projects.some((p) => p.id === editing.id) ? (
        <ProjectForm
          key={editing.id}
          draft={editing}
          scenarios={scenarios}
          onCancel={() => setEditing(null)}
          onSave={save}
        />
      ) : null}
    </div>
  );
}

function ProjectCard({
  project,
  scenarios,
  isEditing,
  onEdit,
  onClone,
  onDelete,
}: {
  project: InvestmentProject;
  scenarios: Scenario[];
  isEditing: boolean;
  onEdit: () => void;
  onClone: () => void;
  onDelete: () => void;
}) {
  const { data, displayCurrency } = useData();

  // Evaluate against EVERY scenario at once — a per-scenario summary
  // table replaces the old single-scenario Select so the user can see
  // which scenarios fund the project and the leftover headroom in each.
  const evalSettings = {
    ...data.settings,
    primary_currency: displayCurrency as typeof data.settings.primary_currency,
  };
  const scenarioResults = scenarios.map((s) => ({
    scenario: s,
    ev: evaluateProject({
      project,
      scenario: s,
      holdings: data.stocks,
      properties: data.properties,
      settings: evalSettings,
    }),
  }));

  // Pick the "primary" scenario for the detail collapsibles further down.
  // Prefer the project's saved scenario_id, else the first scenario that
  // actually funds, else the first one at all.
  const primary =
    scenarioResults.find((r) => r.scenario.id === project.scenario_id)
    ?? scenarioResults.find((r) => r.ev.is_funded)
    ?? scenarioResults[0];
  const ev = primary?.ev;
  if (!ev) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between space-y-0">
        <div>
          <CardTitle className="text-base">{project.name || "(unnamed)"}</CardTitle>
          <CardDescription>
            target {project.target_date || "—"} · jurisdiction {project.jurisdiction} · {project.items.length} item(s) · {project.funding.length} funding source(s)
          </CardDescription>
        </div>
        <div className="flex gap-1">
          <Button size="sm" variant={isEditing ? "default" : "outline"} onClick={onEdit}>
            {isEditing ? "Close" : "Edit"}
          </Button>
          <Button size="sm" variant="ghost" onClick={onClone} title="Duplicate this project">
            <Copy className="h-4 w-4" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              if (window.confirm(`Delete project "${project.name || "Untitled"}"? This can't be undone.`)) {
                onDelete();
              }
            }}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {(() => {
          // Show the user's "other" configured currency as a sub-line so they
          // always have a second reference point, regardless of which they're
          // displaying in. Falls back to secondary if both equal display, or
          // primary if secondary somehow matches display.
          const candidates: string[] = [
            data.settings.primary_currency,
            data.settings.secondary_currency,
          ];
          const subCcy = candidates.find((c) => c && c !== ev.primary_currency);
          const subFor = (v: number) =>
            subCcy
              ? formatMoney(convert(v, ev.primary_currency, subCcy, data.settings), subCcy)
              : undefined;

          return (
            <>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_2fr]">
                <Stat
                  label="Total cost"
                  value={formatMoney(ev.total_cost, ev.primary_currency)}
                  sub={subFor(ev.total_cost)}
                />
                <div className="rounded-md border p-2">
                  <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
                    Evaluated against every scenario
                  </div>
                  {scenarios.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No scenarios defined. Add one in the Scenarios tab.
                    </p>
                  ) : (
                    <table className="w-full text-left text-xs tabular-nums">
                      <thead>
                        <tr className="border-b text-[10px] uppercase tracking-wide text-muted-foreground">
                          <th className="py-1 pr-2 font-normal">Scenario</th>
                          <th className="py-1 pr-2 font-normal text-right">Available (net)</th>
                          <th className="py-1 pr-2 font-normal text-right">Left over</th>
                          <th className="py-1 font-normal text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {scenarioResults.map(({ scenario: s, ev: sev }) => {
                          const leftover = sev.surplus_or_shortfall;
                          return (
                            <tr key={s.id} className="border-b last:border-0">
                              <td className="py-1 pr-2">
                                {s.name || "Untitled"}
                              </td>
                              <td className="py-1 pr-2 text-right">
                                {formatMoney(sev.total_available_net, sev.primary_currency)}
                              </td>
                              <td
                                className={`py-1 pr-2 text-right font-medium ${
                                  leftover >= 0 ? "text-emerald-700" : "text-rose-700"
                                }`}
                              >
                                {leftover >= 0 ? "+" : "−"}
                                {formatMoney(Math.abs(leftover), sev.primary_currency)}
                              </td>
                              <td className="py-1 text-right">
                                {sev.is_funded ? (
                                  <span
                                    aria-label="Funded"
                                    title="Funded"
                                    className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-[12px] font-bold text-emerald-800"
                                  >
                                    ✓
                                  </span>
                                ) : (
                                  <span
                                    aria-label="Short"
                                    title="Short"
                                    className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-rose-100 text-[12px] font-bold text-rose-800"
                                  >
                                    ✗
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                  {primary ? (
                    <p className="mt-2 text-[10px] text-muted-foreground">
                      Breakdown below uses <b>{primary.scenario.name}</b>
                      {project.scenario_id === primary.scenario.id
                        ? " (saved default)."
                        : " (first funded scenario)."}
                    </p>
                  ) : null}
                </div>
              </div>
            </>
          );
        })()}

        <details className="text-xs">
          <summary className="cursor-pointer font-medium">Funding lines</summary>
          <table className="mt-2 w-full text-left text-xs">
            <thead>
              <tr className="border-b">
                <th className="py-1 pr-2">Asset</th>
                <th className="py-1 pr-2">Gross</th>
                <th className="py-1 pr-2">Tax</th>
                <th className="py-1 pr-2">Net</th>
                <th className="py-1 pr-2">Note</th>
              </tr>
            </thead>
            <tbody>
              {ev.funding_lines.map((l, i) => {
                const warning = (l.detail.warning as string) || (l.detail.error as string) || "";
                const usage = (l.detail.usage_note as string) || "";
                return (
                  <tr key={i} className="border-b last:border-0">
                    <td className="py-1 pr-2">{l.asset_label}</td>
                    <td className="py-1 pr-2 tabular-nums">{formatMoney(l.gross_proceeds, ev.primary_currency)}</td>
                    <td className="py-1 pr-2 tabular-nums">{formatMoney(l.tax, ev.primary_currency)}</td>
                    <td className="py-1 pr-2 tabular-nums">{formatMoney(l.net_proceeds, ev.primary_currency)}</td>
                    <td className="py-1 pr-2">
                      {warning ? <span className="text-amber-700">{warning}</span> : null}
                      {warning && usage ? <span className="text-muted-foreground"> · </span> : null}
                      {usage ? <span className="text-muted-foreground">{usage}</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>

        <details className="text-xs">
          <summary className="cursor-pointer font-medium">Cost items</summary>
          <table className="mt-2 w-full text-left text-xs">
            <thead>
              <tr className="border-b">
                <th className="py-1 pr-2">Item</th>
                <th className="py-1 pr-2">Cost</th>
              </tr>
            </thead>
            <tbody>
              {project.items.map((i, idx) => (
                <tr key={idx} className="border-b last:border-0">
                  <td className="py-1 pr-2">{i.name}</td>
                  <td className="py-1 pr-2 tabular-nums">{formatMoney(i.cost, i.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </CardContent>
    </Card>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-md border p-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="text-sm font-semibold tabular-nums">{value}</div>
      {sub ? <div className="text-[10px] text-muted-foreground tabular-nums">{sub}</div> : null}
    </div>
  );
}

function ProjectForm({
  draft,
  scenarios,
  onCancel,
  onSave,
}: {
  draft: InvestmentProject;
  scenarios: Scenario[];
  onCancel: () => void;
  onSave: (p: InvestmentProject) => Promise<void>;
}) {
  const { data } = useData();
  const [d, setD] = useState<InvestmentProject>(draft);
  const [error, setError] = useState<string | null>(null);
  const cardRef = useScrollIntoViewOnMount<HTMLDivElement>();

  const update = <K extends keyof InvestmentProject>(k: K, v: InvestmentProject[K]) =>
    setD((p) => ({ ...p, [k]: v }));

  const updateItem = (idx: number, item: ProjectItem) =>
    setD((p) => {
      const next = [...p.items];
      next[idx] = item;
      return { ...p, items: next };
    });
  const addItem = () =>
    setD((p) => ({
      ...p,
      items: [...p.items, { name: "", cost: 0, currency: data.settings.primary_currency, notes: "" }],
    }));
  const removeItem = (idx: number) => setD((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }));

  const updateFunding = (idx: number, fs: FundingSource) =>
    setD((p) => {
      const next = [...p.funding];
      next[idx] = fs;
      return { ...p, funding: next };
    });
  const addFunding = () =>
    setD((p) => ({
      ...p,
      funding: [...p.funding, { kind: "cash", asset_id: null, amount_or_shares: 0 }],
    }));
  const removeFunding = (idx: number) => setD((p) => ({ ...p, funding: p.funding.filter((_, i) => i !== idx) }));
  const moveFunding = (idx: number, direction: -1 | 1) =>
    setD((p) => {
      const j = idx + direction;
      if (idx < 0 || j < 0 || j >= p.funding.length) return p;
      const next = [...p.funding];
      [next[idx], next[j]] = [next[j], next[idx]];
      return { ...p, funding: next };
    });

  const submit = async () => {
    setError(null);
    const parsed = InvestmentProjectSchema.safeParse({
      ...d,
      target_date: d.target_date?.trim() || null,
      items: d.items.filter((i) => i.name.trim() && i.cost > 0),
      // Keep cash sources regardless of amount — amount 0 is a valid
      // "solve for the gap" placeholder that the engine interprets as
      // "fill in whatever cash is needed to close the funding gap"
      // (projects-engine.ts:176). Stripping them here caused cash
      // rows to vanish on save → reopen. Only drop non-cash rows
      // that haven't been pointed at an asset yet.
      funding: d.funding.filter((f) =>
        f.kind === "cash" ? true : Boolean(f.asset_id),
      ),
    });
    if (!parsed.success) {
      setError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
      return;
    }
    await onSave(parsed.data);
  };

  return (
    <Card ref={cardRef} className="scroll-mt-24 ring-2 ring-primary/20">
      <CardHeader>
        <CardTitle>{draft.name ? `Edit "${draft.name}"` : "Add project"}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Project name">
            <Input value={d.name} onChange={(e) => update("name", e.target.value)} />
          </Field>
          <Field label="Target date">
            <Input type="date" value={d.target_date ?? ""} onChange={(e) => update("target_date", e.target.value || null)} />
          </Field>
          <Field label="Currency">
            <Select value={d.currency} onChange={(e) => update("currency", e.target.value as InvestmentProject["currency"])}>
              {SUPPORTED_CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label="Tax jurisdiction" hint="Where the project is being executed. All liquidations to fund this project are taxed under this jurisdiction's rules.">
            <Select value={d.jurisdiction} onChange={(e) => update("jurisdiction", e.target.value as InvestmentProject["jurisdiction"])}>
              {SUPPORTED_JURISDICTIONS.map((j) => <option key={j}>{j}</option>)}
            </Select>
          </Field>
          <Field label="Default scenario">
            <Select
              value={d.scenario_id ?? scenarios[0]?.id ?? ""}
              onChange={(e) => update("scenario_id", e.target.value || null)}
            >
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Description">
          <Textarea value={d.description} onChange={(e) => update("description", e.target.value)} />
        </Field>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label>Cost items</Label>
            <Button size="sm" variant="outline" onClick={addItem}><Plus className="h-3 w-3" /> Add item</Button>
          </div>
          {d.items.map((item, idx) => (
            <div key={idx} className="grid grid-cols-[1fr_auto] gap-2 rounded-md border p-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
              <Input className="col-span-2 sm:col-span-1" placeholder="Item" value={item.name} onChange={(e) => updateItem(idx, { ...item, name: e.target.value })} />
              <MoneyInput suffix={null} placeholder="Cost" value={item.cost} onChange={(n) => updateItem(idx, { ...item, cost: n })} />
              <Select value={item.currency} onChange={(e) => updateItem(idx, { ...item, currency: e.target.value as ProjectItem["currency"] })}>
                {SUPPORTED_CURRENCIES.map((c) => <option key={c}>{c}</option>)}
              </Select>
              <button
                type="button"
                onClick={() => removeItem(idx)}
                title="Remove"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label>Funding sources</Label>
            <Button size="sm" variant="outline" onClick={addFunding}><Plus className="h-3 w-3" /> Add source</Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            List the assets you&apos;d be willing to use, in priority order (top of the list is drained first).
            The calculator works out how much of each is needed — you don&apos;t pick share counts. For cash,
            enter how much you have available; for stocks and property, the engine derives shares / fraction
            sold to cover the project net of tax.
          </p>
          {d.funding.map((fs, idx) => (
            <div
              key={idx}
              className={
                fs.kind === "cash"
                  ? "grid grid-cols-[1fr_1fr] gap-2 rounded-md border p-2 sm:grid-cols-[1fr_2fr_1fr_auto]"
                  : "grid grid-cols-[1fr_1fr] gap-2 rounded-md border p-2 sm:grid-cols-[1fr_2fr_auto]"
              }
            >
              <Select
                value={fs.kind}
                onChange={(e) => {
                  const kind = e.target.value as FundingSource["kind"];
                  updateFunding(idx, { ...fs, kind, asset_id: null, amount_or_shares: 0 });
                }}
              >
                <option value="stock">stock</option>
                <option value="property">property</option>
                <option value="cash">cash</option>
              </Select>
              <Select
                value={fs.asset_id ?? ""}
                onChange={(e) => updateFunding(idx, { ...fs, asset_id: e.target.value || null })}
                disabled={fs.kind === "cash"}
              >
                <option value="">{fs.kind === "cash" ? "(primary currency)" : "(select asset)"}</option>
                {fs.kind === "stock"
                  ? data.stocks.map((h) => (
                      <option key={h.id} value={h.id}>{h.ticker || h.company_name}</option>
                    ))
                  : null}
                {fs.kind === "property"
                  ? data.properties.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))
                  : null}
              </Select>
              {fs.kind === "cash" ? (
                <MoneyInput
                  suffix={data.settings.primary_currency}
                  placeholder="blank = solve for required"
                  value={fs.amount_or_shares}
                  onChange={(n) => updateFunding(idx, { ...fs, amount_or_shares: n })}
                />
              ) : null}
              <div className="col-span-2 flex items-center justify-end gap-0.5 sm:col-auto">
                <button
                  type="button"
                  onClick={() => moveFunding(idx, -1)}
                  disabled={idx === 0}
                  title="Move up — drawn from first"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent disabled:opacity-30 disabled:hover:bg-transparent"
                >
                  <ChevronUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => moveFunding(idx, 1)}
                  disabled={idx === d.funding.length - 1}
                  title="Move down — drawn from last"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent disabled:opacity-30 disabled:hover:bg-transparent"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => removeFunding(idx)}
                  title="Remove"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </CardContent>
      <div className="flex justify-end gap-2 p-4 sm:p-6 pt-0">
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button onClick={submit}>Save</Button>
      </div>
    </Card>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      {children}
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
