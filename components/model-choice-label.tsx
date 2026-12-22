import { modelQuoteHint, modelRouteHint, type QuotedModel } from "@/lib/model-catalog/quote-hints";

export function ModelChoiceLabel({ model, name, en, capability }: {
  model: QuotedModel; name: string; en: boolean; capability?: string;
}) {
  const route = modelRouteHint(model, en);
  const quote = modelQuoteHint(model, en, capability);
  return <span className="grid min-w-0 flex-1 gap-0.5 py-0.5">
    <span className="flex min-w-0 items-center justify-between gap-2">
      <span className="truncate font-medium" title={name}>{name}</span>
    </span>
    {route && <span className="truncate text-xs text-muted-foreground" title={route}>{route}</span>}
    {quote && <span className="text-xs leading-4 whitespace-normal tabular-nums">{quote}</span>}
  </span>;
}
