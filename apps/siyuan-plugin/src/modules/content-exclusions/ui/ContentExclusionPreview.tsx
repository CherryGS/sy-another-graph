import { useId, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, Copy, LocateFixed } from "lucide-react";
import { toast } from "sonner";
import type { GraphDataset } from "../../../core/graph/types";
import { getGraphLookups } from "../../../core/graph/graph-lookups";
import { nodeType } from "../../../core/scope/filter-types";
import { useLocale } from "../../../shared/i18n/react";
import { useImpact, type ImpactOptions } from "../use-impact";
import type { RelationChange } from "../impact";
import { t, text, number } from "../../../shared/i18n/runtime";
import { Button } from "../../../shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../../../shared/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "../../../shared/ui/field";
import { Input } from "../../../shared/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../shared/ui/table";
import { normalizeKeyword } from "../../mentions/keywords";
import type { ExclusionImpact } from "../pipeline";
import { ToggleGroup, ToggleGroupItem } from "../../../shared/ui/toggle-group";

const PAGE_SIZE = 50;

const labels = {
  documents: "contentExclusions.originalDocuments",
  blocks: "contentExclusions.originalBlocks",
  removedIds: "contentExclusions.projected",
  indirect: "contentExclusions.indirect",
  isolated: "contentExclusions.isolated",
  lost: "contentExclusions.lost",
  weaker: "contentExclusions.weaker",
  added: "contentExclusions.added",
  matchedIds: "contentExclusions.rawHits",
  previousIds: "contentExclusions.previous",
  retainedIds: "contentExclusions.retained",
} as const;
type Category = keyof typeof labels;

export function ContentExclusionPreview({
  data,
  impact,
  options,
  total = false,
  pending,
  title,
  onOpen,
  onLocate,
  canLocate,
}: {
  data: GraphDataset | null;
  options: ImpactOptions;
  total?: boolean;
  impact?: ExclusionImpact;
  pending: boolean;
  title: string;
  onOpen: (id: string) => void;
  onLocate: (id: string) => void;
  canLocate: (id: string) => boolean;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<Category>("removedIds");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const searchId = useId();
  const source = useMemo(() => (data ? getGraphLookups(data).byId : null), [data]);
  const comparison = useImpact(open, data, options, impact);
  const { details, mentionError, error, partial } = comparison;
  const busy = pending || comparison.pending;
  const rows = useMemo(
    () => ({
      documents: details?.documents,
      blocks: details?.blocks,
      removedIds: details?.removedIds,
      indirect: details?.indirect,
      isolated: mentionError ? undefined : details?.isolated,
      lost: details?.lost,
      weaker: details?.weaker,
      added: details?.added,
      matchedIds: impact?.matchedIds,
      previousIds: impact?.previousIds,
      retainedIds: impact?.kind === "empty" ? impact.retainedIds : undefined,
    }),
    [details, impact, mentionError],
  );
  const selected = rows[category] ? category : "removedIds";
  const ids = useMemo(() => {
    const search = normalizeKeyword(query);
    const matches = (id: string) => {
      const node = source?.get(id);
      return normalizeKeyword(
        [
          id,
          node?.label,
          node?.documentLabel,
          node?.humanPath,
          node?.path,
          node && nodeType(node) === "d" ? node.content : "",
        ].join(" "),
      ).includes(search);
    };
    const values: readonly (string | RelationChange)[] = rows[selected] ?? [];
    return search
      ? values.filter((row) =>
          typeof row === "string" ? matches(row) : matches(row.source) || matches(row.target),
        )
      : values;
  }, [query, rows, source, selected]);
  if (!data) return null;
  const offset = Math.min(page, Math.max(0, Math.ceil(ids.length / PAGE_SIZE) - 1)) * PAGE_SIZE;
  const relation = selected === "lost" || selected === "added" || selected === "weaker";
  const nodeCell = (id: string) => {
    const node = source?.get(id);
    return (
      <TableCell className="max-w-80 whitespace-normal break-words">
        <Button
          size="sm"
          variant="link"
          className="h-auto max-w-full justify-start px-0 whitespace-normal text-left"
          disabled={!node}
          onClick={() => onOpen(id)}
        >
          <ExternalLink data-icon="inline-start" />
          {(node && nodeType(node) === "d" ? node.content || node.label : node?.label) || id}
        </Button>
        <FieldDescription>{id}</FieldDescription>
        <div className="flex gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("graph.copyNodeId")}
            title={t("graph.copyNodeId")}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(id);
                toast.success(t("graph.nodeIdCopied"));
              } catch {
                toast.error(t("graph.nodeIdCopyFailed"));
              }
            }}
          >
            <Copy />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={!canLocate(id)}
            aria-label={t("contentExclusions.locate")}
            title={t("contentExclusions.locate")}
            onClick={() => {
              onLocate(id);
              setOpen(false);
            }}
          >
            <LocateFixed />
          </Button>
        </div>
      </TableCell>
    );
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            size="sm"
            variant={total ? "outline" : "ghost"}
            disabled={!options.result || (!total && !impact) || pending}
          />
        }
      >
        {t(total ? "contentExclusions.net" : "mentions.previewDetails")}
      </DialogTrigger>
      <DialogContent
        className="flex max-h-[85dvh] flex-col overflow-auto sm:max-w-4xl"
        data-filter-dialog
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {t(total ? "contentExclusions.netDescription" : "contentExclusions.stepDescription")}
          </DialogDescription>
        </DialogHeader>
        <div aria-live="polite" className="grid gap-1">
          {busy && <FieldDescription>{t("contentExclusions.previewPending")}</FieldDescription>}
          {(error || mentionError) && (
            <>
              <FieldDescription>
                {mentionError && t("contentExclusions.mentionsUnavailable")}{" "}
                {text(error || mentionError)}
              </FieldDescription>
              <Button size="sm" variant="outline" onClick={comparison.retry}>
                {t("mentions.previewRetry")}
              </Button>
            </>
          )}
          {partial && <FieldDescription>{t("contentExclusions.partial")}</FieldDescription>}
          {details && (
            <FieldDescription>
              {t("contentExclusions.fewerReferences", { count: details.references })}
              {details.lostByKind.size > 0 && (
                <>
                  {" "}
                  · {t("contentExclusions.lost")} (
                  {Array.from(
                    details.lostByKind,
                    ([kind, count]) => options.labels[kind] + " " + number(count),
                  ).join(t("common.listSeparator"))}
                  )
                </>
              )}
            </FieldDescription>
          )}
        </div>
        <ToggleGroup
          size="sm"
          value={[selected]}
          onValueChange={([value]) => {
            if (value) {
              setCategory(value as Category);
              setPage(0);
            }
          }}
          className="flex-wrap"
          aria-label={t("contentExclusions.detailCategory")}
        >
          {(Object.keys(rows) as Category[]).map(
            (value) =>
              rows[value] && (
                <ToggleGroupItem key={value} value={value}>
                  {t(labels[value])} {number(rows[value].length)}
                </ToggleGroupItem>
              ),
          )}
        </ToggleGroup>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={searchId}>{t("contentExclusions.previewSearch")}</FieldLabel>
            <Input
              id={searchId}
              value={query}
              maxLength={256}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(0);
              }}
            />
          </Field>
        </FieldGroup>
        <div className="min-h-32 overflow-auto" data-scroll-panel aria-busy={busy}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  {t(relation ? "contentExclusions.from" : "contentExclusions.previewNode")}
                </TableHead>
                <TableHead>
                  {t(relation ? "contentExclusions.to" : "contentExclusions.previewLocation")}
                </TableHead>
                <TableHead>
                  {t(relation ? "contentExclusions.weights" : "contentExclusions.previewType")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ids.slice(offset, offset + PAGE_SIZE).map((id) => {
                if (typeof id !== "string")
                  return (
                    <TableRow key={JSON.stringify([id.source, id.target, id.kind])}>
                      {nodeCell(id.source)}
                      {nodeCell(id.target)}
                      <TableCell>
                        {options.labels[id.kind]}
                        <FieldDescription>
                          {number(id.before)} → {number(id.after)}
                        </FieldDescription>
                      </TableCell>
                    </TableRow>
                  );
                const node = source?.get(id);
                return (
                  <TableRow key={id}>
                    {nodeCell(id)}
                    <TableCell className="max-w-80 whitespace-normal break-words">
                      {node?.humanPath || node?.documentLabel || node?.path}
                    </TableCell>
                    <TableCell>
                      {node?.entity === "database"
                        ? t("text.database")
                        : node?.entity === "database-item"
                          ? t("text.databaseItem")
                          : node && nodeType(node) === "d"
                            ? t("contentExclusions.document")
                            : t("contentExclusions.block")}
                    </TableCell>
                  </TableRow>
                );
              })}
              {details && !ids.length && (
                <TableRow>
                  <TableCell colSpan={3}>{t("contentExclusions.noChanges")}</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FieldDescription>
            {t("mentions.previewPage", {
              from: ids.length ? offset + 1 : 0,
              to: Math.min(offset + PAGE_SIZE, ids.length),
              count: ids.length,
            })}
          </FieldDescription>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={offset === 0 || pending}
              onClick={() => setPage(offset / PAGE_SIZE - 1)}
            >
              <ChevronLeft data-icon="inline-start" />
              {t("mentions.previewPrevious")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={offset + PAGE_SIZE >= ids.length || pending}
              onClick={() => setPage(offset / PAGE_SIZE + 1)}
            >
              {t("mentions.previewNext")}
              <ChevronRight data-icon="inline-end" />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
